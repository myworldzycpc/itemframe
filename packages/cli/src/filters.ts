/**
 * Build-time path filters for `pack build`.
 *
 * `pack build` normally copies everything a source offers. A site that only
 * needs one mod's steel pipe does not want to pay for the other 120 MB, so the
 * CLI accepts repeatable include/exclude filters.
 *
 * Filtering happens at the *source* boundary (see {@link FilteredSource}) rather
 * than after copying, because the copy step and the index builders must agree:
 * if a filter drops an item's model, `index/items.json` must not advertise it,
 * or the runtime will try to render a file the pack does not contain. Wrapping
 * sources means every consumer — `copySubtree` and `buildIndexes` alike — sees
 * one filtered view through the same {@link PackReader}.
 *
 * This module also owns the glob dialect, implemented here because the CLI has
 * no runtime dependencies:
 *
 * - `*` matches any run of characters **except** `/`;
 * - `?` matches one character except `/`;
 * - `**` matches across `/`; a `**` token immediately before a `/` also matches
 *   zero directories, so `assets/x/` + `**` + `/foo*` matches both
 *   `assets/x/foo.json` and `assets/x/models/foo.json`.
 *
 * Patterns and pack paths are matched case-sensitively, as pack contents are.
 */

import { ItemFrameError, normalizeId, splitId, unique } from '@itemframe/core';
import {
  normalizeNamespace,
  normalizePath,
  type PackFilters,
  type PackManifest,
  type PackSource,
  type PackSourceKind,
} from '@itemframe/assets';

/** A filter set compiled into a predicate, ready to wrap sources with. */
export interface PreparedFilters {
  /** True when at least one filter is set; when false, sources are untouched. */
  readonly active: boolean;
  /** Normalized, deduplicated values recorded in `pack.json`. */
  readonly filters: PackFilters;
  /** True when `path` survives the filters. */
  readonly keep: (path: string) => boolean;
}

/**
 * Normalize a filter set and compile it to a predicate.
 *
 * Values are validated eagerly (namespace syntax, id syntax, non-empty globs) so
 * a typo fails before the build starts writing output. The recorded `filters`
 * are the normalized forms, so `pack.json` reproduces exactly what was applied.
 */
export function prepareFilters(input: PackFilters = {}): PreparedFilters {
  const includeNamespaces = unique(
    (input.includeNamespaces ?? []).map((namespace) => normalizeNamespace(namespace)),
  );
  const includePaths = unique(
    (input.includePaths ?? []).map((glob) => normalizeGlob(glob, '--include-path')),
  );
  const excludePaths = unique(
    (input.excludePaths ?? []).map((glob) => normalizeGlob(glob, '--exclude-path')),
  );
  const includeIds = unique((input.includeIds ?? []).map((id) => normalizeId(id)));

  // Include-id contributes globs; "some include matched" treats paths and ids as
  // one OR-ed set, which is what a user typing both expects.
  const includes = [...includePaths, ...includeIds.flatMap(idGlobPatterns)];
  const active = includeNamespaces.length > 0 || includes.length > 0 || excludePaths.length > 0;

  const filters: PackFilters = {
    ...(includeNamespaces.length > 0 ? { includeNamespaces } : {}),
    ...(includePaths.length > 0 ? { includePaths } : {}),
    ...(excludePaths.length > 0 ? { excludePaths } : {}),
    ...(includeIds.length > 0 ? { includeIds } : {}),
  };

  const keep = (path: string): boolean => {
    const normalized = normalizePath(path);
    if (!normalized) return false;
    // Root metadata is never filtered: the builder still needs `pack.mcmeta` to
    // learn the pack format, and a content filter should not change what a pack
    // *is*.
    if (!isContentPath(normalized)) return true;
    if (includeNamespaces.length > 0) {
      const namespace = namespaceOf(normalized);
      if (namespace === null || !includeNamespaces.includes(namespace)) return false;
    }
    if (includes.length > 0 && !includes.some((pattern) => globMatch(pattern, normalized))) {
      return false;
    }
    if (excludePaths.some((pattern) => globMatch(pattern, normalized))) return false;
    return true;
  };

  return { active, filters, keep };
}

/**
 * Wrap every source in a filtered view, unless no filter is active.
 *
 * All sources get the *same* predicate, so override resolution agrees with what
 * is copied: a file hidden in a high-priority pack does not accidentally expose
 * the lower pack's version of it.
 */
export function filterSources(
  sources: readonly PackSource[],
  prepared: PreparedFilters,
): PackSource[] {
  if (!prepared.active) return [...sources];
  return sources.map((source) => new FilteredSource(source, prepared.keep));
}

/**
 * Match a pack path against a glob using the CLI dialect.
 *
 * Patterns are compiled once and cached: a build matches tens of thousands of
 * paths against a handful of patterns.
 */
export function globMatch(pattern: string, path: string): boolean {
  const normalizedPath = normalizePath(path);
  if (!normalizedPath) return false;
  let regex = globCache.get(pattern);
  if (regex === undefined) {
    regex = globToRegExp(pattern);
    if (globCache.size >= GLOB_CACHE_LIMIT) globCache.clear();
    globCache.set(pattern, regex);
  }
  return regex.test(normalizedPath);
}

/** A {@link PackSource} view that hides paths rejected by `keep`. */
export class FilteredSource implements PackSource {
  readonly #source: PackSource;
  readonly #keep: (path: string) => boolean;

  /** Delegated so callers that own a source (a zip index, an fs handle) can release it. */
  readonly close: (() => Promise<void>) | undefined;

  constructor(source: PackSource, keep: (path: string) => boolean) {
    this.#source = source;
    this.#keep = keep;
    const close = source.close;
    this.close = close ? () => close.call(source) : undefined;
  }

  get name(): string {
    return this.#source.name;
  }

  get kind(): PackSourceKind {
    return this.#source.kind;
  }

  get manifest(): PackManifest | null {
    return this.#source.manifest;
  }

  async has(path: string): Promise<boolean> {
    const normalized = normalizePath(path);
    if (!normalized || !this.#keep(normalized)) return false;
    return this.#source.has(normalized);
  }

  async read(path: string): Promise<Uint8Array | null> {
    const normalized = normalizePath(path);
    if (!normalized || !this.#keep(normalized)) return null;
    return this.#source.read(normalized);
  }

  async list(prefix: string): Promise<string[]> {
    const paths = await this.#source.list(prefix);
    const kept: string[] = [];
    for (const raw of paths) {
      const path = normalizePath(raw);
      if (path && this.#keep(path)) kept.push(path);
    }
    return kept;
  }
}

/**
 * Create the glob patterns an `--include-id` entry contributes; see
 * {@link prepareFilters}.
 *
 * An id names a *file*, not a prefix: `ns:path` keeps only files whose basename
 * is exactly `path` (optionally followed by `.` and an extension), anywhere
 * under `assets/<ns>/` or `data/<ns>/`. So `elements-plus:steel_pipe` matches
 * `models/item/steel_pipe.json`, `blockstates/steel_pipe.json` and
 * `textures/item/steel_pipe.png`, but not `steel_pipe_i.json`,
 * `rust_steel_pipe.json` or `steel_pipe_from_rust.json`; a namespaced subpath
 * still works: `minecraft:block/stone` matches files named `stone` with any
 * extension inside a `block/` folder, at any depth under `assets/minecraft/` or
 * `data/minecraft/`.
 *
 * This is a documented **path heuristic, not a dependency walk**: a file that
 * *references* the id under a different file name (an aliased texture, a shared
 * `lang/*.json`) is not pulled in.
 *
 * `normalizeId` only allows `[a-z0-9_.-/]` in the path, so embedding it here
 * cannot inject glob metacharacters.
 */
function idGlobPatterns(id: string): string[] {
  const { namespace, path } = splitId(id);
  const patterns: string[] = [];
  for (const root of ['assets', 'data'] as const) {
    // The dot after `<path>` is required, so `steel_pipe_i` / `steel_pipe_foo`
    // never match; the second pattern keeps an extension-less file named
    // exactly after the id.
    patterns.push(`${root}/${namespace}/**/${path}.*`, `${root}/${namespace}/**/${path}`);
  }
  return patterns;
}

/**
 * True for paths filters may touch: `assets/` and `data/` files.
 *
 * Everything else (`pack.mcmeta`, `pack.json`, future root metadata) passes
 * through, which is what keeps a filtered build a valid pack.
 */
function isContentPath(path: string): boolean {
  return path.startsWith('assets/') || path.startsWith('data/');
}

/** Namespace segment of an `assets/<ns>/...` or `data/<ns>/...` path. */
function namespaceOf(path: string): string | null {
  const segments = path.split('/');
  if (segments.length < 3) return null;
  return segments[1] || null;
}

/** Normalize a user-supplied glob to the dialect's canonical form. */
function normalizeGlob(input: string, flag: string): string {
  if (typeof input !== 'string') {
    throw new ItemFrameError('core/invalid-argument', `${flag} requires a glob pattern`);
  }
  let pattern = input.trim().replace(/\\/g, '/');
  while (pattern.startsWith('./')) pattern = pattern.slice(2);
  pattern = pattern.replace(/^\/+/, '');
  if (!pattern) {
    throw new ItemFrameError('core/invalid-argument', `${flag} requires a non-empty glob pattern`);
  }
  // A trailing slash means "everything below"; make that explicit instead of
  // matching only the directory marker, which never appears in a listing.
  if (pattern.endsWith('/')) pattern += '**';
  return pattern;
}

const GLOB_CACHE_LIMIT = 512;
const globCache = new Map<string, RegExp>();

/** Compile one glob to an anchored RegExp. */
function globToRegExp(pattern: string): RegExp {
  let source = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        index += 1;
        if (pattern[index + 1] === '/') {
          index += 1;
          // `**/` also matches zero directories.
          source += '(?:[^/]+/)*';
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
      continue;
    }
    if (char === '?') {
      source += '[^/]';
      continue;
    }
    source += escapeRegExp(char);
  }
  return new RegExp(`^${source}$`);
}

function escapeRegExp(char: string): string {
  return /[.*+?^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
}
