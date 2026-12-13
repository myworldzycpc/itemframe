/**
 * Entity-model overlay tests.
 *
 * The overlay ships **base models**, one per `minecraft:special` renderer kind.
 * The item definition supplies the parameters, so these tests pin:
 *
 * 1. the base set and its geometry;
 * 2. that texture tokens are present where a definition must fill them, and fixed
 *    texture ids where the kind determines the texture (heads);
 * 3. that a special item definition resolves into the overlay geometry.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createMemorySource, createPackReader, createResourcePack } from '@itemframe/assets';
import { ModelResolver, resolveDisplay } from '@itemframe/model';
import { SoftwareSurface, TextureProvider, encodePng, projectQuads, renderToSurface } from '@itemframe/render';

import {
  BASE_TEXTURE_TOKEN,
  createEntityModelOverlay,
  describeEntityModels,
  entityModelFiles,
  entityModelItems,
  materializeEntityModels,
  SPECIAL_BASE_MODELS,
} from '../src/index.ts';

/** Recursively collect every string value in a JSON tree. */
function stringsOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const entry of value) stringsOf(entry, out);
  else if (value && typeof value === 'object') for (const entry of Object.values(value)) stringsOf(entry, out);
  return out;
}

const BASE_IDS = entityModelItems();

describe('base models', () => {
  it('ships one geometry per special renderer kind', () => {
    assert.deepEqual(BASE_IDS, [
      'special/banner',
      'special/chest',
      'special/conduit',
      'special/copper_golem_statue',
      'special/decorated_pot',
      'special/head/creeper',
      'special/head/dragon',
      'special/head/piglin',
      'special/head/player',
      'special/head/skeleton',
      'special/head/wither_skeleton',
      'special/head/zombie',
      'special/shield',
      'special/shulker_box',
    ]);
    for (const [id, model] of Object.entries(SPECIAL_BASE_MODELS)) {
      const record = model as { elements?: unknown[] };
      assert.ok(
        Array.isArray(record.elements) && record.elements.length > 0,
        `${id} has no geometry`,
      );
      assert.doesNotThrow(() => JSON.parse(JSON.stringify(model)), id);
    }
  });

  it('leaves a texture token where the definition supplies the texture', () => {
    for (const id of [
      'special/banner',
      'special/chest',
      'special/copper_golem_statue',
      'special/shulker_box',
    ]) {
      const model = SPECIAL_BASE_MODELS[id] as unknown;
      const token = id === 'special/banner' ? '\u0000colour\u0000' : BASE_TEXTURE_TOKEN;
      assert.ok(
        stringsOf(model).some((value) => value.includes(token)),
        `${id} is missing its placeholder`,
      );
    }
  });

  it('bakes fixed textures into the seven head models', () => {
    const textures: Record<string, string> = {
      'special/head/skeleton': 'entity/skeleton/skeleton',
      'special/head/wither_skeleton': 'entity/skeleton/wither_skeleton',
      'special/head/zombie': 'entity/zombie/zombie',
      'special/head/creeper': 'entity/creeper/creeper',
      'special/head/dragon': 'entity/enderdragon/dragon',
      'special/head/piglin': 'entity/piglin/piglin',
      'special/head/player': 'entity/player/wide/steve',
    };
    for (const [id, texture] of Object.entries(textures)) {
      assert.ok(stringsOf(SPECIAL_BASE_MODELS[id]).includes(texture), `${id} is missing ${texture}`);
    }
  });

  it('describes what it covers', () => {
    const summary = describeEntityModels();
    assert.equal(summary.total, 14);
    assert.ok(summary.bases.every((base) => base.hasGeometry));
    assert.deepEqual(
      summary.bases.map((base) => base.id),
      BASE_IDS,
    );
  });
});

describe('pack files', () => {
  it('writes one file per base model under the itemframe namespace', () => {
    const files = entityModelFiles();
    assert.equal(Object.keys(files).length, 14);
    assert.ok(files['assets/itemframe/models/special/chest.json']);
    for (const [path, text] of Object.entries(files)) {
      assert.match(path, /^assets\/itemframe\/models\/special\/[\w/]+\.json$/);
      assert.doesNotThrow(() => JSON.parse(text), path);
    }
  });

  it('honours include and exclude filters on the short base id', () => {
    assert.deepEqual(entityModelItems({ include: ['chest'] }), ['special/chest']);
    assert.equal(entityModelItems({ exclude: ['chest'] }).length, 13);
    assert.equal(entityModelItems({ exclude: ['head/skeleton'] }).length, 13);
  });

  it('exposes the overlay as a normal pack source', async () => {
    const overlay = createEntityModelOverlay({ include: ['chest'] });
    assert.equal(overlay.name, 'entity-models');
    assert.equal(await overlay.has('assets/itemframe/models/special/chest.json'), true);
    assert.equal(await overlay.has('assets/itemframe/models/special/shield.json'), false);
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

  /** A pack that behaves like a 26.4 client: special definitions, no geometry. */
  async function vanillaLikePack(): Promise<Record<string, string | Uint8Array>> {
    const special = (model: unknown) => JSON.stringify({ model });
    return {
      'pack.json': JSON.stringify({ schema: 1, name: 'vanilla-like' }),
      'assets/minecraft/items/chest.json': special({
        type: 'minecraft:special',
        base: 'minecraft:item/template_chest',
        model: { type: 'minecraft:chest' },
      }),
      'assets/minecraft/items/waxed_copper_chest.json': special({
        type: 'minecraft:special',
        base: 'minecraft:item/copper_chest',
        model: { type: 'minecraft:chest', texture: 'minecraft:copper' },
      }),
      'assets/minecraft/items/skeleton_skull.json': special({
        type: 'minecraft:special',
        base: 'minecraft:item/template_skull',
        model: { type: 'minecraft:head', kind: 'skeleton' },
      }),
      'assets/minecraft/items/white_shulker_box.json': special({
        type: 'minecraft:special',
        base: 'minecraft:item/white_shulker_box',
        model: { type: 'minecraft:shulker_box', texture: 'minecraft:shulker_white' },
      }),
      'assets/minecraft/items/copper_golem_statue.json': special({
        type: 'minecraft:select',
        block_state_property: 'copper_golem_pose',
        cases: [
          {
            when: 'sitting',
            model: {
              type: 'minecraft:special',
              base: 'minecraft:item/template_copper_golem_statue',
              model: {
                type: 'minecraft:copper_golem_statue',
                pose: 'sitting',
                texture: 'minecraft:textures/entity/copper_golem/copper_golem_oxidized.png',
              },
            },
          },
        ],
      }),
      'assets/minecraft/textures/entity/chest/normal.png': await texture(),
      'assets/minecraft/textures/entity/chest/copper.png': await texture(),
      'assets/minecraft/textures/entity/skeleton/skeleton.png': await texture(),
      'assets/minecraft/textures/entity/shulker/shulker_white.png': await texture(),
      'assets/minecraft/textures/entity/copper_golem/copper_golem_oxidized.png': await texture(),
    };
  }

  /** Overlay (lowest priority) over the vanilla-like pack. */
  async function resolverOf(files: Record<string, string | Uint8Array>) {
    const base = await createResourcePack(createMemorySource(files));
    const overlay = await createResourcePack(createEntityModelOverlay());
    return new ModelResolver({ reader: createPackReader({ packs: [overlay, base] }) });
  }

  it('renders a chest that would otherwise be blank', async () => {
    const resolver = await resolverOf(await vanillaLikePack());
    const ir = await resolver.bakeItem({ id: 'minecraft:chest', count: 1 });
    assert.ok(ir, 'expected the overlay to supply chest geometry');
    assert.equal(ir!.quads.length, 18, 'three elements × six faces');
    assert.deepEqual([...new Set(ir!.quads.map((quad) => quad.texture.id))], ['entity/chest/normal']);

    const drawList = projectQuads(ir!, { display: resolveDisplay(ir!.display), context: 'gui' });
    assert.ok(drawList.entries.length > 0, 'the chest must be visible from the GUI camera');

    const surface = new SoftwareSurface(32, 32);
    const provider = new TextureProvider(resolver['reader'] as never);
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

  it('substitutes the definition texture into the base model', async () => {
    const resolver = await resolverOf(await vanillaLikePack());
    const waxed = await resolver.bakeItem({ id: 'minecraft:waxed_copper_chest', count: 1 });
    assert.ok(waxed);
    assert.deepEqual([...new Set(waxed!.quads.map((quad) => quad.texture.id))], ['entity/chest/copper']);

    const shulker = await resolver.bakeItem({ id: 'minecraft:white_shulker_box', count: 1 });
    assert.ok(shulker);
    assert.deepEqual(
      [...new Set(shulker!.quads.map((quad) => quad.texture.id))],
      ['entity/shulker/shulker_white'],
    );

    const statue = await resolver.bakeItem({ id: 'minecraft:copper_golem_statue', count: 1 });
    assert.ok(statue);
    assert.deepEqual(
      [...new Set(statue!.quads.map((quad) => quad.texture.id))],
      ['entity/copper_golem/copper_golem_oxidized'],
    );
  });

  it('maps head kinds to their own geometry and texture', async () => {
    const resolver = await resolverOf(await vanillaLikePack());
    const skull = await resolver.bakeItem({ id: 'minecraft:skeleton_skull', count: 1 });
    assert.ok(skull);
    assert.equal(skull!.quads.length, 6, 'the skull is one cube');
    assert.deepEqual([...new Set(skull!.quads.map((quad) => quad.texture.id))], ['entity/skeleton/skeleton']);
  });

  it('lets a pack override the overlay with its own model definition', async () => {
    const files = await vanillaLikePack();
    files['assets/minecraft/items/chest.json'] = JSON.stringify({
      model: { type: 'minecraft:model', model: 'mypack:block/chest_geo' },
    });
    files['assets/mypack/models/block/chest_geo.json'] = JSON.stringify({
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
    const resolver = await resolverOf(files);
    const ir = await resolver.bakeItem({ id: 'minecraft:chest', count: 1 });
    assert.ok(ir);
    // One element (the pack's), not the overlay's three.
    assert.equal(ir!.quads.length, 6);
    assert.deepEqual(ir!.bounds, { min: [2, 0, 2], max: [14, 14, 14] });
  });
});
