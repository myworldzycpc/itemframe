/**
 * Zip pack source.
 *
 * Minecraft packs are distributed as zips, so this is the source that has to
 * behave most like the real launcher: parse once, keep only the central
 * directory in memory, and inflate individual entries on demand. Extracting the
 * whole archive up front would turn a 300 MB resource pack into a 300 MB memory
 * spike, and the renderer usually needs a few dozen files.
 *
 * Supported: stored (method 0) and deflate (method 8), plus minimal zip64
 * central-directory handling. Deflate is decoded with the standard
 * `DecompressionStream('deflate-raw')`, which exists in browsers and in Node
 * 22.6+, so the package keeps zero runtime dependencies.
 */

import { ItemFrameError } from '@itemframe/core';
import { hasPathPrefix, normalizePath } from '../paths.ts';
import type { PackManifest, PackSource } from '../types.ts';

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const ZIP64_END_SIGNATURE = 0x06064b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EXTRA_ID = 0x0001;

const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

const UTF8 = new TextDecoder('utf-8');

interface ZipEntry {
  readonly path: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

interface Zip64Fields {
  readonly uncompressedSize?: number;
  readonly compressedSize?: number;
  readonly localHeaderOffset?: number;
}

/** Options for {@link ZipSource}. */
export interface ZipSourceOptions {
  /** Display name used in diagnostics. Defaults to `zip`. */
  readonly name?: string;
  /** Pre-parsed `pack.json`, when the caller already decoded it. */
  readonly manifest?: PackManifest | null;
}

/**
 * A {@link PackSource} over an in-memory zip archive.
 *
 * The archive bytes are retained (the source is a live view of the zip), while
 * decompressed entry payloads are produced per {@link ZipSource.read} call and
 * never cached here — the reader owns JSON caching, and large textures should
 * not be pinned by the source.
 */
export class ZipSource implements PackSource {
  readonly kind = 'zip' as const;
  readonly name: string;
  readonly manifest: PackManifest | null;

  readonly #bytes: Uint8Array;
  readonly #view: DataView;
  readonly #entries: Map<string, ZipEntry>;

  constructor(bytes: Uint8Array | ArrayBuffer, options: ZipSourceOptions = {}) {
    if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
    if (!(bytes instanceof Uint8Array)) {
      throw new ItemFrameError('core/invalid-argument', 'ZipSource requires a Uint8Array');
    }
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.name = options.name ?? 'zip';
    this.manifest = options.manifest ?? null;
    this.#entries = readCentralDirectory(this.#view, this.name);
  }

  /** Number of file entries (directories are skipped). */
  get entryCount(): number {
    return this.#entries.size;
  }

  async has(path: string): Promise<boolean> {
    return this.#entries.has(normalizePath(path));
  }

  async read(path: string): Promise<Uint8Array | null> {
    const normalized = normalizePath(path);
    const entry = this.#entries.get(normalized);
    if (!entry) return null;
    return this.#extract(entry);
  }

  async list(prefix: string): Promise<string[]> {
    const normalized = normalizePath(prefix);
    return [...this.#entries.keys()]
      .filter((path) => hasPathPrefix(path, normalized))
      .sort();
  }

  #extract(entry: ZipEntry): Promise<Uint8Array> {
    const view = this.#view;
    const header = entry.localHeaderOffset;
    if (header + 30 > view.byteLength || view.getUint32(header, true) !== LOCAL_HEADER_SIGNATURE) {
      throw invalidZip(this.name, `bad local file header for "${entry.path}"`);
    }
    const flags = view.getUint16(header + 6, true);
    if (flags & 0x0001) {
      throw invalidZip(this.name, `encrypted entries are not supported ("${entry.path}")`);
    }
    const nameLength = view.getUint16(header + 26, true);
    const extraLength = view.getUint16(header + 28, true);
    const dataStart = header + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > this.#bytes.byteLength) {
      throw invalidZip(this.name, `entry data out of bounds ("${entry.path}")`);
    }
    // `slice` (not `subarray`) copies the entry payload: it keeps `compressed`
    // backed by a plain ArrayBuffer, which the Web Streams typings require, and
    // detaches the decoded data from later archive mutations.
    const compressed = this.#bytes.slice(dataStart, dataEnd);

    if (entry.method === METHOD_STORED) {
      if (compressed.byteLength !== entry.uncompressedSize) {
        throw invalidZip(this.name, `stored size mismatch ("${entry.path}")`);
      }
      return Promise.resolve(compressed);
    }
    if (entry.method === METHOD_DEFLATE) {
      return inflateRaw(compressed, entry, this.name);
    }
    throw invalidZip(
      this.name,
      `unsupported compression method ${entry.method} ("${entry.path}")`,
    );
  }
}

/** Create a {@link ZipSource}; sugar for `new ZipSource(bytes, options)`. */
export function createZipSource(
  bytes: Uint8Array | ArrayBuffer,
  options: ZipSourceOptions = {},
): ZipSource {
  return new ZipSource(bytes, options);
}

function readCentralDirectory(view: DataView, source: string): Map<string, ZipEntry> {
  const eocdOffset = findEndOfCentralDirectory(view, source);

  let totalEntries = view.getUint16(eocdOffset + 10, true);
  let directoryOffset = view.getUint32(eocdOffset + 16, true);

  if (
    totalEntries === 0xffff ||
    directoryOffset === 0xffffffff ||
    view.getUint32(eocdOffset + 12, true) === 0xffffffff
  ) {
    const zip64 = readZip64End(view, eocdOffset, source);
    totalEntries = zip64.totalEntries;
    directoryOffset = zip64.directoryOffset;
  }

  const entries = new Map<string, ZipEntry>();
  let offset = directoryOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > view.byteLength) {
      throw invalidZip(source, 'central directory is truncated');
    }
    if (view.getUint32(offset, true) !== CENTRAL_HEADER_SIGNATURE) {
      throw invalidZip(source, `bad central directory record at ${offset}`);
    }
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const nameStart = offset + 46;
    if (nameStart + nameLength > view.byteLength) {
      throw invalidZip(source, 'central directory name out of bounds');
    }

    const zip64 = readZip64Fields(
      view,
      nameStart + nameLength,
      extraLength,
      uncompressedSize === 0xffffffff,
      compressedSize === 0xffffffff,
      localHeaderOffset === 0xffffffff,
      source,
    );

    const rawName = UTF8.decode(
      new Uint8Array(view.buffer, view.byteOffset + nameStart, nameLength),
    );
    const normalized = normalizePath(rawName);
    const isDirectory = rawName.endsWith('/') || rawName.endsWith('\\');
    if (!isDirectory && normalized) {
      entries.set(normalized, {
        path: normalized,
        method,
        compressedSize: zip64.compressedSize ?? compressedSize,
        uncompressedSize: zip64.uncompressedSize ?? uncompressedSize,
        localHeaderOffset: zip64.localHeaderOffset ?? localHeaderOffset,
      });
    }

    offset = nameStart + nameLength + extraLength + commentLength;
  }

  return entries;
}

function findEndOfCentralDirectory(view: DataView, source: string): number {
  const minimumOffset = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let offset = view.byteLength - 22; offset >= minimumOffset; offset -= 1) {
    if (view.getUint32(offset, true) !== END_OF_CENTRAL_DIRECTORY_SIGNATURE) continue;
    const commentLength = view.getUint16(offset + 20, true);
    // Reject signature-looking bytes inside file data or a comment: a real EOCD
    // ends exactly where the archive ends.
    if (offset + 22 + commentLength === view.byteLength) return offset;
  }
  throw invalidZip(source, 'not a zip archive (end of central directory not found)');
}

function readZip64End(
  view: DataView,
  eocdOffset: number,
  source: string,
): { totalEntries: number; directoryOffset: number } {
  const locatorOffset = eocdOffset - 20;
  if (locatorOffset < 0 || view.getUint32(locatorOffset, true) !== ZIP64_LOCATOR_SIGNATURE) {
    throw invalidZip(source, 'zip64 end of central directory locator is missing');
  }
  const zip64Offset = readUint64(view, locatorOffset + 8, source);
  if (zip64Offset + 56 > view.byteLength) {
    throw invalidZip(source, 'zip64 end of central directory is out of bounds');
  }
  if (view.getUint32(zip64Offset, true) !== ZIP64_END_SIGNATURE) {
    throw invalidZip(source, 'bad zip64 end of central directory signature');
  }
  return {
    totalEntries: readUint64(view, zip64Offset + 32, source),
    directoryOffset: readUint64(view, zip64Offset + 48, source),
  };
}

function readZip64Fields(
  view: DataView,
  start: number,
  length: number,
  needUncompressed: boolean,
  needCompressed: boolean,
  needOffset: boolean,
  source: string,
): Zip64Fields {
  if (!needUncompressed && !needCompressed && !needOffset) return {};
  const end = start + length;
  if (end > view.byteLength) {
    throw invalidZip(source, 'entry extra field is out of bounds');
  }
  let offset = start;
  while (offset + 4 <= end) {
    const id = view.getUint16(offset, true);
    const size = view.getUint16(offset + 2, true);
    offset += 4;
    if (offset + size > end) break;
    if (id === ZIP64_EXTRA_ID) {
      const fields: { uncompressedSize?: number; compressedSize?: number; localHeaderOffset?: number } =
        {};
      let cursor = offset;
      if (needUncompressed) {
        fields.uncompressedSize = readUint64(view, cursor, source);
        cursor += 8;
      }
      if (needCompressed) {
        fields.compressedSize = readUint64(view, cursor, source);
        cursor += 8;
      }
      if (needOffset) {
        fields.localHeaderOffset = readUint64(view, cursor, source);
      }
      return fields;
    }
    offset += size;
  }
  throw invalidZip(source, 'missing zip64 extra field for a 32-bit overflow marker');
}

function readUint64(view: DataView, offset: number, source: string): number {
  if (offset + 8 > view.byteLength) {
    throw invalidZip(source, 'zip64 integer is out of bounds');
  }
  const value = view.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw invalidZip(source, 'zip64 integer exceeds the safe integer range');
  }
  return Number(value);
}

async function inflateRaw(
  // Backed by a plain ArrayBuffer because the Web Streams typings reject
  // `SharedArrayBuffer`-backed views on the writable side of a transform.
  compressed: Uint8Array<ArrayBuffer>,
  entry: ZipEntry,
  source: string,
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new ItemFrameError(
      'pack/read-error',
      'DecompressionStream is not available; cannot read deflated zip entries',
      { resource: entry.path, source },
    );
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    // Stream the entry through the decoder instead of buffering a second copy:
    // only the compressed slice and the decoded chunks are alive at any time.
    const input = new ReadableStream<BufferSource>({
      start(controller) {
        controller.enqueue(compressed);
        controller.close();
      },
    });
    const decompressed = input.pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = decompressed.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > entry.uncompressedSize) {
        throw invalidZip(source, `inflated data exceeds declared size ("${entry.path}")`);
      }
      chunks.push(value);
    }
  } catch (cause) {
    if (cause instanceof ItemFrameError) throw cause;
    throw new ItemFrameError(
      'pack/invalid-zip',
      `Failed to inflate "${entry.path}": ${cause instanceof Error ? cause.message : String(cause)}`,
      { resource: entry.path, source },
      { cause },
    );
  }

  if (total !== entry.uncompressedSize) {
    throw invalidZip(source, `inflated size mismatch ("${entry.path}")`);
  }

  const output = new Uint8Array(total);
  let position = 0;
  for (const chunk of chunks) {
    output.set(chunk, position);
    position += chunk.byteLength;
  }
  return output;
}

function invalidZip(source: string, message: string): ItemFrameError {
  return new ItemFrameError('pack/invalid-zip', `Invalid zip "${source}": ${message}`, {
    source,
  });
}
