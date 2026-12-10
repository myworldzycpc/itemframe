/**
 * Tiny in-memory zip writer used by the zip and reader tests.
 *
 * Writing a real archive here (instead of checking a binary fixture into the
 * repository) keeps the tests self-contained and legal: the repo never ships
 * Minecraft assets, and the fixture is generated from source every run.
 *
 * Only the subset of the format the reader consumes is produced: local headers,
 * a central directory, an end-of-central-directory record, stored and deflated
 * entries. Deflate goes through the platform `CompressionStream`, which is also
 * how the tests prove the reader's `DecompressionStream` path.
 */

const encoder = new TextEncoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

/** One entry to place into the generated archive. */
export interface ZipFixtureEntry {
  readonly path: string;
  readonly data: string | Uint8Array | readonly number[];
  /** Store with deflate (method 8) instead of stored (method 0). */
  readonly deflate?: boolean;
  /** Override the method written to the headers; used to test unsupported methods. */
  readonly method?: number;
}

/** Compute the CRC-32 of a byte array. */
export function crc32(data: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of data) {
    value = (CRC_TABLE[(value ^ byte) & 0xff] as number) ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

/** Deflate a byte array with `CompressionStream('deflate-raw')`. */
export async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const input = new ReadableStream<BufferSource>({
    start(controller) {
      // Copy into a plain ArrayBuffer: the Web Streams typings reject
      // `SharedArrayBuffer`-backed views on the writable side.
      controller.enqueue(data.slice());
      controller.close();
    },
  });
  const stream = input.pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Build a zip archive from the given entries. */
export async function buildZip(entries: readonly ZipFixtureEntry[]): Promise<Uint8Array> {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const data = toBytes(entry.data);
    const method = entry.method ?? (entry.deflate ? 8 : 0);
    const body = method === 8 ? await deflateRaw(data) : data;
    const name = encoder.encode(entry.path);
    const checksum = crc32(data);

    const local = new Uint8Array(30 + name.length + body.byteLength);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true); // version needed
    localView.setUint16(6, 0, true); // flags
    localView.setUint16(8, method, true);
    localView.setUint16(10, 0, true); // mod time
    localView.setUint16(12, 0x21, true); // mod date
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, body.byteLength, true);
    localView.setUint32(22, data.byteLength, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true); // extra length
    local.set(name, 30);
    local.set(body, 30 + name.length);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true); // version made by
    centralView.setUint16(6, 20, true); // version needed
    centralView.setUint16(8, 0, true); // flags
    centralView.setUint16(10, method, true);
    centralView.setUint16(12, 0, true); // mod time
    centralView.setUint16(14, 0x21, true); // mod date
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, body.byteLength, true);
    centralView.setUint32(24, data.byteLength, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true); // extra length
    centralView.setUint16(32, 0, true); // comment length
    centralView.setUint16(34, 0, true); // disk number
    centralView.setUint16(36, 0, true); // internal attributes
    centralView.setUint32(38, 0, true); // external attributes
    centralView.setUint32(42, offset, true); // local header offset
    central.set(name, 46);

    localParts.push(local);
    centralParts.push(central);
    offset += local.byteLength;
  }

  const centralSize = centralParts.reduce((total, part) => total + part.byteLength, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  endView.setUint16(20, 0, true);

  const archive = new Uint8Array(offset + centralSize + end.byteLength);
  let position = 0;
  for (const part of [...localParts, ...centralParts, end]) {
    archive.set(part, position);
    position += part.byteLength;
  }
  return archive;
}

function toBytes(data: string | Uint8Array | readonly number[]): Uint8Array {
  if (typeof data === 'string') return encoder.encode(data);
  if (data instanceof Uint8Array) return data;
  return new Uint8Array(data);
}
