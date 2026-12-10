/**
 * Content-addressed pack source: `.minecraft/assets`.
 *
 * Minecraft does not put language files, sounds, fonts or some textures in the
 * client jar. They live in a shared object store addressed by hash:
 *
 * ```
 * .minecraft/assets/indexes/36.json
 *   {"objects": {"minecraft/lang/zh_cn.json": {"hash": "de1ae4...", "size": 572722}}}
 * .minecraft/assets/objects/de/de1ae4...
 * ```
 *
 * The index maps *logical* paths to content hashes; the blobs themselves are
 * nameless. This module turns that pair back into the pack shape the rest of
 * ItemFrame understands — index key `minecraft/lang/zh_cn.json` becomes the pack
 * path `assets/minecraft/lang/zh_cn.json` — so a client jar and its asset store
 * compose in one {@link PackReader} stack with no special cases downstream.
 *
 * Why it is not a `DirectorySource`: the store layout (`objects/<xx>/<hash>`) is
 * not a pack layout, and `list()` has to enumerate the index, not the
 * filesystem. The object store is injected as a minimal `read` contract so the
 * same logic serves `node:fs` (`createAssetIndexSource` in
 * `@itemframe/assets/node`) and an HTTP/fetch store, and this file stays
 * browser-safe with zero Node built-ins.
 */

import { ItemFrameError, isPlainObject } from '@itemframe/core';
import { hasPathPrefix, normalizePath } from '../paths.ts';
import type {
  DiagnosticSink,
  PackManifest,
  PackSource,
  PackSourceKind,
} from '../types.ts';

/** One object entry in a Minecraft asset index. */
export interface AssetIndexObject {
  /** Content hash (sha1 in a real launcher install); also the object file name. */
  readonly hash: string;
  /** Byte size, informational — the source trusts the store for the bytes. */
  readonly size?: number;
}

/**
 * Parsed contents of `assets/indexes/<id>.json`.
 *
 * Only the parts this source consumes are typed; a real index also carries
 * `virtual` / `map_to_resources` flags, which are checked in the constructor.
 */
export interface AssetIndex {
  readonly objects: Readonly<Record<string, AssetIndexObject>>;
}

/**
 * The object-store half of `.minecraft/assets`.
 *
 * Paths are relative to the assets root and use the store layout
 * (`objects/<hash[0:2]>/<hash>`). `has` is optional: when a store cannot answer
 * cheaply, `HasherSource` falls back to `read`.
 */
export interface HashedObjectStore {
  /** Raw bytes for a store path, or `null` when the object is absent. */
  read(path: string): Promise<Uint8Array | null>;
  /** Optional existence check; `read` is used when omitted. */
  has?(path: string): Promise<boolean>;
}

/** Options for {@link HasherSource}. */
export interface HashedSourceOptions {
  /** Display name used in diagnostics. Defaults to `asset-index`. */
  readonly name?: string;
  /** Override the reported source kind; defaults to `asset-index`. */
  readonly kind?: PackSourceKind;
  /** Pre-parsed `pack.json`; an asset store normally has none. */
  readonly manifest?: PackManifest | null;
  /** Receives one warning per missing object, deduplicated by path. */
  readonly onDiagnostic?: DiagnosticSink;
}

/**
 * Only lowercase hex is accepted for a hash.
 *
 * This is a path-safety check as much as a format check: the hash becomes part of
 * a store path, so a hand-edited index containing `../` or a slash must be
 * rejected instead of resolving outside `objects/`.
 */
const HASH_PATTERN = /^[0-9a-f]{2,}$/;

/** Path inside the store for a content hash: `objects/<hash[0:2]>/<hash>`. */
export function assetObjectPath(hash: string): string {
  return `objects/${hash.slice(0, 2)}/${hash}`;
}

/**
 * Map one index key to a pack path.
 *
 * Keys are `<namespace>/<logical path>`; the pack tree is
 * `assets/<namespace>/<logical path>`. A key without a slash is treated as
 * living in the default `minecraft` namespace, mirroring `splitId` in
 * `@itemframe/core`; keys with unusual namespaces (old installs use `realms/`
 * and `mojang/`) still land under `assets/<namespace>/`, which is where a pack
 * reader expects them.
 */
export function assetIndexPath(key: string): string {
  const normalized = normalizePath(key);
  if (!normalized) return '';
  const slash = normalized.indexOf('/');
  const namespace = slash < 0 ? 'minecraft' : normalized.slice(0, slash);
  const rest = slash < 0 ? normalized : normalized.slice(slash + 1);
  if (!namespace || !rest) return '';
  return `assets/${namespace}/${rest}`;
}

/**
 * A {@link PackSource} that exposes an asset index as a normal pack tree.
 *
 * The index is turned into a path map once, at construction: `list` is a map
 * lookup and `read` is one store read, so no scan of the (very large) object
 * store is ever needed. Entries whose object is missing are reported through
 * `onDiagnostic` and treated as absent, because a partially downloaded
 * `.minecraft/assets` is common and should degrade to "this pack has fewer
 * files", not to a thrown error mid-build.
 */
export class HasherSource implements PackSource {
  readonly kind: PackSourceKind;
  readonly name: string;
  readonly manifest: PackManifest | null;

  readonly #store: HashedObjectStore;
  readonly #onDiagnostic: DiagnosticSink | undefined;
  /** Pack path -> index entry, one entry per usable index key. */
  readonly #entries = new Map<string, { readonly key: string; readonly hash: string }>();
  /** Deduplicates missing-object warnings; a reader may ask for a path often. */
  readonly #reported = new Set<string>();
  #sortedPaths: string[] | null = null;

  constructor(store: HashedObjectStore, index: unknown, options: HashedSourceOptions = {}) {
    this.#store = store;
    this.#onDiagnostic = options.onDiagnostic;
    this.kind = options.kind ?? 'asset-index';
    this.name = options.name ?? 'asset-index';
    this.manifest = options.manifest ?? null;

    for (const [key, entry] of readIndexObjects(index, this.name)) {
      const path = assetIndexPath(key);
      if (!path) {
        throw new ItemFrameError(
          'pack/invalid-json',
          `Asset index for "${this.name}" has an unusable key: "${key}"`,
          { resource: 'indexes', source: this.name },
        );
      }
      // First key wins: a real index cannot contain the same logical path twice,
      // and silently overwriting would make the object store's behaviour depend
      // on JSON key order.
      if (!this.#entries.has(path)) this.#entries.set(path, { key, hash: entry.hash });
    }
  }

  async has(path: string): Promise<boolean> {
    const normalized = normalizePath(path);
    if (!normalized) return false;
    const entry = this.#entries.get(normalized);
    if (!entry) return false;
    const objectPath = assetObjectPath(entry.hash);
    if (this.#store.has) return this.#store.has(objectPath);
    return (await this.#store.read(objectPath)) !== null;
  }

  async read(path: string): Promise<Uint8Array | null> {
    const normalized = normalizePath(path);
    if (!normalized) return null;
    const entry = this.#entries.get(normalized);
    if (!entry) return null;
    const objectPath = assetObjectPath(entry.hash);
    const bytes = await this.#store.read(objectPath);
    if (bytes === null) {
      this.#reportMissing(normalized, entry.key, objectPath);
      return null;
    }
    return bytes;
  }

  async list(prefix: string): Promise<string[]> {
    const normalized = normalizePath(prefix);
    return this.#paths().filter((path) => hasPathPrefix(path, normalized));
  }

  #paths(): string[] {
    this.#sortedPaths ??= [...this.#entries.keys()].sort();
    return this.#sortedPaths;
  }

  #reportMissing(path: string, key: string, objectPath: string): void {
    if (this.#reported.has(path)) return;
    this.#reported.add(path);
    this.#onDiagnostic?.({
      severity: 'warning',
      code: 'pack/not-found',
      message: `Missing asset object for "${key}": ${objectPath}`,
      path,
      source: this.name,
    });
  }
}

/** Create a {@link HasherSource}; sugar for `new HasherSource(store, index, options)`. */
export function createHasherSource(
  store: HashedObjectStore,
  index: unknown,
  options: HashedSourceOptions = {},
): HasherSource {
  return new HasherSource(store, index, options);
}

/**
 * Validate an already-parsed index and return its `objects` map.
 *
 * The index usually comes straight from `JSON.parse`, so the shape is checked
 * here instead of trusting the caller. Shape problems reuse `pack/invalid-json`
 * because the index is a content file, not pack metadata: the bytes parsed, they
 * just do not describe an asset index.
 */
function readIndexObjects(index: unknown, source: string): [string, AssetIndexObject][] {
  if (!isPlainObject(index) || !isPlainObject(index.objects)) {
    throw new ItemFrameError(
      'pack/invalid-json',
      `Invalid asset index for "${source}": expected {"objects": {"<key>": {"hash": "..."}}}`,
      { resource: 'indexes', source },
    );
  }
  if (index.virtual === true) {
    // Virtual indexes store objects under their logical path instead of by hash,
    // so the mapping below would produce paths that match no object; failing
    // loudly beats a silently empty source.
    throw new ItemFrameError(
      'core/not-implemented',
      `Virtual asset indexes are not supported (index for "${source}")`,
      { resource: 'indexes', source },
    );
  }

  const objects: [string, AssetIndexObject][] = [];
  for (const [key, raw] of Object.entries(index.objects)) {
    if (!isPlainObject(raw) || typeof raw.hash !== 'string' || !HASH_PATTERN.test(raw.hash)) {
      throw new ItemFrameError(
        'pack/invalid-json',
        `Asset index for "${source}" has an invalid object entry for "${key}"`,
        { resource: 'indexes', source },
      );
    }
    const size = raw.size;
    objects.push([
      key,
      typeof size === 'number' ? { hash: raw.hash, size } : { hash: raw.hash },
    ]);
  }
  return objects;
}
