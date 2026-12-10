import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { decodePng, encodePng } from '../src/image/png.ts';

/**
 * A 4×3 RGBA PNG produced by a *different* encoder (System.Drawing), embedded as
 * base64.
 *
 * This fixture is the point of the suite. The codec used to write raw deflate
 * into `IDAT`, which round-trips against itself but fails on every real PNG —
 * including the ones a browser's canvas encoder emits. A self-produced fixture
 * cannot catch that class of bug, so this one comes from outside.
 */
const REAL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAYAAAC09K7GAAAAAXNSR0IArs4c6QAAAARnQU1BAACx' +
  'jwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAAcSURBVBhXY/jPwPAfDBn+/2cAgf///zeAGbgA' +
  'AHXaCXjDR1UdAAAAAElFTkSuQmCC';

/** Decode base64 without Node-specific APIs at module scope. */
function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const pixel = (image: { width: number; data: Uint8ClampedArray }, x: number, y: number) =>
  [...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];

describe('png codec', () => {
  it('decodes a PNG written by another encoder', async () => {
    const image = await decodePng(fromBase64(REAL_PNG_BASE64));
    assert.equal(image.width, 4);
    assert.equal(image.height, 3);
    assert.deepEqual(pixel(image, 0, 0), [255, 0, 0, 255]);
    assert.deepEqual(pixel(image, 1, 0), [0, 255, 0, 255]);
    assert.deepEqual(pixel(image, 2, 0), [0, 0, 255, 255]);
    // The fourth pixel of row 1 is half-transparent white.
    assert.deepEqual(pixel(image, 0, 1), [255, 255, 255, 128]);
  });

  it('writes a spec-compliant zlib stream in IDAT', async () => {
    const image = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(200) };
    const bytes = await encodePng(image);
    // PNG signature.
    assert.deepEqual([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    // Walk the chunks until IDAT and check the zlib header (0x78 0x9C/0x01/0xDA).
    let offset = 8;
    let idat: Uint8Array | null = null;
    while (offset < bytes.length) {
      const length = (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
      const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
      if (type === 'IDAT') {
        idat = bytes.slice(offset + 8, offset + 8 + length);
        break;
      }
      offset += 12 + length;
    }
    assert.ok(idat, 'expected an IDAT chunk');
    assert.equal(idat![0], 0x78, 'zlib CMF byte');
  });

  it('round-trips its own output', async () => {
    const data = new Uint8ClampedArray(3 * 2 * 4);
    for (let i = 0; i < data.length; i++) data[i] = (i * 37) % 256;
    const encoded = await encodePng({ width: 3, height: 2, data });
    const decoded = await decodePng(encoded);
    assert.equal(decoded.width, 3);
    assert.equal(decoded.height, 2);
    assert.deepEqual([...decoded.data], [...data]);
  });

  it('rejects a buffer that is not a PNG', async () => {
    await assert.rejects(
      () => decodePng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])),
      /png/i,
    );
  });

  it('reports a readable error for corrupt image data', async () => {
    const good = await encodePng({ width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4).fill(7) });
    // Walk to the IDAT chunk and damage its payload, leaving the framing intact,
    // so the failure really comes from the inflater.
    let offset = 8;
    const corrupt = good.slice();
    while (offset < corrupt.length) {
      const length =
        (corrupt[offset]! << 24) | (corrupt[offset + 1]! << 16) | (corrupt[offset + 2]! << 8) | corrupt[offset + 3]!;
      const type = String.fromCharCode(
        corrupt[offset + 4]!,
        corrupt[offset + 5]!,
        corrupt[offset + 6]!,
        corrupt[offset + 7]!,
      );
      if (type === 'IDAT') {
        for (let i = 0; i < Math.min(16, length); i++) corrupt[offset + 8 + i] ^= 0xff;
        break;
      }
      offset += 12 + length;
    }
    await assert.rejects(() => decodePng(corrupt), /png|inflate/i);
  });
});
