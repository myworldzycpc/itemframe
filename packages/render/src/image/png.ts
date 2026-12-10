/**
 * Dependency-free PNG codec.
 *
 * The renderer needs two things a canvas cannot give it in Node: decode a
 * packed texture to RGBA so the software rasteriser can sample it, and encode a
 * software surface back to a PNG so the CLI can write icons. Both directions use
 * the platform's `DecompressionStream` / `CompressionStream` (`deflate-raw`),
 * which are present in every current browser and in Node 18+.
 *
 * Scope: 8-bit, non-interlaced PNGs with colour types 0 (grey), 2 (RGB),
 * 3 (palette), 4 (grey+alpha) and 6 (RGBA), including `tRNS`. That is every
 * texture a Minecraft resource pack contains; interlaced or 16-bit images are
 * rejected loudly instead of being decoded wrongly.
 */

/** A decoded RGBA image. */
export interface PngImage {
  readonly width: number;
  readonly height: number;
  /** Row-major RGBA, length `width * height * 4`. */
  readonly data: Uint8ClampedArray;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let value = n;
    for (let k = 0; k < 8; k++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

/** CRC-32 over `bytes[start, end)`, as used by PNG chunks. */
function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
  );
}

function writeUint32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function chunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

/** Copy into an `ArrayBuffer`-backed view; `Blob`/`Response` reject shared buffers. */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Inflate a PNG image-data stream.
 *
 * PNG stores its pixels as a **zlib** stream (RFC 1950) inside `IDAT`, not as raw
 * deflate: there is a two-byte header and a trailing Adler-32 checksum. Using
 * `'deflate-raw'` here works only for files this same module produced and fails
 * on every real PNG — including the ones a browser's canvas encoder writes.
 * `'deflate'` is the zlib-wrapped variant, which is what the format requires.
 */
async function inflateImageData(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('png: DecompressionStream is unavailable in this environment');
  }
  try {
    const stream = new Blob([toArrayBuffer(bytes)])
      .stream()
      .pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (error) {
    // `Response.arrayBuffer()` reports a broken body as "Failed to fetch", which
    // says nothing about the cause. Re-throw with the PNG context attached.
    throw new Error(`png: could not inflate image data (${describe(error)})`);
  }
}

/** Compress image data the way PNG expects: zlib-wrapped deflate. */
async function deflateImageData(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'function') {
    throw new Error('png: CompressionStream is unavailable in this environment');
  }
  const stream = new Blob([toArrayBuffer(bytes)])
    .stream()
    .pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Short, stable description of a thrown value. */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Paeth predictor from the PNG specification. */
function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const distLeft = Math.abs(estimate - left);
  const distUp = Math.abs(estimate - up);
  const distUpLeft = Math.abs(estimate - upLeft);
  if (distLeft <= distUp && distLeft <= distUpLeft) return left;
  if (distUp <= distUpLeft) return up;
  return upLeft;
}

/** Colour-type channel counts for 8-bit images. */
const CHANNELS: Readonly<Record<number, number>> = Object.freeze({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 });

/**
 * Decode a PNG to RGBA.
 *
 * Rejects with a descriptive `Error` rather than returning `null`: callers that
 * want tolerant behaviour (the texture provider) catch and turn the failure into
 * a diagnostic.
 */
export async function decodePng(bytes: Uint8Array): Promise<PngImage> {
  if (!(bytes instanceof Uint8Array) || bytes.length < PNG_SIGNATURE.length + 12) {
    throw new Error('png: buffer is too short to be a PNG');
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) throw new Error('png: bad signature');
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let interlace = 0;
  let sawIhdr = false;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const idat: Uint8Array[] = [];

  let offset: number = PNG_SIGNATURE.length;
  while (offset + 12 <= bytes.length) {
    const length = readUint32(bytes, offset);
    const type = chunkType(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcEnd = dataEnd + 4;
    if (crcEnd > bytes.length) throw new Error(`png: truncated ${type} chunk`);

    const expectedCrc = crc32(bytes, offset + 4, dataEnd);
    const storedCrc = readUint32(bytes, dataEnd);
    if (expectedCrc !== storedCrc) throw new Error(`png: CRC mismatch in ${type} chunk`);

    if (type === 'IHDR') {
      if (sawIhdr) throw new Error('png: duplicate IHDR');
      if (length !== 13) throw new Error('png: malformed IHDR');
      width = readUint32(bytes, dataStart);
      height = readUint32(bytes, dataStart + 4);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      // Compression and filter methods are both specified as 0 for PNG.
      if (bytes[dataStart + 10] !== 0) throw new Error('png: unsupported compression method');
      if (bytes[dataStart + 11] !== 0) throw new Error('png: unsupported filter method');
      interlace = bytes[dataStart + 12];
      sawIhdr = true;
    } else if (type === 'PLTE') {
      palette = bytes.subarray(dataStart, dataEnd);
    } else if (type === 'tRNS') {
      transparency = bytes.subarray(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      idat.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    // Unknown ancillary chunks are skipped by design; no other critical chunk
    // is defined by the spec, so this is safe.

    offset = crcEnd;
  }

  if (!sawIhdr) throw new Error('png: missing IHDR');
  if (width <= 0 || height <= 0) throw new Error('png: zero-sized image');
  if (interlace !== 0) throw new Error('png: interlaced images are not supported');
  const channels = CHANNELS[colorType];
  if (channels === undefined) throw new Error(`png: unsupported colour type ${colorType}`);
  if (bitDepth !== 1 && bitDepth !== 2 && bitDepth !== 4 && bitDepth !== 8) {
    throw new Error(`png: unsupported bit depth ${bitDepth} (1, 2, 4 and 8 are implemented)`);
  }
  if (bitDepth < 8 && colorType !== 0 && colorType !== 3) {
    throw new Error(`png: bit depth ${bitDepth} is only valid for greyscale and palette images`);
  }
  if (colorType === 3 && !palette) throw new Error('png: palette image without PLTE');
  if (idat.length === 0) throw new Error('png: missing IDAT');

  const total = idat.reduce((sum, chunk) => sum + chunk.length, 0);
  const compressed = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of idat) {
    compressed.set(chunk, cursor);
    cursor += chunk.length;
  }
  const raw = await inflateImageData(compressed);

  // Rows are packed at the source bit depth: 1/2/4-bit images store several
  // samples per byte. Filtering is defined on *bytes*, with a step of
  // `ceil(bitsPerPixel / 8)` (always 1 for sub-byte depths), so the unfilter loop
  // works on packed rows and the samples are unpacked afterwards.
  const bitsPerPixel = channels * bitDepth;
  const bytesPerRow = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const expected = (bytesPerRow + 1) * height;
  if (raw.length < expected) {
    throw new Error(`png: image data is truncated (${raw.length} of ${expected} bytes)`);
  }

  // Undo per-scanline filters. `packed` keeps the source channel layout and bit
  // depth; RGBA expansion happens afterwards so each colour type is handled once.
  const packed = new Uint8Array(height * bytesPerRow);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (bytesPerRow + 1)];
    const from = y * (bytesPerRow + 1) + 1;
    const to = y * bytesPerRow;
    for (let x = 0; x < bytesPerRow; x++) {
      const value = raw[from + x];
      const left = x >= bpp ? packed[to + x - bpp] : 0;
      const up = y > 0 ? packed[to - bytesPerRow + x] : 0;
      const upLeft = y > 0 && x >= bpp ? packed[to - bytesPerRow + x - bpp] : 0;
      let result: number;
      switch (filter) {
        case 0:
          result = value;
          break;
        case 1:
          result = value + left;
          break;
        case 2:
          result = value + up;
          break;
        case 3:
          result = value + ((left + up) >> 1);
          break;
        case 4:
          result = value + paeth(left, up, upLeft);
          break;
        default:
          throw new Error(`png: unknown row filter ${filter}`);
      }
      packed[to + x] = result & 0xff;
    }
  }

  // One byte per sample, MSB-first within each byte, exactly as the spec packs
  // sub-byte samples.
  let out: Uint8Array;
  if (bitDepth === 8) {
    out = packed;
  } else {
    const perRow = width * channels;
    out = new Uint8Array(perRow * height);
    const mask = (1 << bitDepth) - 1;
    for (let y = 0; y < height; y++) {
      for (let sample = 0; sample < perRow; sample++) {
        const bit = sample * bitDepth;
        const byte = packed[y * bytesPerRow + (bit >> 3)];
        const shift = 8 - bitDepth - (bit & 7);
        out[y * perRow + sample] = (byte >> shift) & mask;
      }
    }
  }

  const data = new Uint8ClampedArray(width * height * 4);
  const transparentGray =
    colorType === 0 && transparency && transparency.length >= 2
      ? (transparency[0] << 8) | transparency[1]
      : -1;
  const transparentRgb =
    colorType === 2 && transparency && transparency.length >= 6
      ? [(transparency[0] << 8) | transparency[1], (transparency[2] << 8) | transparency[3], (transparency[4] << 8) | transparency[5]]
      : null;

  for (let i = 0; i < width * height; i++) {
    const target = i * 4;
    const source = i * channels;
    switch (colorType) {
      case 0: {
        // Sub-byte greyscale is scaled to the full range, but `tRNS` compares the
        // *raw* sample, which is what the chunk stores.
        const rawGray = out[source];
        const gray =
          bitDepth === 8 ? rawGray : Math.round((rawGray * 255) / ((1 << bitDepth) - 1));
        data[target] = gray;
        data[target + 1] = gray;
        data[target + 2] = gray;
        data[target + 3] = transparentGray === rawGray ? 0 : 255;
        break;
      }
      case 2: {
        const r = out[source];
        const g = out[source + 1];
        const b = out[source + 2];
        data[target] = r;
        data[target + 1] = g;
        data[target + 2] = b;
        data[target + 3] =
          transparentRgb && transparentRgb[0] === r && transparentRgb[1] === g && transparentRgb[2] === b ? 0 : 255;
        break;
      }
      case 3: {
        const index = out[source];
        const paletteOffset = index * 3;
        if (!palette || paletteOffset + 2 >= palette.length) {
          throw new Error(`png: palette index ${index} out of range`);
        }
        data[target] = palette[paletteOffset];
        data[target + 1] = palette[paletteOffset + 1];
        data[target + 2] = palette[paletteOffset + 2];
        data[target + 3] = transparency && index < transparency.length ? transparency[index] : 255;
        break;
      }
      case 4: {
        const gray = out[source];
        data[target] = gray;
        data[target + 1] = gray;
        data[target + 2] = gray;
        data[target + 3] = out[source + 1];
        break;
      }
      case 6: {
        data[target] = out[source];
        data[target + 1] = out[source + 1];
        data[target + 2] = out[source + 2];
        data[target + 3] = out[source + 3];
        break;
      }
    }
  }

  return { width, height, data };
}

/**
 * Encode RGBA as an 8-bit RGBA PNG.
 *
 * Rows use filter type 0 (none). That costs a little size but keeps the encoder
 * trivial and, more importantly, deterministic — the CLI compares output bytes.
 */
export async function encodePng(image: PngImage): Promise<Uint8Array> {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`png: invalid image size ${width}x${height}`);
  }
  if (data.length !== width * height * 4) {
    throw new Error(`png: RGBA buffer has ${data.length} bytes, expected ${width * height * 4}`);
  }

  const stride = width * 4;
  const filtered = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    // Filter byte 0 = "None".
    filtered[y * (stride + 1)] = 0;
    filtered.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const compressed = await deflateImageData(filtered);

  const header = new Uint8Array(13);
  writeUint32(header, 0, width);
  writeUint32(header, 4, height);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: truecolour with alpha
  header[10] = 0; // compression
  header[11] = 0; // filter
  header[12] = 0; // interlace

  const chunks: { type: string; data: Uint8Array }[] = [
    { type: 'IHDR', data: header },
    { type: 'IDAT', data: compressed },
    { type: 'IEND', data: new Uint8Array(0) },
  ];

  let size = PNG_SIGNATURE.length;
  for (const chunk of chunks) size += 12 + chunk.data.length;
  const output = new Uint8Array(size);
  output.set(PNG_SIGNATURE, 0);
  let offset: number = PNG_SIGNATURE.length;
  for (const chunk of chunks) {
    writeUint32(output, offset, chunk.data.length);
    offset += 4;
    for (let i = 0; i < 4; i++) output[offset + i] = chunk.type.charCodeAt(i);
    offset += 4;
    output.set(chunk.data, offset);
    offset += chunk.data.length;
    writeUint32(output, offset, crc32(output, offset - chunk.data.length - 4, offset));
    offset += 4;
  }
  return output;
}
