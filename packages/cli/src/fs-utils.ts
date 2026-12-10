/**
 * Filesystem plumbing for the CLI.
 *
 * The runtime library is browser-first, so anything that touches `node:fs` lives
 * here and is only imported by command modules. Two responsibilities:
 *
 * - turn a path into the right {@link PackSource} (directory, `.jar`, `.zip`);
 * - write a pack back out in a deterministic, diff-friendly way.
 *
 * Determinism matters: a rebuilt pack should produce an identical tree when
 * nothing changed, otherwise every version bump turns into a noise commit. All
 * writes sort keys, use `\n` and avoid timestamps except the explicit
 * `generatedAt` field.
 */

import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';

import {
  createDirectorySource,
  createPackReader,
  createResourcePack,
  createZipSource,
  type PackReader,
  type PackSource,
  type ResourcePack,
} from '@itemframe/assets/node';

/** A resolved input: the source plus where it came from, for diagnostics. */
export interface InputSource {
  readonly path: string;
  readonly source: PackSource;
}

/** True when `path` is a directory. */
export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** Expand a path (file or directory) into one source per pack. */
export async function sourceFromPath(path: string): Promise<PackSource> {
  const absolute = resolve(path);
  const info = await stat(absolute);
  if (info.isDirectory()) {
    return createDirectorySource(absolute, { name: basename(absolute) });
  }
  const extension = extname(absolute).toLowerCase();
  if (extension === '.jar' || extension === '.zip') {
    const bytes = await readFile(absolute);
    return createZipSource(new Uint8Array(bytes), { name: basename(absolute) });
  }
  throw new Error(`Unsupported input "${path}": expected a directory, .jar or .zip`);
}

/** All `.jar` files directly inside a directory, sorted. */
export async function jarsInDirectory(path: string): Promise<string[]> {
  if (!(await isDirectory(path))) return [];
  const entries = await readdir(path, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.jar'))
    .map((entry) => join(path, entry.name))
    .sort();
}

/** Collect sources for a list of paths, in the order given. */
export async function sourcesFromPaths(paths: readonly string[]): Promise<InputSource[]> {
  const out: InputSource[] = [];
  for (const path of paths) {
    out.push({ path, source: await sourceFromPath(path) });
  }
  return out;
}

/** Build a reader over sources (lowest priority first). */
export async function readerFrom(sources: readonly PackSource[]): Promise<PackReader> {
  const packs: ResourcePack[] = [];
  for (const source of sources) packs.push(await createResourcePack(source));
  return createPackReader({ packs });
}

/** Normalise an absolute path to pack-relative POSIX form. */
export function toPackPath(root: string, absolute: string): string {
  return relative(root, absolute).split(sep).join('/');
}

/** Create a directory (recursively) and return it. */
export async function ensureDir(path: string): Promise<string> {
  await mkdir(path, { recursive: true });
  return path;
}

/** Remove a directory if it exists. */
export async function removeDir(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

/** Write a file, creating parent directories. */
export async function writeBinary(path: string, bytes: Uint8Array): Promise<void> {
  await ensureDir(dirname(path));
  await writeFile(path, bytes);
}

/** Write UTF-8 text with `\n` newlines. */
export async function writeText(path: string, text: string): Promise<void> {
  await ensureDir(dirname(path));
  await writeFile(path, text.replace(/\r\n/g, '\n'), 'utf8');
}

/**
 * Write JSON deterministically.
 * `pretty: false` produces the compact form used for large indexes that the
 * browser downloads; `pretty: true` is for the manifest, which humans read.
 */
export async function writeJson(path: string, value: unknown, pretty = false): Promise<void> {
  const text = pretty ? `${JSON.stringify(value, null, 2)}\n` : `${JSON.stringify(value)}\n`;
  await writeText(path, text);
}

/** Copy every file resolved by `reader` under `prefix` into `outRoot`. */
export async function copySubtree(
  reader: PackReader,
  prefix: string,
  outRoot: string,
): Promise<{ files: number; bytes: number }> {
  const paths = await reader.list(prefix);
  let bytes = 0;
  let files = 0;
  for (const path of paths) {
    const data = await reader.readBinary(path);
    if (!data) continue;
    await writeBinary(join(outRoot, path), data);
    bytes += data.byteLength;
    files += 1;
  }
  return { files, bytes };
}

/** Read a JSON file from disk, returning `null` when missing. */
export async function readJsonFile<T = unknown>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Human readable byte size. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
