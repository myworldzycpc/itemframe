/**
 * Layer 3 of the asset stack: the resolved, multi-pack view.
 *
 * This is the only layer consumers should talk to. A `PackReader` stacks
 * `ResourcePack`s with last-wins override semantics — the same rule as the
 * Minecraft resource pack screen — resolves `namespace:path` ids against
 * `assets/` or `data/`, parses JSON through an LRU cache, and funnels every
 * recoverable problem into a {@link DiagnosticSink} instead of throwing.
 *
 * Design notes:
 *
 * - Lookups walk the stack from highest priority to lowest and stop at the first
 *   source that has the bytes. A source that throws for one path (a flaky CDN)
 *   is reported and skipped rather than poisoning reads from lower packs.
 * - Missing resources are `info`, invalid JSON is `error`, and each
 *   `code + path + source` is emitted once. A renderer that asks for the same
 *   absent texture on every frame must not drown the console.
 * - The JSON cache stores the *outcome* (including failure), so diagnostics for
 *   a broken file are produced once even with a long-lived reader.
 */

import { isItemFrameError, isPlainObject } from '@itemframe/core';
import { decodeText, parseJson } from './json.ts';
import {
  assetPath,
  dataPath,
  hasPathPrefix,
  normalizeNamespace,
  normalizePath,
  splitAssetPath,
  type SplitAssetPath,
} from './paths.ts';
import type {
  DataKind,
  DiagnosticSink,
  PackDiagnostic,
  PackManifest,
  PackReader,
  PackReaderOptions,
  ResourcePack,
} from './types.ts';

type JsonLookup =
  | { readonly kind: 'ok'; readonly value: unknown; readonly source: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'error' };

interface ResolvedBytes {
  readonly bytes: Uint8Array;
  readonly pack: ResourcePack;
}

/** A tag kind accepted by {@link PackReader.tag} and {@link PackReader.listTags}. */
type TagKind = 'item' | 'block' | 'entity_type';

/**
 * Create the resolved multi-pack view.
 *
 * `options.packs` is copied, so later mutation of the caller's array cannot
 * change priority order under a running reader. `cacheSize` defaults to 2048
 * JSON entries and `0` disables the cache; the cache lives for the lifetime of
 * the reader, so it is a snapshot — callers that swap packs should create a new
 * reader.
 */
export function createPackReader(options: PackReaderOptions): PackReader {
  const packs = Object.freeze([...options.packs]) as readonly ResourcePack[];
  const cacheSize = Math.max(0, Math.trunc(options.cacheSize ?? 2048));
  const sinks = new Set<DiagnosticSink>();
  if (options.onDiagnostic) sinks.add(options.onDiagnostic);

  const emitted = new Set<string>();
  const jsonCache = new Map<string, Promise<JsonLookup>>();
  let discoveredNamespaces: string[] | null = null;
  let namespacePromise: Promise<string[]> | null = null;

  const resolvedManifest: PackManifest | null =
    options.manifest !== undefined ? options.manifest : highestManifest();

  function highestManifest(): PackManifest | null {
    for (let index = packs.length - 1; index >= 0; index -= 1) {
      const pack = packs[index];
      if (pack?.manifest) return pack.manifest;
    }
    return null;
  }

  function declaredNamespaces(): string[] {
    const found = new Set<string>();
    for (const pack of packs) {
      for (const namespace of pack.manifest?.namespaces ?? []) found.add(namespace);
    }
    return [...found].sort();
  }

  function emit(diagnostic: PackDiagnostic): void {
    const key = `${diagnostic.code}\u0000${diagnostic.path ?? ''}\u0000${diagnostic.source ?? ''}`;
    if (emitted.has(key)) return;
    emitted.add(key);
    // Iterate a copy: a sink may dispose itself from inside the callback.
    for (const sink of [...sinks]) {
      try {
        sink(diagnostic);
      } catch {
        // A broken sink must never break asset resolution.
      }
    }
  }

  function emitError(error: unknown, path?: string, source?: string): void {
    emit({
      severity: 'error',
      code: isItemFrameError(error) ? error.code : 'pack/read-error',
      message: error instanceof Error ? error.message : String(error),
      path,
      source,
    });
  }

  function reportMissing(path: string, what: string): void {
    emit({ severity: 'info', code: 'pack/not-found', message: `${what} not found: ${path}`, path });
  }

  function reportInvalidShape(path: string, source: string, message: string): void {
    emit({ severity: 'error', code: 'pack/invalid-json', message, path, source });
  }

  async function readResolved(
    path: string,
  ): Promise<{ resolved: ResolvedBytes | null; failed: boolean }> {
    let failed = false;
    for (let index = packs.length - 1; index >= 0; index -= 1) {
      const pack = packs[index];
      if (!pack) continue;
      try {
        const bytes = await pack.source.read(path);
        if (bytes !== null) return { resolved: { bytes, pack }, failed };
      } catch (error) {
        failed = true;
        emitError(error, path, pack.source.name);
      }
    }
    return { resolved: null, failed };
  }

  async function hasPath(path: string): Promise<boolean> {
    const normalized = normalizePath(path);
    if (!normalized) return false;
    for (let index = packs.length - 1; index >= 0; index -= 1) {
      const pack = packs[index];
      if (!pack) continue;
      try {
        if (await pack.source.has(normalized)) return true;
      } catch (error) {
        emitError(error, normalized, pack.source.name);
      }
    }
    return false;
  }

  async function readBinary(path: string): Promise<Uint8Array | null> {
    const normalized = normalizePath(path);
    if (!normalized) return null;
    const { resolved } = await readResolved(normalized);
    return resolved ? resolved.bytes : null;
  }

  async function readText(path: string): Promise<string | null> {
    const normalized = normalizePath(path);
    if (!normalized) return null;
    const { resolved } = await readResolved(normalized);
    if (!resolved) return null;
    try {
      return decodeText(resolved.bytes, normalized, resolved.pack.source.name);
    } catch (error) {
      emitError(error, normalized, resolved.pack.source.name);
      return null;
    }
  }

  async function listPath(prefix: string): Promise<string[]> {
    const normalized = normalizePath(prefix);
    const found = new Set<string>();
    for (const pack of packs) {
      let paths: string[];
      try {
        paths = await pack.source.list(normalized);
      } catch (error) {
        emitError(error, normalized, pack.source.name);
        continue;
      }
      for (const raw of paths) {
        const path = normalizePath(raw);
        if (path && hasPathPrefix(path, normalized)) found.add(path);
      }
    }
    return [...found].sort();
  }

  function lookupJson(path: string): Promise<JsonLookup> {
    const normalized = normalizePath(path);
    if (!normalized) return Promise.resolve({ kind: 'missing' });
    if (cacheSize === 0) return loadJson(normalized);

    const cached = jsonCache.get(normalized);
    if (cached) {
      // Refresh LRU position: Map preserves insertion order.
      jsonCache.delete(normalized);
      jsonCache.set(normalized, cached);
      return cached;
    }

    const pending = loadJson(normalized);
    jsonCache.set(normalized, pending);
    if (jsonCache.size > cacheSize) {
      const oldest = jsonCache.keys().next().value;
      if (oldest !== undefined) jsonCache.delete(oldest);
    }
    return pending;
  }

  async function loadJson(path: string): Promise<JsonLookup> {
    const { resolved, failed } = await readResolved(path);
    if (!resolved) return failed ? { kind: 'error' } : { kind: 'missing' };
    const source = resolved.pack.source.name;
    let text: string;
    try {
      text = decodeText(resolved.bytes, path, source);
    } catch (error) {
      emitError(error, path, source);
      return { kind: 'invalid' };
    }
    try {
      return { kind: 'ok', value: parseJson<unknown>(text, path, source), source };
    } catch (error) {
      emitError(error, path, source);
      return { kind: 'invalid' };
    }
  }

  async function readJSON<T = unknown>(path: string): Promise<T | null> {
    const lookup = await lookupJson(path);
    return lookup.kind === 'ok' ? (lookup.value as T) : null;
  }

  /**
   * Every JSON definition of `path`, highest priority first.
   *
   * Deliberately uncached: callers use this to look *past* an override, which
   * happens once per model id during resolution, and the per-layer JSON is
   * already cheap to parse. A cache keyed by path would have to store every
   * layer of every model, which is strictly more memory than the model cache the
   * resolver already keeps.
   */
  async function readLayers<T = unknown>(
    path: string,
  ): Promise<readonly { readonly value: T; readonly source: string }[]> {
    const normalized = normalizePath(path);
    if (!normalized) return [];
    const out: { value: T; source: string }[] = [];
    for (let index = packs.length - 1; index >= 0; index -= 1) {
      const pack = packs[index];
      if (!pack) continue;
      let bytes: Uint8Array | null;
      try {
        bytes = await pack.source.read(normalized);
      } catch (error) {
        emitError(error, normalized, pack.source.name);
        continue;
      }
      if (bytes === null) continue;
      try {
        out.push({
          value: parseJson<T>(decodeText(bytes, normalized, pack.source.name), normalized),
          source: pack.source.name,
        });
      } catch (error) {
        emitError(error, normalized, pack.source.name);
      }
    }
    return out;
  }

  /** Read a JSON resource and report its absence under a human readable label. */
  async function readJsonResource(path: string, label: string): Promise<unknown | null> {
    const lookup = await lookupJson(path);
    if (lookup.kind === 'ok') return lookup.value;
    if (lookup.kind === 'missing') reportMissing(path, label);
    return null;
  }

  function normalizeOptionalNamespace(namespace: string | undefined): string | undefined {
    return namespace === undefined ? undefined : normalizeNamespace(namespace);
  }

  async function readTexture(id: string): Promise<Uint8Array | null> {
    const path = assetPath('textures', id, 'png');
    const { resolved, failed } = await readResolved(path);
    if (resolved) return resolved.bytes;
    if (!failed) reportMissing(path, 'Texture');
    return null;
  }

  async function readLanguage(
    namespace: string,
    locale: string,
  ): Promise<Record<string, string> | null> {
    const path = assetPath('lang', `${normalizeNamespace(namespace)}:${locale}`, 'json');
    const lookup = await lookupJson(path);
    if (lookup.kind === 'missing') {
      reportMissing(path, 'Language file');
      return null;
    }
    if (lookup.kind !== 'ok') return null;
    if (!isPlainObject(lookup.value)) {
      reportInvalidShape(path, lookup.source, 'Language file must be a JSON object');
      return null;
    }
    return lookup.value as Record<string, string>;
  }

  async function readTag(kind: TagKind, id: string): Promise<{ values: unknown[] } | null> {
    const path = dataPath(`tags/${kind}` as DataKind, id, 'json');
    const lookup = await lookupJson(path);
    if (lookup.kind === 'missing') {
      reportMissing(path, 'Tag');
      return null;
    }
    if (lookup.kind !== 'ok') return null;
    if (!isPlainObject(lookup.value)) {
      reportInvalidShape(path, lookup.source, 'Tag file must be a JSON object');
      return null;
    }
    // Vanilla always writes `values`; tolerating its absence keeps hand-written
    // or generated packs usable instead of failing the whole tag lookup.
    const values = Array.isArray(lookup.value.values) ? lookup.value.values : [];
    return { values };
  }

  async function collectModels(namespace?: string): Promise<string[]> {
    const ns = normalizeOptionalNamespace(namespace);
    const base = ns ? `assets/${ns}/models/` : 'assets/';
    return collectIds(base, ns, 'json', (parts) => parts.root === 'assets' && parts.kind === 'models');
  }

  async function collectTextures(namespace?: string): Promise<string[]> {
    const ns = normalizeOptionalNamespace(namespace);
    const base = ns ? `assets/${ns}/textures/` : 'assets/';
    return collectIds(
      base,
      ns,
      'png',
      (parts) => parts.root === 'assets' && parts.kind === 'textures',
    );
  }

  async function collectRecipes(namespace?: string): Promise<string[]> {
    const ns = normalizeOptionalNamespace(namespace);
    const base = ns ? `data/${ns}/recipe/` : 'data/';
    return collectIds(base, ns, 'json', (parts) => parts.root === 'data' && parts.kind === 'recipe');
  }

  async function collectTags(kind: TagKind, namespace?: string): Promise<string[]> {
    const ns = normalizeOptionalNamespace(namespace);
    const dataKind = `tags/${kind}` as DataKind;
    const base = ns ? `data/${ns}/${dataKind}/` : 'data/';
    return collectIds(
      base,
      ns,
      'json',
      (parts) => parts.root === 'data' && parts.kind === dataKind,
    );
  }

  async function collectIds(
    base: string,
    namespace: string | undefined,
    extension: string,
    accept: (parts: SplitAssetPath) => boolean,
  ): Promise<string[]> {
    const suffix = `.${extension}`;
    const ids: string[] = [];
    for (const path of await listPath(base)) {
      if (!path.endsWith(suffix)) continue;
      if (namespace === undefined) {
        const parts = splitAssetPath(path);
        if (parts && parts.extension === extension && accept(parts)) ids.push(parts.id);
        continue;
      }
      if (!path.startsWith(base)) continue;
      const rest = path.slice(base.length, -suffix.length);
      if (!rest) continue;
      const parts = splitAssetPath(path);
      if (parts && accept(parts)) ids.push(`${namespace}:${rest}`);
    }
    return [...new Set(ids)].sort();
  }

  function listNamespaces(): Promise<string[]> {
    if (discoveredNamespaces) return Promise.resolve([...discoveredNamespaces]);
    namespacePromise ??= discoverNamespaces();
    return namespacePromise;
  }

  async function discoverNamespaces(): Promise<string[]> {
    const found = new Set(declaredNamespaces());
    for (const pack of packs) {
      try {
        for (const namespace of await pack.namespaces()) found.add(namespace);
      } catch (error) {
        emitError(error, undefined, pack.source.name);
      }
    }
    discoveredNamespaces = [...found].sort();
    return discoveredNamespaces;
  }

  const reader: PackReader = {
    packs,
    get manifest() {
      return resolvedManifest;
    },
    /** Synchronous snapshot; call {@link PackReader.listNamespaces} to discover. */
    get namespaces() {
      return discoveredNamespaces ? [...discoveredNamespaces] : declaredNamespaces();
    },
    has: hasPath,
    readBinary,
    readText,
    readJSON,
    readLayers,
    list: listPath,
    // The `async` wrappers turn a synchronous invalid-id throw from `assetPath`
    // into a rejected promise, so every reader method stays promise-shaped.
    model: async (id) => readJsonResource(assetPath('models', id, 'json'), 'Model'),
    itemDefinition: async (id) =>
      readJsonResource(assetPath('items', id, 'json'), 'Item definition'),
    blockstate: async (id) =>
      readJsonResource(assetPath('blockstates', id, 'json'), 'Blockstate'),
    texture: readTexture,
    textureMeta: async (id) =>
      readJsonResource(assetPath('textures', id, 'png.mcmeta'), 'Texture metadata'),
    language: readLanguage,
    recipe: async (id) => readJsonResource(dataPath('recipe', id, 'json'), 'Recipe'),
    tag: readTag,
    listModels: collectModels,
    listTextures: collectTextures,
    listRecipes: collectRecipes,
    listTags: collectTags,
    listNamespaces,
    onDiagnostic: (sink: DiagnosticSink) => {
      sinks.add(sink);
      return () => {
        sinks.delete(sink);
      };
    },
  };

  return reader;
}
