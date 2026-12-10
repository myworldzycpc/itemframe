/**
 * Node-only directory pack source.
 *
 * This is what the CLI and server-side tooling use to point at an extracted
 * client jar, a resource pack folder, or a `itemframe-cli` build output. It is
 * deliberately kept out of the package's root entry point: importing
 * `node:fs/promises` from a browser bundle either fails the build or forces a
 * polyfill, so callers that need it import `@itemframe/assets/node`.
 *
 * All listing is root-relative and slash-separated, matching the pack path
 * conventions of the rest of the package even on Windows.
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ItemFrameError } from '@itemframe/core';
import { decodeText, parseJson } from '../json.ts';
import { parseManifest } from '../manifest.ts';
import { normalizePath } from '../paths.ts';
import type { PackManifest, PackSource } from '../types.ts';

/** Options for {@link DirectorySource}. */
export interface DirectorySourceOptions {
  /** Display name used in diagnostics. Defaults to the directory name. */
  readonly name?: string;
  /** Pre-parsed `pack.json`; otherwise it is read lazily by {@link DirectorySource.open}. */
  readonly manifest?: PackManifest | null;
}

/**
 * A {@link PackSource} backed by a directory on disk.
 *
 * Use the static {@link DirectorySource.open} factory instead of the
 * constructor when you want `pack.json` parsed eagerly; the constructor skips
 * I/O so it stays synchronous, which matters when a pack stack is assembled
 * before any loading starts.
 */
export class DirectorySource implements PackSource {
  readonly kind = 'directory' as const;
  readonly name: string;
  readonly root: string;

  manifest: PackManifest | null;

  readonly #rootPrefix: string;

  constructor(root: string | URL, options: DirectorySourceOptions = {}) {
    this.root = typeof root === 'string' ? resolve(root) : resolve(fileURLToPath(root));
    this.name = options.name ?? basename(this.root) ?? 'directory';
    this.manifest = options.manifest ?? null;
    this.#rootPrefix = this.root.endsWith(sep) ? this.root : `${this.root}${sep}`;
  }

  /**
   * Open a directory and parse its `pack.json` once.
   *
   * Missing `pack.json` is fine (source packs often do not have one); a present
   * but invalid one rejects, because silently ignoring build metadata hides
   * exactly the defect the manifest exists to report.
   */
  static async open(
    root: string | URL,
    options: DirectorySourceOptions = {},
  ): Promise<DirectorySource> {
    const source = new DirectorySource(root, options);
    if (options.manifest === undefined) {
      const manifest = await source.#readManifest();
      if (manifest) source.manifest = manifest;
    }
    return source;
  }

  async has(path: string): Promise<boolean> {
    const normalized = normalizePath(path);
    if (!normalized) return false;
    try {
      const info = await stat(this.#resolve(normalized));
      return info.isFile();
    } catch (error) {
      if (isNotFound(error)) return false;
      throw this.#readError(normalized, error);
    }
  }

  async read(path: string): Promise<Uint8Array | null> {
    const normalized = normalizePath(path);
    if (!normalized) return null;
    try {
      const data = await readFile(this.#resolve(normalized));
      // Copy out of the pooled Buffer so callers own the bytes they get.
      return new Uint8Array(data);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw this.#readError(normalized, error);
    }
  }

  async list(prefix: string): Promise<string[]> {
    const normalized = normalizePath(prefix);
    const start = normalized ? this.#resolve(normalized) : this.root;
    let info;
    try {
      info = await stat(start);
    } catch (error) {
      if (isNotFound(error)) return [];
      throw this.#readError(normalized, error);
    }
    if (!info.isDirectory()) return normalized ? [normalized] : [];
    const files: string[] = [];
    await this.#walk(start, normalized, files);
    return files.sort();
  }

  async #walk(directory: string, prefix: string, output: string[]): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      throw this.#readError(prefix, error);
    }
    for (const entry of entries) {
      const childPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await this.#walk(join(directory, entry.name), childPrefix, output);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        output.push(normalizePath(childPrefix));
      }
    }
  }

  async #readManifest(): Promise<PackManifest | null> {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await readFile(join(this.root, 'pack.json')));
    } catch (error) {
      if (isNotFound(error)) return null;
      throw this.#readError('pack.json', error);
    }
    const text = decodeText(bytes, 'pack.json', this.name);
    return parseManifest(parseJson<unknown>(text, 'pack.json', this.name));
  }

  #resolve(packPath: string): string {
    const full = resolve(this.root, ...packPath.split('/'));
    if (full !== this.root && !full.startsWith(this.#rootPrefix)) {
      // normalizePath clamps `..`, so this is a belt-and-braces guard against
      // surprising platform path rules rather than the primary defence.
      throw new ItemFrameError(
        'core/invalid-argument',
        `Path escapes the pack root: "${packPath}"`,
        { resource: packPath, source: this.name },
      );
    }
    return full;
  }

  #readError(path: string, cause: unknown): ItemFrameError {
    return new ItemFrameError(
      'pack/read-error',
      `Failed to read "${path}" from "${this.root}"`,
      { resource: path, source: this.name },
      { cause },
    );
  }
}

/** Create a {@link DirectorySource} and parse `pack.json`; see {@link DirectorySource.open}. */
export function createDirectorySource(
  root: string | URL,
  options: DirectorySourceOptions = {},
): Promise<DirectorySource> {
  return DirectorySource.open(root, options);
}

function isNotFound(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}
