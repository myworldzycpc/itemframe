import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { BitmapFont } from '../src/font.ts';
import { SoftwareSurface } from '../src/surface/software.ts';
import { encodePng } from '../src/image/png.ts';
import type { SurfaceImage } from '../src/surface/types.ts';
import type { TextureSource } from '../src/texture.ts';

/** Glyph sheet 128×128: 16 columns × 16 rows of 8×8 cells. */
function glyphSheet(): SurfaceImage {
  const width = 128;
  const height = 128;
  const data = new Uint8ClampedArray(width * height * 4);
  const put = (x: number, y: number): void => {
    const index = (y * width + x) * 4;
    data[index] = 255;
    data[index + 1] = 255;
    data[index + 2] = 255;
    data[index + 3] = 255;
  };
  // ASCII '1' is index 17 -> column 1, row 2 (glyph origin x=8, y=16).
  put(8, 24);
  put(9, 24);
  // ASCII '2' is index 18 -> column 2, row 2.
  put(16, 24);
  // ASCII '3' is index 19 -> column 3, row 2.
  put(24, 24);
  return { key: 'test:font', width, height, data };
}

async function fontPng(): Promise<Uint8Array> {
  const sheet = glyphSheet();
  return encodePng({ width: sheet.width, height: sheet.height, data: sheet.data as Uint8ClampedArray });
}

function fontSource(png: Uint8Array | null): TextureSource {
  return {
    async texture() {
      return png;
    },
    async textureMeta() {
      return null;
    },
  };
}

describe('BitmapFont', () => {
  it('measures text with the 6 px advance', () => {
    const font = new BitmapFont(glyphSheet());
    assert.equal(font.measure('123'), 18);
    assert.equal(font.measure(''), 0);
    assert.equal(font.textWidth('12', 2), 24);
    assert.equal(font.cell, 8);
  });

  it('draws glyphs and their +1 px shadow into a software surface', () => {
    const font = new BitmapFont(glyphSheet());
    const surface = new SoftwareSurface(32, 32);
    font.drawText(surface, '1', 0, 0, 2);

    // Glyph pixel (local 0,0) lands at (0,0); the shadow is one logical pixel
    // down-right, i.e. (2,2) at scale 2.
    assert.deepEqual(surface.getPixel(0, 0), [255, 255, 255, 255]);
    assert.deepEqual(surface.getPixel(2, 2), [63, 63, 63, 255]);
    // Glyph pixel (1,0) -> (2,0); its shadow -> (4,2).
    assert.deepEqual(surface.getPixel(2, 0), [255, 255, 255, 255]);
    assert.deepEqual(surface.getPixel(4, 2), [63, 63, 63, 255]);
    // Outside the glyph cell nothing was painted.
    assert.deepEqual(surface.getPixel(14, 14), [0, 0, 0, 0]);
  });

  it('offsets by the caller position and skips control characters', () => {
    const font = new BitmapFont(glyphSheet());
    const surface = new SoftwareSurface(32, 32);
    font.drawText(surface, '\n1', 4, 2, 1);
    // '\n' advances the pen by 6 without drawing; '1' starts at x=10, y=2.
    assert.deepEqual(surface.getPixel(10, 2), [255, 255, 255, 255]);
    assert.deepEqual(surface.getPixel(11, 2), [255, 255, 255, 255]);
  });

  it('loads the ASCII sheet through a texture source', async () => {
    const font = await BitmapFont.load(fontSource(await fontPng()));
    assert.ok(font);
    assert.equal(font.measure('123'), 18);
    const surface = new SoftwareSurface(16, 16);
    font.drawText(surface, '1', 0, 0, 1);
    assert.deepEqual(surface.getPixel(0, 0), [255, 255, 255, 255]);
  });

  it('returns null when the font texture is missing', async () => {
    assert.equal(await BitmapFont.load(fontSource(null)), null);
  });

  it('rejects non-font targets', () => {
    const font = new BitmapFont(glyphSheet());
    assert.throws(
      () => font.drawText({} as never, '1', 0, 0),
      /canvas context or a PixelSurface/,
    );
  });
});
