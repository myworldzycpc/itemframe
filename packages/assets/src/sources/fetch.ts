/**
 * HTTP pack source.
 *
 * Built for "packs served from a CDN or a folder next to the page". The hard
 * part of remote packs is {@link FetchSource.list}: HTTP has no directory
 * listing, so an optional `index.json` (or newline-separated `files.txt`) is
 * fetched lazily and cached. When no index exists, `list` resolves to `[]` and
 * the source still serves every file whose path the caller already knows —
 * enumeration-dependent features degrade, nothing breaks.
 */

import { ItemFrameError } from '@itemframe/core';
import { hasPathPrefix, normalizePath } from '../paths.ts';
import type { PackManifest, PackSource } from '../types.ts';

/** The subset of `fetch` this source needs; injectable for tests/hosts. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Options for {@link FetchSource}. */
export interface FetchSourceOptions {
  /**
   * Directory URL the pack is served from, with or without a trailing slash.
   * Relative URLs such as `/packs/vanilla/` are supported.
   */
  readonly baseUrl: string;
  /** Display name used in diagnostics. Defaults to the last URL segment. */
  readonly name?: string;
  /** Index files tried in order, relative to `baseUrl`. Defaults to `index.json`, `files.txt`. */
  readonly indexFiles?: readonly string[];
  /** Pre-parsed `pack.json`, when the caller already fetched it. */
  readonly manifest?: PackManifest | null;
  /** `fetch` override for tests and non-standard hosts. Defaults to `globalThis.fetch`. */
  readonly fetch?: FetchLike;
}

const DEFAULT_INDEX_FILES: readonly string[] = ['index.json', 'files.txt'];

/**
 * A {@link PackSource} backed by an HTTP(S) directory.
 *
 * `read` and `has` are straightforward requests. Prefer `has` on hosts that do
 * not implement `HEAD`: it transparently retries with `GET` when `HEAD` is
 * rejected.
 */
export class FetchSource implements PackSource {
  readonly kind = 'http' as const;
  readonly name: string;
  readonly manifest: PackManifest | null;
  readonly baseUrl: string;

  readonly #fetch: FetchLike;
  readonly #indexFiles: readonly string[];
  #indexPromise: Promise<string[]> | null = null;

  constructor(options: FetchSourceOptions) {
    if (!options || typeof options.baseUrl !== 'string' || options.baseUrl.length === 0) {
      throw new ItemFrameError('core/invalid-argument', 'FetchSource requires a baseUrl');
    }
    const fetchImpl = options.fetch ?? globalThis.fetch?.bind(globalThis);
    if (typeof fetchImpl !== 'function') {
      throw new ItemFrameError(
        'core/invalid-argument',
        'No global fetch available; pass options.fetch or run on Node 22+/a browser',
      );
    }
    this.baseUrl = options.baseUrl;
    this.#fetch = fetchImpl;
    this.#indexFiles = options.indexFiles ?? DEFAULT_INDEX_FILES;
    this.manifest = options.manifest ?? null;
    this.name = options.name ?? defaultName(options.baseUrl);
  }

  async has(path: string): Promise<boolean> {
    const normalized = normalizePath(path);
    if (!normalized) return false;
    const url = this.#url(normalized);
    let response: Response;
    try {
      response = await this.#fetch(url, { method: 'HEAD' });
    } catch (cause) {
      throw networkError(this.name, url, normalized, cause);
    }
    if (response.ok) return true;
    if (response.status === 404 || response.status === 410) return false;
    // Hosts/CORS setups that reject HEAD must still be usable.
    if (response.status === 403 || response.status === 405 || response.status === 501) {
      return (await this.read(normalized)) !== null;
    }
    throw networkError(this.name, url, normalized);
  }

  async read(path: string): Promise<Uint8Array | null> {
    const normalized = normalizePath(path);
    if (!normalized) return null;
    const url = this.#url(normalized);
    let response: Response;
    try {
      response = await this.#fetch(url);
    } catch (cause) {
      throw networkError(this.name, url, normalized, cause);
    }
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) throw networkError(this.name, url, normalized);
    try {
      return new Uint8Array(await response.arrayBuffer());
    } catch (cause) {
      throw networkError(this.name, url, normalized, cause);
    }
  }

  async list(prefix: string): Promise<string[]> {
    const normalized = normalizePath(prefix);
    const index = await this.#loadIndex();
    return index.filter((path) => hasPathPrefix(path, normalized));
  }

  #url(path: string): string {
    const base = this.baseUrl.replace(/\/+$/, '');
    const encoded = path
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    return `${base}/${encoded}`;
  }

  #loadIndex(): Promise<string[]> {
    this.#indexPromise ??= this.#fetchIndex();
    return this.#indexPromise;
  }

  async #fetchIndex(): Promise<string[]> {
    for (const file of this.#indexFiles) {
      const url = this.#url(normalizePath(file));
      let response: Response;
      try {
        response = await this.#fetch(url);
      } catch {
        continue;
      }
      if (!response.ok) continue;
      let text: string;
      try {
        text = await response.text();
      } catch {
        continue;
      }
      const paths = parseIndex(text);
      if (paths.length > 0) {
        return [...new Set(paths.map(normalizePath).filter(Boolean))].sort();
      }
    }
    // No index: callers can still read known paths, enumeration is just empty.
    return [];
  }
}

/** Create a {@link FetchSource}; sugar for `new FetchSource(options)`. */
export function createFetchSource(options: FetchSourceOptions): FetchSource {
  return new FetchSource(options);
}

function parseIndex(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const value: unknown = JSON.parse(trimmed);
      if (Array.isArray(value)) return value.filter(isString);
      if (isRecord(value)) {
        const candidates = value.files ?? value.paths;
        if (Array.isArray(candidates)) return candidates.filter(isString);
      }
    } catch {
      // Fall through to the newline format: a `files.txt` may look like JSON
      // in its first bytes but is still a plain list.
    }
  }
  return trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

function defaultName(baseUrl: string): string {
  try {
    const url = new URL(baseUrl, 'http://itemframe.invalid');
    const segments = url.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    return last ? decodeURIComponent(last) : 'http';
  } catch {
    return 'http';
  }
}

function isString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function networkError(
  source: string,
  url: string,
  path: string,
  cause?: unknown,
): ItemFrameError {
  return new ItemFrameError(
    'pack/network-error',
    `Failed to fetch "${url}" for pack "${source}"`,
    { resource: path, source, url },
    cause === undefined ? undefined : { cause },
  );
}
