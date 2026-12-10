/**
 * End-to-end smoke tests.
 *
 * These are the tests that prove the packages fit together: build a tiny pack in
 * memory from a generated PNG (no Minecraft assets), resolve an item through the
 * real model pipeline, project it, and rasterise it with the software surface.
 *
 * If this suite passes, then "pack → reader → model → IR → projection → pixels"
 * works, which is the spine the rest of the library hangs on.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createMemorySource, createPackReader, createResourcePack } from '@itemframe/assets';
import { ModelResolver, resolveDisplay } from '@itemframe/model';
import {
  SoftwareSurface,
  TextureProvider,
  encodePng,
  frameAt,
  projectQuads,
  renderToSurface,
  type DecodedTexture,
  type PngImage,
  type TextureMap,
} from '@itemframe/render';

/** Build a solid-colour RGBA image with an optional transparent border. */
function solidImage(width: number, height: number, rgba: [number, number, number, number], border = 0): PngImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      const inside = x >= border && y >= border && x < width - border && y < height - border;
      data[index] = rgba[0];
      data[index + 1] = rgba[1];
      data[index + 2] = rgba[2];
      data[index + 3] = inside ? rgba[3] : 0;
    }
  }
  return { width, height, data };
}

/** Assemble a pack whose only content is one flat sprite item. */
async function makeFlatPack(): Promise<{ reader: ReturnType<typeof createPackReader>; png: Uint8Array }> {
  const image = solidImage(16, 16, [220, 40, 40, 255], 1);
  const png = await encodePng(image);

  const source = createMemorySource({
    'assets/minecraft/items/test_item.json': JSON.stringify({
      model: { type: 'minecraft:model', model: 'minecraft:item/test_item' },
    }),
    'assets/minecraft/models/item/test_item.json': JSON.stringify({
      parent: 'minecraft:builtin/generated',
      textures: { layer0: 'minecraft:item/test_item' },
    }),
    'assets/minecraft/textures/item/test_item.png': png,
    'assets/minecraft/lang/en_us.json': JSON.stringify({ 'item.minecraft.test_item': 'Test Item' }),
    'pack.json': JSON.stringify({ schema: 1, name: 'smoke' }),
  });

  const reader = createPackReader({ packs: [await createResourcePack(source)] });
  return { reader, png };
}

/** Assemble a pack with a single cube model (6 faces, one texture each). */
async function makeCubePack(): Promise<ReturnType<typeof createPackReader>> {
  const image = solidImage(16, 16, [200, 200, 200, 255]);
  const png = await encodePng(image);
  const face = { uv: [0, 0, 16, 16], texture: '#all' };

  const source = createMemorySource({
    'assets/minecraft/models/item/test_cube.json': JSON.stringify({
      textures: { all: 'minecraft:block/test' },
      elements: [
        {
          from: [0, 0, 0],
          to: [16, 16, 16],
          faces: {
            down: { ...face, cullface: 'down' },
            up: { ...face, cullface: 'up' },
            north: face,
            south: face,
            west: face,
            east: face,
          },
        },
      ],
    }),
    'assets/minecraft/textures/block/test.png': png,
  });

  return createPackReader({ packs: [await createResourcePack(source)] });
}

/** Load every texture the draw list references into a lookup map. */
async function loadTextures(
  provider: TextureProvider,
  drawList: ReturnType<typeof projectQuads>,
): Promise<TextureMap> {
  const map = new Map<string, DecodedTexture>();
  for (const entry of drawList.entries) {
    if (map.has(entry.texture.id)) continue;
    const texture = await provider.load(entry.texture.id);
    if (texture) map.set(entry.texture.id, texture as DecodedTexture);
  }
  return map;
}

describe('end-to-end: flat sprite', () => {
  it('resolves, projects and rasterises an item icon', async () => {
    const { reader } = await makeFlatPack();
    const provider = new TextureProvider(reader);
    const resolver = new ModelResolver({ reader });

    const ir = await resolver.bakeItem({ id: 'minecraft:test_item', count: 1 });
    assert.ok(ir, 'expected a model IR');
    assert.equal(ir.kind, 'flat');
    assert.equal(ir.layers.length, 1);
    assert.equal(ir.layers[0].id, 'minecraft:item/test_item');

    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'gui',
    });
    assert.ok(drawList.entries.length >= 1);

    const surface = new SoftwareSurface(16, 16);
    const textures = await loadTextures(provider, drawList);
    renderToSurface(surface, drawList, textures, 0);

    const [r, g, b, a] = surface.getPixel(8, 8);
    assert.ok(a > 0, 'expected an opaque pixel at the centre');
    assert.ok(r > 180 && g < 80 && b < 80, `expected red-ish, got ${r},${g},${b},${a}`);

    // The 1px transparent border of the source texture must stay transparent.
    assert.equal(surface.getPixel(0, 0)[3], 0);
  });
});

describe('end-to-end: cube model', () => {
  it('bakes six faces and culls the back', async () => {
    const reader = await makeCubePack();
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'minecraft:test_cube', count: 1 });

    assert.ok(ir);
    assert.equal(ir.kind, 'model');
    assert.equal(ir.quads.length, 6, 'a full cube author six faces');
    assert.deepEqual(ir.bounds, { min: [0, 0, 0], max: [16, 16, 16] });

    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'gui',
    });
    // The GUI camera looks at the model from one corner, so three faces are
    // visible and three are culled.
    assert.equal(drawList.entries.length, 3, 'expected exactly three visible faces');
    const shades = new Set(drawList.entries.map((entry) => Math.round(entry.shade * 100)));
    assert.equal(shades.size, 3, 'the three visible faces have three different shades');
  });

  it('renders visibly different pixels for shaded faces', async () => {
    const reader = await makeCubePack();
    const provider = new TextureProvider(reader);
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'minecraft:test_cube', count: 1 });
    assert.ok(ir);

    const drawList = projectQuads(ir, { display: resolveDisplay(ir.display), context: 'gui' });
    assert.equal(new Set(drawList.entries.map((entry) => entry.shade)).size, 3);

    const surface = new SoftwareSurface(32, 32);
    const textures = await loadTextures(provider, drawList);
    renderToSurface(surface, drawList, textures, 0);

    let painted = 0;
    const levels = new Set<number>();
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const [r, , , a] = surface.getPixel(x, y);
        if (a > 0) {
          painted += 1;
          levels.add(r);
        }
      }
    }
    assert.ok(painted > 100, `expected a sizeable silhouette, got ${painted} pixels`);
    assert.ok(levels.size >= 3, `expected three shading levels, got ${levels.size}`);
  });
});

describe('end-to-end: determinism and animation', () => {
  it('produces identical draw lists across runs', async () => {
    const reader = await makeCubePack();
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'minecraft:test_cube', count: 1 });
    assert.ok(ir);
    const display = resolveDisplay(ir.display);

    const first = projectQuads(ir, { display, context: 'gui' });
    const second = projectQuads(ir, { display, context: 'gui' });
    assert.deepEqual(first, second);
  });

  it('advances animation frames over time', async () => {
    const image = solidImage(16, 32, [10, 10, 200, 255]);

    const source = createMemorySource({
      'assets/minecraft/textures/item/anim.png': await encodePng(image),
      'assets/minecraft/textures/item/anim.png.mcmeta': JSON.stringify({
        animation: { frametime: 2, frames: [0, 1] },
      }),
    });
    const reader = createPackReader({ packs: [await createResourcePack(source)] });
    const provider = new TextureProvider(reader);

    const texture = await provider.load('minecraft:item/anim');
    assert.ok(texture);
    assert.equal(texture.animated, true);
    assert.equal(texture.frames.length, 2);

    // 2 ticks per frame at 50 ms per tick: frame flips at 100 ms.
    assert.equal(frameAt(texture, 0), texture.frames[0].index);
    assert.equal(frameAt(texture, 99), texture.frames[0].index);
    assert.equal(frameAt(texture, 100), texture.frames[1].index);
    assert.equal(frameAt(texture, 200), texture.frames[0].index);
  });
});
