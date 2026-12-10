/**
 * In-memory pack source.
 *
 * This is the source used by tests, by `itemframe-cli` after it has already read
 * files into memory, and by hosts that build small synthetic packs (a mod's
 * overrides, a generated atlas) without touching a filesystem or the network.
 *
 * String values are stored as UTF-8 bytes so callers can describe text and
 * binary files with the same map.
 */

import { ItemFrameError } from '@itemframe/core';
import { decodeText } from '../json.ts';
import { parseManifest } from '../manifest.ts';
import { hasPathPrefix, normalizePath } from '../paths.ts';
import type { PackManifest, PackSource } from '../types.ts';

/** File contents accepted by {@link MemorySource}: text or raw bytes. */
export type MemoryFileData = string | Uint8Array;

/** Accepted file map shapes: a `Map`-like iterable or a plain record. */
export type MemoryFiles =
  | Iterable<readonly [string, MemoryFileData]>
  | Readonly<Record<string, MemoryFileData>>;

/** Options for {@link createMemorySource}. */
export interface MemorySourceOptions {
  /** Display name used in diagnostics. Defaults to `memory`. */
  readonly name?: string;
  /**
   * Pre-parsed `pack.json`. When omitted it is read from the `pack.json` entry,
   * if present, so a memory pack behaves like a real pack.
   */
  readonly manifest?: PackManifest | null;
}

const UTF8 = new TextEncoder();

/**
 * A {@link PackSource} backed by a map of pack paths to bytes.
 *
 * Paths are normalized on construction, so `String.fromCharCode` mistakes such
 * as backslashes or a leading slash cannot produce a source that misses lookups
 * made through {@link assetPath}.
 */
export class MemorySource implements PackSource {
  readonly kind = 'memory' as const;
  readonly name: string;
  readonly manifest: PackManifest | null;

  readonly #files = new Map<string, Uint8Array>();

  constructor(files: MemoryFiles = [], options: MemorySourceOptions = {}) {
    this.name = options.name ?? 'memory';
    for (const [path, data] of toEntries(files)) {
      const normalized = normalizePath(path);
      if (!normalized) {
        throw new ItemFrameError('core/invalid-argument', 'Memory source path must not be empty', {
          source: this.name,
        });
      }
      this.#files.set(normalized, encode(data, normalized, this.name));
    }

    if (options.manifest !== undefined) {
      this.manifest = options.manifest;
    } else {
      const packJson = this.#files.get('pack.json');
      this.manifest = packJson
        ? parseManifest(decodeText(packJson, 'pack.json', this.name))
        : null;
    }
  }

  async has(path: string): Promise<boolean> {
    return this.#files.has(normalizePath(path));
  }

  async read(path: string): Promise<Uint8Array | null> {
    const data = this.#files.get(normalizePath(path));
    // Copy on read: a caller mutating the result must not corrupt the pack.
    return data ? data.slice() : null;
  }

  async list(prefix: string): Promise<string[]> {
    const normalized = normalizePath(prefix);
    return [...this.#files.keys()].filter((path) => hasPathPrefix(path, normalized)).sort();
  }
}

/** Create a {@link MemorySource}; sugar for `new MemorySource(files, options)`. */
export function createMemorySource(
  files: MemoryFiles = [],
  options: MemorySourceOptions = {},
): MemorySource {
  return new MemorySource(files, options);
}

function toEntries(files: MemoryFiles): Iterable<readonly [string, MemoryFileData]> {
  if (typeof (files as Iterable<readonly [string, MemoryFileData]>)[Symbol.iterator] === 'function') {
    return files as Iterable<readonly [string, MemoryFileData]>;
  }
  return Object.entries(files as Readonly<Record<string, MemoryFileData>>);
}

function encode(data: MemoryFileData, path: string, source: string): Uint8Array {
  if (typeof data === 'string') return UTF8.encode(data);
  if (data instanceof Uint8Array) return data.slice();
  throw new ItemFrameError(
    'core/invalid-argument',
    `Memory source entry "${path}" must be a string or Uint8Array`,
    { resource: path, source },
  );
}
