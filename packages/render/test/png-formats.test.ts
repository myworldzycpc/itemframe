import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { decodePng } from '../src/image/png.ts';

/**
 * Format coverage for the decoder.
 *
 * The encoder only ever writes 8-bit RGBA, so the round-trip suite cannot reach
 * the other PNG colour types. Resource packs do use them (indexed textures with
 * `tRNS` are common for old packs), so this suite builds each variant by hand and
 * checks the decoded RGBA.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput));
  return out;
}

async function zlib(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice().buffer])
    .stream()
    .pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Assemble a PNG from already-filtered (filter byte 0) scanlines. */
async function buildPng(options: {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  scanlines: Uint8Array;
  palette?: Uint8Array;
  trns?: Uint8Array;
}): Promise<Uint8Array> {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, options.width);
  view.setUint32(4, options.height);
  ihdr[8] = options.bitDepth;
  ihdr[9] = options.colorType;
  // Bytes 10–12 are the compression, filter and interlace methods: one byte
  // each, all zero. (They are not a single 32-bit field.)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const parts: Uint8Array[] = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
  ];
  if (options.palette) parts.push(chunk('PLTE', options.palette));
  if (options.trns) parts.push(chunk('tRNS', options.trns));
  parts.push(chunk('IDAT', await zlib(options.scanlines)));
  parts.push(chunk('IEND', new Uint8Array(0)));

  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

const pixel = (image: { width: number; data: Uint8ClampedArray }, x: number, y: number) =>
  [...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];

describe('png colour types', () => {
  it('decodes 8-bit greyscale', async () => {
    // 2×1, filter byte per row then two grey samples.
    const png = await buildPng({
      width: 2,
      height: 1,
      bitDepth: 8,
      colorType: 0,
      scanlines: new Uint8Array([0, 0x00, 0xff]),
    });
    const image = await decodePng(png);
    assert.deepEqual(pixel(image, 0, 0), [0, 0, 0, 255]);
    assert.deepEqual(pixel(image, 1, 0), [255, 255, 255, 255]);
  });

  it('decodes 8-bit RGB', async () => {
    const png = await buildPng({
      width: 1,
      height: 1,
      bitDepth: 8,
      colorType: 2,
      scanlines: new Uint8Array([0, 10, 20, 30]),
    });
    assert.deepEqual(pixel(await decodePng(png), 0, 0), [10, 20, 30, 255]);
  });

  it('decodes indexed colour with a palette and tRNS alpha', async () => {
    const png = await buildPng({
      width: 2,
      height: 1,
      bitDepth: 8,
      colorType: 3,
      palette: new Uint8Array([255, 0, 0, 0, 255, 0]),
      trns: new Uint8Array([255, 64]),
      scanlines: new Uint8Array([0, 0, 1]),
    });
    const image = await decodePng(png);
    assert.deepEqual(pixel(image, 0, 0), [255, 0, 0, 255]);
    assert.deepEqual(pixel(image, 1, 0), [0, 255, 0, 64]);
  });

  it('decodes greyscale with an alpha channel', async () => {
    const png = await buildPng({
      width: 2,
      height: 1,
      bitDepth: 8,
      colorType: 4,
      scanlines: new Uint8Array([0, 100, 255, 50, 200]),
    });
    const image = await decodePng(png);
    assert.deepEqual(pixel(image, 0, 0), [100, 100, 100, 255]);
    assert.deepEqual(pixel(image, 1, 0), [50, 50, 50, 200]);
  });

  it('decodes 1-bit greyscale', async () => {
    // One row of 8 pixels, packed MSB-first into a single byte: 10101010.
    const png = await buildPng({
      width: 8,
      height: 1,
      bitDepth: 1,
      colorType: 0,
      scanlines: new Uint8Array([0, 0b10101010]),
    });
    const image = await decodePng(png);
    assert.equal(image.width, 8);
    assert.deepEqual(pixel(image, 0, 0), [255, 255, 255, 255]);
    assert.deepEqual(pixel(image, 1, 0), [0, 0, 0, 255]);
  });

  it('decodes 4-bit indexed colour', async () => {
    // Two samples per byte; the palette has two entries.
    const png = await buildPng({
      width: 2,
      height: 1,
      bitDepth: 4,
      colorType: 3,
      palette: new Uint8Array([1, 2, 3, 4, 5, 6]),
      scanlines: new Uint8Array([0, 0x01]),
    });
    const image = await decodePng(png);
    assert.deepEqual(pixel(image, 0, 0), [1, 2, 3, 255]);
    assert.deepEqual(pixel(image, 1, 0), [4, 5, 6, 255]);
  });

  it('decodes 4-bit indexed colour with tRNS, like vanilla GUI textures', async () => {
    // Minecraft's GUI sheets are 4-bit palette PNGs with a transparent index;
    // this is the case that used to make every real GUI background fail.
    const png = await buildPng({
      width: 2,
      height: 1,
      bitDepth: 4,
      colorType: 3,
      palette: new Uint8Array([10, 20, 30, 40, 50, 60]),
      trns: new Uint8Array([0, 255]),
      scanlines: new Uint8Array([0, 0x01]),
    });
    const image = await decodePng(png);
    assert.deepEqual(pixel(image, 0, 0), [10, 20, 30, 0]);
    assert.deepEqual(pixel(image, 1, 0), [40, 50, 60, 255]);
  });

  it('rejects 16-bit images with a clear message', async () => {
    const png = await buildPng({
      width: 1,
      height: 1,
      bitDepth: 16,
      colorType: 0,
      scanlines: new Uint8Array([0, 0, 0]),
    });
    await assert.rejects(() => decodePng(png), /bit depth 16/);
  });

  it('rejects an unknown colour type', async () => {
    const png = await buildPng({
      width: 1,
      height: 1,
      bitDepth: 8,
      colorType: 5,
      scanlines: new Uint8Array([0, 1, 2, 3]),
    });
    await assert.rejects(() => decodePng(png), /colour type 5/);
  });

  it('reconstructs Sub, Up and Paeth filtered scanlines', async () => {
    // Two 1×1 RGBA images stacked: Sub on the first row, then Up, then Paeth.
    // RGBA bpp is 4, so a pixel is four bytes.
    const rows = [
      // Filter 1 (Sub): first pixel raw, second pixel = raw + left.
      Uint8Array.from([1, 10, 0, 0, 0, 5, 0, 0, 0]),
      // Filter 2 (Up): delta added to the row above.
      Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 0, 0]),
      // Filter 4 (Paeth): zero delta reproduces the row above.
      Uint8Array.from([4, 0, 0, 0, 0, 0, 0, 0, 0]),
    ];
    const scanlines = new Uint8Array(rows.reduce((sum, row) => sum + row.length, 0));
    let offset = 0;
    for (const row of rows) {
      scanlines.set(row, offset);
      offset += row.length;
    }
    const png = await buildPng({ width: 2, height: 3, bitDepth: 8, colorType: 6, scanlines });
    const image = await decodePng(png);

    // Row 0: [10,0,0,0] then [10+5,0,0,0].
    assert.deepEqual(pixel(image, 0, 0), [10, 0, 0, 0], 'sub row pixel 0');
    assert.deepEqual(pixel(image, 1, 0), [15, 0, 0, 0], 'sub row pixel 1');
    // Rows 1 and 2 add nothing and therefore repeat row 0.
    for (const y of [1, 2]) {
      assert.deepEqual(pixel(image, 0, y), [10, 0, 0, 0], `row ${y} pixel 0`);
      assert.deepEqual(pixel(image, 1, y), [15, 0, 0, 0], `row ${y} pixel 1`);
    }
  });

  it('reconstructs Average filtered scanlines', async () => {
    // Filter 3 (Average): out = raw + floor((left + up) / 2).
    const rows = [
      Uint8Array.from([3, 20, 0, 0, 0]),
      // Row 1: raw 0, no left neighbour, up = 20 → 0 + floor(20 / 2) = 10.
      Uint8Array.from([3, 0, 0, 0, 0]),
    ];
    const scanlines = new Uint8Array(10);
    scanlines.set(rows[0], 0);
    scanlines.set(rows[1], 5);
    const png = await buildPng({ width: 1, height: 2, bitDepth: 8, colorType: 6, scanlines });
    const image = await decodePng(png);
    assert.deepEqual(pixel(image, 0, 0), [20, 0, 0, 0]);
    assert.deepEqual(pixel(image, 0, 1), [10, 0, 0, 0]);
  });
});
