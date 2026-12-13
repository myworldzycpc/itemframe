import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  TextureProvider,
  anyAnimated,
  frameAt,
  frameBlendAt,
  parseAnimationMeta,
  type RenderableTexture,
  type TextureDiagnostic,
  type TextureSource,
} from '../src/texture.ts';
import { encodePng } from '../src/image/png.ts';

/** A 16×16 frame repeated vertically, one solid colour per frame. */
async function frameSheet(
  colours: readonly (readonly [number, number, number, number])[],
): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const size = 16;
  const data = new Uint8ClampedArray(size * size * colours.length * 4);
  colours.forEach((colour, frame) => {
    for (let pixel = 0; pixel < size * size; pixel++) {
      const index = (frame * size * size + pixel) * 4;
      data[index] = colour[0];
      data[index + 1] = colour[1];
      data[index + 2] = colour[2];
      data[index + 3] = colour[3];
    }
  });
  return { width: size, height: size * colours.length, data };
}

function memorySource(
  files: Readonly<Record<string, Uint8Array>>,
  metas: Readonly<Record<string, unknown>> = {},
): TextureSource {
  return {
    async texture(id) {
      return files[id] ?? null;
    },
    async textureMeta(id) {
      return metas[id] ?? null;
    },
  };
}

const RED: readonly [number, number, number, number] = [255, 0, 0, 255];
const GREEN: readonly [number, number, number, number] = [0, 255, 0, 255];
const BLUE: readonly [number, number, number, number] = [0, 0, 255, 255];
const YELLOW: readonly [number, number, number, number] = [255, 255, 0, 255];

function animatedTexture(
  frames: readonly { index: number; time: number }[],
  interpolate = false,
): Pick<RenderableTexture, 'frames' | 'animated' | 'interpolate'> {
  return { frames, animated: true, interpolate };
}

describe('frameAt', () => {
  it('walks uniform frame times in game ticks', () => {
    const texture = animatedTexture([
      { index: 0, time: 2 },
      { index: 1, time: 2 },
      { index: 2, time: 2 },
      { index: 3, time: 2 },
    ]);
    // Frame boundaries are in 50 ms ticks: 2 ticks per frame.
    assert.equal(frameAt(texture, 0), 0);
    assert.equal(frameAt(texture, 50), 0);
    assert.equal(frameAt(texture, 100), 1);
    assert.equal(frameAt(texture, 350), 3);
    // 400 ms = 8 ticks = one full loop.
    assert.equal(frameAt(texture, 400), 0);
  });

  it('walks per-frame time lists and their strip indices', () => {
    const texture = animatedTexture([
      { index: 0, time: 1 },
      { index: 2, time: 3 },
    ]);
    assert.equal(frameAt(texture, 0), 0);
    assert.equal(frameAt(texture, 50), 2);
    assert.equal(frameAt(texture, 150), 2);
    // 4 ticks is a full loop back to frame 0.
    assert.equal(frameAt(texture, 200), 0);
  });

  it('returns 0 for static textures', () => {
    const texture = { frames: [{ index: 0, time: 1 }], animated: false };
    assert.equal(frameAt(texture, 12345), 0);
  });
});

describe('frameBlendAt', () => {
  it('reports the interpolation weight inside a frame', () => {
    const texture = animatedTexture(
      [
        { index: 0, time: 2 },
        { index: 1, time: 2 },
      ],
      true,
    );
    assert.deepEqual(frameBlendAt(texture, 0), { from: 0, to: 1, weight: 0 });
    assert.deepEqual(frameBlendAt(texture, 50), { from: 0, to: 1, weight: 0.5 });
    assert.deepEqual(frameBlendAt(texture, 100), { from: 1, to: 0, weight: 0 });
    assert.deepEqual(frameBlendAt(texture, 150), { from: 1, to: 0, weight: 0.5 });
  });

  it('reports no blend when the texture does not interpolate', () => {
    const texture = animatedTexture([
      { index: 0, time: 2 },
      { index: 1, time: 2 },
    ]);
    assert.deepEqual(frameBlendAt(texture, 50), { from: 0, to: 0, weight: 0 });
  });
});

describe('parseAnimationMeta', () => {
  it('parses frametime, per-frame times and interpolate', () => {
    const meta = parseAnimationMeta(
      { animation: { frametime: 3, interpolate: true, frames: [0, 1, { index: 2, time: 5 }] } },
      16,
      48,
    );
    assert.ok(meta);
    assert.equal(meta.frameWidth, 16);
    assert.equal(meta.frameHeight, 16);
    assert.equal(meta.frameCount, 3);
    assert.equal(meta.interpolate, true);
    assert.deepEqual(meta.frames, [
      { index: 0, time: 3 },
      { index: 1, time: 3 },
      { index: 2, time: 5 },
    ]);
  });

  it('clamps absurd values instead of sampling outside the sheet', () => {
    const meta = parseAnimationMeta(
      { animation: { frametime: 0, frames: [99, -1, { index: 42, time: 0 }] } },
      16,
      32,
    );
    assert.ok(meta);
    assert.equal(meta.frametime, 1);
    // Two visible frames -> indices clamp into [0, 1] and times into >= 1.
    assert.deepEqual(meta.frames, [
      { index: 1, time: 1 },
      { index: 0, time: 1 },
      { index: 1, time: 1 },
    ]);
  });

  it('returns null without an animation block', () => {
    assert.equal(parseAnimationMeta(null, 16, 16), null);
    assert.equal(parseAnimationMeta({}, 16, 16), null);
    assert.equal(parseAnimationMeta({ animation: { width: 16, height: 16 } }, 16, 16), null);
  });
});

describe('TextureProvider', () => {
  it('decodes static textures and caches them', async () => {
    const png = await encodePng({ width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4).fill(180) });
    const provider = new TextureProvider(memorySource({ 'test:static': png }));
    const first = await provider.load('test:static');
    assert.ok(first);
    assert.equal(first.id, 'test:static');
    assert.equal(first.image.width, 16);
    assert.equal(first.animated, false);
    assert.equal(first.frameCount, 1);
    assert.equal(first.frames.length, 1);
    const second = await provider.load('test:static');
    // Promise/cache identity: one decode is shared by every icon.
    assert.equal(first, second);
    assert.equal(provider.peek('test:static'), first);
    provider.dispose();
  });


  it('uses the image height for a non-square static texture', async () => {
    // Entity sheet textures are 64x32 (skeleton, creeper…). A frame height taken
    // from the width would sample the wrong vertical region for every UV.
    const png = await encodePng({ width: 64, height: 32, data: new Uint8ClampedArray(64 * 32 * 4).fill(180) });
    const provider = new TextureProvider(memorySource({ 'test:sheet': png }));
    const texture = await provider.load('test:sheet');
    assert.ok(texture);
    assert.equal(texture.image.width, 64);
    assert.equal(texture.image.height, 32);
    assert.equal(texture.frameWidth, 64);
    assert.equal(texture.frameHeight, 32, 'frame height follows the image height');
    assert.equal(texture.frameCount, 1, 'a static sheet is one frame');
    provider.dispose();
  });

  it('decodes animated sheets and maps mcmeta frames', async () => {
    const sheet = await frameSheet([RED, GREEN, BLUE, YELLOW]);
    const png = await encodePng(sheet);
    const provider = new TextureProvider(
      memorySource({ 'test:anim': png }, { 'test:anim': { animation: { frametime: 2 } } }),
    );
    const texture = await provider.load('test:anim');
    assert.ok(texture);
    assert.equal(texture.animated, true);
    assert.equal(texture.frameCount, 4);
    assert.equal(texture.frames.length, 4);
    assert.deepEqual(texture.frames[0], { index: 0, time: 2 });
    assert.equal(frameAt(texture, 100), 1);
    assert.equal(frameAt(texture, 350), 3);
    assert.equal(frameAt(texture, 400), 0);

    // Each animation frame is a vertical strip of the decoded sheet.
    const firstFrame = texture.image.data?.subarray(0, 4);
    assert.deepEqual(firstFrame ? Array.from(firstFrame) : null, Array.from(RED));
    const secondFrameStart = texture.image.data?.subarray(16 * 16 * 4, 16 * 16 * 4 + 4);
    assert.deepEqual(secondFrameStart ? Array.from(secondFrameStart) : null, Array.from(GREEN));
    provider.dispose();
  });

  it('reports missing and undecodable textures as diagnostics', async () => {
    const diagnostics: TextureDiagnostic[] = [];
    const provider = new TextureProvider(memorySource({ 'test:broken': new Uint8Array([1, 2, 3, 4]) }), {
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    });
    assert.equal(await provider.load('test:missing'), null);
    assert.equal(await provider.load('test:broken'), null);
    assert.ok(diagnostics.some((diagnostic) => diagnostic.code === 'texture/not-found'));
    assert.ok(diagnostics.some((diagnostic) => diagnostic.code === 'texture/decode-error'));
    provider.dispose();
  });

  it('refuses work after dispose', async () => {
    const png = await encodePng({ width: 1, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255]) });
    const provider = new TextureProvider(memorySource({ 'test:one': png }));
    assert.ok(await provider.load('test:one'));
    provider.dispose();
    assert.equal(provider.isDisposed, true);
    assert.equal(provider.peek('test:one'), null);
    assert.equal(await provider.load('test:one'), null);
  });

  it('anyAnimated sees through null entries', () => {
    assert.equal(anyAnimated([null, undefined, { ...animatedTexture([]), id: 'x', image: { key: 'x', width: 1, height: 1 }, url: null, frameWidth: 1, frameHeight: 1, frameCount: 1 }]), true);
    assert.equal(anyAnimated([null, undefined]), false);
  });
});
