import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  SoftwareSurface,
  insideConvexPolygon,
  surfaceFromRgba,
} from '../src/surface/software.ts';
import { imageFrom, solidImage } from './helpers.ts';

describe('SoftwareSurface', () => {
  it('draws a 4x4 texture into an 8x8 surface at scale 2 with exact pixels', () => {
    const texture = imageFrom('test:4x4', 4, 4, (x, y) => [x * 10, y * 10, 7, 255]);
    const surface = new SoftwareSurface(8, 8);
    surface.drawImage({
      image: texture,
      sourceRect: { x: 0, y: 0, width: 4, height: 4 },
      // Scale 2: each texel becomes a 2x2 block.
      matrix: [2, 0, 0, 2, 0, 0],
    });

    // Every destination pixel samples its texel (2x2 nearest neighbour).
    assert.deepEqual(surface.getPixel(0, 0), [0, 0, 7, 255]);
    assert.deepEqual(surface.getPixel(1, 1), [0, 0, 7, 255]);
    assert.deepEqual(surface.getPixel(2, 0), [10, 0, 7, 255]);
    assert.deepEqual(surface.getPixel(6, 4), [30, 20, 7, 255]);
    assert.deepEqual(surface.getPixel(7, 7), [30, 30, 7, 255]);
  });

  it('respects the source rectangle', () => {
    // Texel (2,1) is only reachable through a cropped source rect.
    const texture = imageFrom('test:crop', 4, 4, (x, y) => [x, y, 0, 255]);
    const surface = new SoftwareSurface(2, 2);
    surface.drawImage({
      image: texture,
      sourceRect: { x: 2, y: 1, width: 1, height: 1 },
      matrix: [2, 0, 0, 2, 0, 0],
    });
    assert.deepEqual(surface.getPixel(0, 0), [2, 1, 0, 255]);
    assert.deepEqual(surface.getPixel(1, 1), [2, 1, 0, 255]);
  });

  it('clips to a convex polygon', () => {
    const texture = solidImage('test:red', [255, 0, 0, 255], 2, 2);
    const surface = new SoftwareSurface(8, 8);
    surface.drawImage({
      image: texture,
      sourceRect: { x: 0, y: 0, width: 2, height: 2 },
      matrix: [4, 0, 0, 4, 0, 0],
      // Left half of the surface.
      clip: [[0, 0], [0, 8], [4, 8], [4, 0]],
    });
    assert.deepEqual(surface.getPixel(0, 0), [255, 0, 0, 255]);
    assert.deepEqual(surface.getPixel(3, 7), [255, 0, 0, 255]);
    assert.deepEqual(surface.getPixel(4, 0), [0, 0, 0, 0]);
    assert.deepEqual(surface.getPixel(7, 7), [0, 0, 0, 0]);
  });

  it('multiplies the tint channels', () => {
    const texture = solidImage('test:tint', [200, 100, 50, 255], 1, 1);
    const surface = new SoftwareSurface(1, 1);
    surface.drawImage({
      image: texture,
      sourceRect: { x: 0, y: 0, width: 1, height: 1 },
      matrix: [1, 0, 0, 1, 0, 0],
      tint: 0xff8000,
    });
    // green: 100 * 128/255 = 50.19 -> 50; blue: * 0 = 0.
    assert.deepEqual(surface.getPixel(0, 0), [200, 50, 0, 255]);
  });

  it('multiplies the shade factor', () => {
    const texture = solidImage('test:shade', [200, 100, 50, 255], 1, 1);
    const surface = new SoftwareSurface(1, 1);
    surface.drawImage({
      image: texture,
      sourceRect: { x: 0, y: 0, width: 1, height: 1 },
      matrix: [1, 0, 0, 1, 0, 0],
      shade: 0.5,
    });
    assert.deepEqual(surface.getPixel(0, 0), [100, 50, 25, 255]);
  });

  it('composites alpha correctly (50% red over opaque blue)', () => {
    const surface = new SoftwareSurface(4, 4);
    surface.drawImage({
      image: solidImage('test:blue', [0, 0, 255, 255], 1, 1),
      sourceRect: { x: 0, y: 0, width: 1, height: 1 },
      matrix: [4, 0, 0, 4, 0, 0],
    });
    // 128/255 alpha means the red covers half the channel range.
    surface.drawImage({
      image: solidImage('test:red', [255, 0, 0, 128], 1, 1),
      sourceRect: { x: 0, y: 0, width: 1, height: 1 },
      matrix: [4, 0, 0, 4, 0, 0],
    });
    assert.deepEqual(surface.getPixel(1, 1), [128, 0, 127, 255]);
  });

  it('supports the copy blend mode', () => {
    const surface = new SoftwareSurface(2, 2);
    surface.drawImage({
      image: solidImage('test:white', [255, 255, 255, 255], 1, 1),
      sourceRect: { x: 0, y: 0, width: 1, height: 1 },
      matrix: [2, 0, 0, 2, 0, 0],
    });
    surface.drawImage({
      image: solidImage('test:black', [0, 0, 0, 255], 1, 1),
      sourceRect: { x: 0, y: 0, width: 1, height: 1 },
      matrix: [1, 0, 0, 1, 0, 0],
      blend: 'copy',
    });
    assert.deepEqual(surface.getPixel(0, 0), [0, 0, 0, 255]);
    assert.deepEqual(surface.getPixel(1, 1), [255, 255, 255, 255]);
  });

  it('honours opacity for interpolated frames', () => {
    const surface = new SoftwareSurface(1, 1);
    surface.drawImage({
      image: solidImage('test:opaque', [255, 0, 0, 255], 1, 1),
      sourceRect: { x: 0, y: 0, width: 1, height: 1 },
      matrix: [1, 0, 0, 1, 0, 0],
    });
    surface.drawImage({
      image: solidImage('test:half', [0, 0, 255, 255], 1, 1),
      sourceRect: { x: 0, y: 0, width: 1, height: 1 },
      matrix: [1, 0, 0, 1, 0, 0],
      opacity: 0.5,
    });
    // Source-over with 50% alpha: (255 * 0.5, 0, 255 * 0.5).
    assert.deepEqual(surface.getPixel(0, 0), [128, 0, 128, 255]);
  });

  it('clears and returns an independent RGBA copy', () => {
    const surface = new SoftwareSurface(2, 1);
    surface.drawImage({
      image: solidImage('test:paint', [1, 2, 3, 255], 1, 1),
      sourceRect: { x: 0, y: 0, width: 1, height: 1 },
      matrix: [1, 0, 0, 1, 0, 0],
    });
    const copy = surface.toRgba();
    copy[0] = 99;
    assert.equal(surface.getPixel(0, 0)[0], 1);
    surface.clear();
    assert.deepEqual(surface.getPixel(0, 0), [0, 0, 0, 0]);
  });

  it('builds a surface from raw RGBA', () => {
    const surface = surfaceFromRgba(1, 1, new Uint8ClampedArray([4, 5, 6, 7]));
    assert.deepEqual(surface.getPixel(0, 0), [4, 5, 6, 7]);
  });

  it('point-in-convex-polygon accepts either winding', () => {
    const clockwise = [[0, 0], [0, 4], [4, 4], [4, 0]] as const;
    const counterClockwise = [[0, 0], [4, 0], [4, 4], [0, 4]] as const;
    assert.equal(insideConvexPolygon(clockwise, 2, 2), true);
    assert.equal(insideConvexPolygon(counterClockwise, 2, 2), true);
    assert.equal(insideConvexPolygon(clockwise, 5, 2), false);
  });
});
