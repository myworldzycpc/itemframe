import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createMemorySource, createPackReader, createResourcePack } from '@itemframe/assets';
import { ModelResolver } from '@itemframe/model';
import { SoftwareSurface, TextureProvider, encodePng, projectQuads, renderToSurface } from '@itemframe/render';
import { resolveDisplay } from '@itemframe/model';

import {
  createEntityModelOverlay,
  describeEntityModels,
  entityModelFiles,
  entityModelItems,
  materializeEntityModels,
} from '../src/index.ts';

/** Recursively collect every string value in a JSON tree. */
function stringsOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const entry of value) stringsOf(entry, out);
  else if (value && typeof value === 'object') for (const entry of Object.values(value)) stringsOf(entry, out);
  return out;
}

describe('generated data', () => {
  it('covers 44 items with valid geometry', () => {
    const models = materializeEntityModels();
    assert.equal(models.size, 44);

    for (const [item, model] of models) {
      const record = model as { elements?: unknown[]; parent?: string };
      const hasGeometry = Array.isArray(record.elements) && record.elements.length > 0;
      assert.ok(hasGeometry || typeof record.parent === 'string', `${item} has no geometry and no parent`);
      // Every model must be JSON round-trippable; the overlay ships text.
      assert.doesNotThrow(() => JSON.parse(JSON.stringify(model)), item);
    }
  });

  it('never ships a colour token in the output', () => {
    for (const model of materializeEntityModels().values()) {
      for (const value of stringsOf(model)) {
        assert.equal(value.includes('\u0000colour\u0000'), false, 'unexpanded colour token');
      }
    }
  });

  it('expands the banner family to sixteen colour variants', () => {
    const models = materializeEntityModels();
    const banners = [...models.keys()].filter((item) => item.endsWith('_banner'));
    assert.equal(banners.length, 16);
    const red = models.get('red_banner') as { elements: unknown[] };
    assert.ok(Array.isArray(red.elements));
    assert.ok(stringsOf(red).includes('entity/banner/red'));
    assert.ok(stringsOf(red).includes('entity/banner/light_gray') === false);
    const lightGray = models.get('light_gray_banner') as unknown;
    assert.ok(stringsOf(lightGray).includes('entity/banner/light_gray'));
  });

  it('expands the bed family with both per-colour and shared textures', () => {
    const models = materializeEntityModels();
    const beds = [...models.keys()].filter((item) => item.endsWith('_bed'));
    assert.equal(beds.length, 17, '16 coloured beds plus straw_bed');
    const blue = models.get('blue_bed') as unknown;
    const textures = stringsOf(blue);
    assert.ok(textures.includes('block/blue_bed_head_up'), 'per-colour texture');
    assert.ok(textures.includes('block/bed_down'), 'shared texture');
  });

  it('supplies the shulker template instead of sixteen shulker variants', () => {
    const items = entityModelItems();
    assert.ok(items.includes('template_shulker_box_3d'));
    assert.equal(items.includes('white_shulker_box'), false);
  });

  it('does not include the file that is byte-identical to vanilla', () => {
    assert.equal(entityModelItems().includes('spyglass_in_hand'), false);
  });

  it('writes one file per item under the model path', () => {
    const files = entityModelFiles();
    assert.equal(Object.keys(files).length, 44);
    assert.ok(files['assets/minecraft/models/item/chest.json']);
    for (const [path, text] of Object.entries(files)) {
      assert.match(path, /^assets\/minecraft\/models\/item\/[\w_]+\.json$/);
      assert.doesNotThrow(() => JSON.parse(text), path);
    }
  });

  it('honours include and exclude filters', () => {
    assert.deepEqual(entityModelItems({ include: ['chest'] }), ['chest']);
    assert.equal(entityModelItems({ exclude: ['chest'] }).includes('chest'), false);
    assert.equal(entityModelItems({ exclude: ['chest'] }).length, 43);
  });

  it('describes what it covers', () => {
    const summary = describeEntityModels();
    assert.equal(summary.total, 44);
    assert.deepEqual(summary.families, [
      { family: 'banner', count: 16 },
      { family: 'bed', count: 16 },
    ]);
    assert.ok(summary.singles.includes('shield'));
  });
});

describe('integration with the model resolver', () => {
  /** A 64×64 RGBA texture, encoded at test time. */
  async function texture(): Promise<Uint8Array> {
    const size = 64;
    const data = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 150;
      data[i + 1] = 110;
      data[i + 2] = 60;
      data[i + 3] = 255;
    }
    return encodePng({ width: size, height: size, data });
  }

  /** A pack that behaves like a vanilla client: placeholder models only. */
  async function vanillaLikePack(): Promise<Record<string, string | Uint8Array>> {
    return {
      'pack.json': JSON.stringify({ schema: 1, name: 'vanilla-like' }),
      'assets/minecraft/models/item/chest.json': JSON.stringify({ parent: 'minecraft:builtin/entity' }),
      'assets/minecraft/models/item/red_bed.json': JSON.stringify({ parent: 'minecraft:builtin/entity' }),
      'assets/minecraft/models/item/white_shulker_box.json': JSON.stringify({
        parent: 'minecraft:item/template_shulker_box_3d',
        textures: { all: 'minecraft:entity/shulker/shulker_white' },
      }),
      'assets/minecraft/textures/entity/chest/normal.png': await texture(),
      'assets/minecraft/textures/block/bed_down.png': await texture(),
      'assets/minecraft/textures/block/red_bed_head_up.png': await texture(),
      'assets/minecraft/textures/entity/shulker/shulker_white.png': await texture(),
    };
  }

  it('renders a chest that would otherwise be blank', async () => {
    const base = await createResourcePack(createMemorySource(await vanillaLikePack()));
    // Overlay first = lowest priority, exactly as documented.
    const overlay = await createResourcePack(createEntityModelOverlay());
    const reader = createPackReader({ packs: [overlay, base] });
    const resolver = new ModelResolver({ reader });

    const ir = await resolver.bakeItem({ id: 'minecraft:chest', count: 1 });
    assert.ok(ir, 'expected the overlay to supply chest geometry');
    assert.equal(ir!.quads.length, 18, 'three elements × six faces');

    const drawList = projectQuads(ir!, { display: resolveDisplay(ir!.display), context: 'gui' });
    assert.ok(drawList.entries.length > 0, 'the chest must be visible from the GUI camera');

    const surface = new SoftwareSurface(32, 32);
    const provider = new TextureProvider(reader);
    const textures = new Map();
    for (const entry of drawList.entries) {
      if (textures.has(entry.texture.id)) continue;
      const loaded = await provider.load(entry.texture.id);
      if (loaded) textures.set(entry.texture.id, loaded);
    }
    renderToSurface(surface, drawList, textures, 0);
    let painted = 0;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (surface.getPixel(x, y)[3] > 0) painted++;
    assert.ok(painted > 50, `expected a visible silhouette, got ${painted} px`);
  });

  it('lets a pack override the overlay with its own geometry', async () => {
    const files = await vanillaLikePack();
    files['assets/minecraft/models/item/chest.json'] = JSON.stringify({
      textures: { all: 'minecraft:entity/chest/normal' },
      elements: [
        {
          from: [2, 0, 2],
          to: [14, 14, 14],
          faces: {
            down: { texture: '#all' },
            up: { texture: '#all' },
            north: { texture: '#all' },
            south: { texture: '#all' },
            west: { texture: '#all' },
            east: { texture: '#all' },
          },
        },
      ],
    });
    const base = await createResourcePack(createMemorySource(files));
    const overlay = await createResourcePack(createEntityModelOverlay());
    const reader = createPackReader({ packs: [overlay, base] });
    const resolver = new ModelResolver({ reader });

    const ir = await resolver.bakeItem({ id: 'minecraft:chest', count: 1 });
    assert.ok(ir);
    // One element (the pack's), not the overlay's three.
    assert.equal(ir!.quads.length, 6);
    assert.deepEqual(ir!.bounds, { min: [2, 0, 2], max: [14, 14, 14] });
  });

  it('completes a shulker box through the supplied template', async () => {
    const base = await createResourcePack(createMemorySource(await vanillaLikePack()));
    const overlay = await createResourcePack(createEntityModelOverlay());
    const reader = createPackReader({ packs: [overlay, base] });
    const resolver = new ModelResolver({ reader });

    const ir = await resolver.bakeItem({ id: 'minecraft:white_shulker_box', count: 1 });
    assert.ok(ir, 'the template should make the pack model drawable');
    assert.equal(ir!.quads.length, 12, 'two elements × six faces');
  });

  it('exposes the overlay as a normal pack source', async () => {
    const overlay = createEntityModelOverlay({ include: ['chest'] });
    assert.equal(overlay.name, 'entity-models');
    assert.equal(await overlay.has('assets/minecraft/models/item/chest.json'), true);
    assert.equal(await overlay.has('assets/minecraft/models/item/red_bed.json'), false);
  });
});
