/**
 * Banner colourising.
 *
 * Vanilla banners are one white sheet (`entity/banner_base`) multiplied by the
 * dye colour; the optional entity-model overlay nevertheless references
 * `entity/banner/<colour>` texture ids, which no pack contains. These tests pin
 * the alias table and prove the whole resolve → project → rasterise path turns a
 * red banner into the base sheet plus the red dye tint, without a
 * `texture/not-found` diagnostic.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createMemorySource, createPackReader, createResourcePack } from '@itemframe/assets';
import { createEntityModelOverlay } from '@itemframe/entity-models';
import { ModelResolver, resolveDisplay } from '@itemframe/model';

import { BANNER_BASE_TEXTURE, BANNER_DYE_COLORS, bannerTextureAlias } from '../src/banner.ts';
import { drawListTextureIds, projectQuads } from '../src/pipeline.ts';
import {
  TextureProvider,
  type RenderableTexture,
  type TextureDiagnostic,
} from '../src/texture.ts';
import { SoftwareSurface } from '../src/surface/software.ts';
import { renderToSurface } from '../src/backends/canvas.ts';
import { encodePng } from '../src/image/png.ts';

/** 16×16 white RGBA sheet, standing in for the vanilla banner cloth texture. */
async function whiteSheet(): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = 255;
  }
  return encodePng({ width: 16, height: 16, data });
}

describe('bannerTextureAlias', () => {
  it('maps every dye colour to the base sheet and its vanilla RGB value', () => {
    const colours = Object.keys(BANNER_DYE_COLORS);
    assert.equal(colours.length, 16);
    for (const [colour, tint] of Object.entries(BANNER_DYE_COLORS)) {
      assert.deepEqual(bannerTextureAlias(`entity/banner/${colour}`), {
        texture: BANNER_BASE_TEXTURE,
        tint,
      });
    }
    // The red dye colour is the value BannerRenderer multiplies the sheet by.
    assert.equal(bannerTextureAlias('entity/banner/red')?.tint, 0xb02e26);
    // Canonical (namespaced) ids are accepted too; the overlay writes the bare path.
    assert.deepEqual(
      bannerTextureAlias('minecraft:entity/banner/blue'),
      { texture: BANNER_BASE_TEXTURE, tint: BANNER_DYE_COLORS.blue },
    );
  });

  it('leaves unrelated textures and unknown colours alone', () => {
    assert.equal(bannerTextureAlias('entity/banner/banner_base'), null);
    assert.equal(bannerTextureAlias('entity/banner_base'), null);
    assert.equal(bannerTextureAlias('minecraft:block/stone'), null);
    assert.equal(bannerTextureAlias('entity/banner/plaid'), null);
    assert.equal(bannerTextureAlias('entity/banner/'), null);
  });
});

describe('red banner renders from the shared base sheet', () => {
  it('resolves against the entity-model overlay with the red tint and no not-found', async () => {
    const overlay = createEntityModelOverlay();
    const pack = createMemorySource({
      'assets/minecraft/items/red_banner.json': JSON.stringify({
        model: {
          type: 'minecraft:special',
          base: 'minecraft:item/template_banner',
          model: { type: 'minecraft:banner', color: 'red' },
        },
      }),
      'assets/minecraft/textures/entity/banner/banner_base.png': await whiteSheet(),
    });
    const reader = createPackReader({
      packs: [await createResourcePack(overlay), await createResourcePack(pack)],
    });

    const resolverDiagnostics: string[] = [];
    const resolver = new ModelResolver({
      reader,
      onDiagnostic: (diagnostic) => resolverDiagnostics.push(`${diagnostic.code}: ${diagnostic.message}`),
    });
    const ir = await resolver.bakeItem({ id: 'minecraft:red_banner', count: 1 });
    assert.ok(ir, 'expected a red banner model IR');
    assert.equal(ir.kind, 'model');
    assert.ok(ir.quads.length > 0);
    // The overlay's per-colour texture path is what has to be remapped.
    assert.deepEqual([...new Set(ir.quads.map((quad) => quad.texture.id))], ['entity/banner/red']);

    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'gui',
      viewport: { width: 16, height: 16 },
    });
    assert.ok(drawList.entries.length > 0);
    assert.deepEqual(drawListTextureIds(drawList), [BANNER_BASE_TEXTURE]);
    for (const entry of drawList.entries) {
      assert.equal(entry.texture.id, BANNER_BASE_TEXTURE);
      assert.equal(entry.tint, BANNER_DYE_COLORS.red);
      // Front-lit banner: brightness is the viewer-facing rule, inside (0.4, 1].
      assert.ok(entry.shade >= 0.4 && entry.shade <= 1, `shade was ${entry.shade}`);
    }

    const textureDiagnostics: TextureDiagnostic[] = [];
    const provider = new TextureProvider(reader, {
      onDiagnostic: (diagnostic) => textureDiagnostics.push(diagnostic),
    });
    const lookup = new Map<string, RenderableTexture>();
    for (const id of drawListTextureIds(drawList)) {
      const texture = await provider.load(id);
      assert.ok(texture, `expected "${id}" to load`);
      lookup.set(id, texture);
    }
    // The whole point of the alias: the missing per-colour path is never requested.
    assert.deepEqual(
      textureDiagnostics.filter((diagnostic) => diagnostic.code === 'texture/not-found'),
      [],
    );
    assert.deepEqual(textureDiagnostics, []);

    const surface = new SoftwareSurface(16, 16);
    renderToSurface(surface, drawList, lookup, 0);
    let painted = 0;
    let reddest = 0;
    for (let i = 0; i < surface.data.length; i += 4) {
      if (surface.data[i + 3] === 0) continue;
      painted += 1;
      // White sheet × red dye: red must dominate the green/blue channels.
      if (surface.data[i] > reddest) reddest = surface.data[i];
      assert.ok(
        surface.data[i] > surface.data[i + 1] && surface.data[i] > surface.data[i + 2],
        `pixel ${i / 4} is not red-tinted: ${surface.data[i]},${surface.data[i + 1]},${surface.data[i + 2]}`,
      );
    }
    assert.ok(painted > 20, `expected a sizeable banner silhouette, got ${painted} pixels`);
    assert.ok(reddest > 100, `expected a bright tinted pixel, got ${reddest}`);

    // Resolution itself reported nothing either.
    assert.deepEqual(resolverDiagnostics, []);
    provider.dispose();
  });
});

describe('legacy base sheet fallback', () => {
  it('loads the old flat path when a pack predates the banner/banner_base move', async () => {
    const pack = createMemorySource({
      'assets/minecraft/textures/entity/banner_base.png': await whiteSheet(),
    });
    const reader = createPackReader({ packs: [await createResourcePack(pack)] });
    const diagnostics: TextureDiagnostic[] = [];
    const provider = new TextureProvider(reader, {
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    });
    const texture = await provider.load(BANNER_BASE_TEXTURE);
    assert.ok(texture, 'the provider found the legacy sheet');
    assert.equal(texture.id, BANNER_BASE_TEXTURE, 'the record keeps the requested id');
    assert.deepEqual(diagnostics, [], 'no texture/not-found diagnostic');
    provider.dispose();
  });
});

describe('special item definitions', () => {
  it('resolves through the entity-model overlay even when the pack index omits its model', async () => {
    // This is the real 26.4 banner shape: `items/red_banner.json` is a
    // `minecraft:special` definition ("drawn by an entity renderer"), the blockstate
    // only points at the geometry-less `block/banner`, and the real geometry lives in
    // the entity-model overlay as `models/item/red_banner.json`. The pack index does
    // not list that overlay model, so the resolver must follow the `special` node
    // instead of relying on the (index-filtered) legacy probe.
    const overlay = createEntityModelOverlay();
    const pack = createMemorySource({
      'assets/minecraft/items/red_banner.json': JSON.stringify({
        model: {
          type: 'minecraft:special',
          base: 'minecraft:item/template_banner',
          model: { type: 'minecraft:banner', color: 'red' },
        },
      }),
      'assets/minecraft/textures/entity/banner/banner_base.png': await whiteSheet(),
    });
    const reader = createPackReader({
      packs: [await createResourcePack(overlay), await createResourcePack(pack)],
    });
    const resolved: string[] = [];
    const resolver = new ModelResolver({
      reader,
      // An empty index is the worst case: every legacy probe is considered unknown.
      knownModels: [],
      onDiagnostic: (diagnostic) => resolved.push(diagnostic.message),
    });
    const ir = await resolver.bakeItem({ id: 'minecraft:red_banner', count: 1 });
    assert.ok(ir, 'expected the banner to resolve');
    assert.ok(ir.quads.length > 0, 'the overlay supplies the banner geometry');
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'gui',
      viewport: { width: 16, height: 16 },
    });
    assert.deepEqual(drawListTextureIds(drawList), [BANNER_BASE_TEXTURE]);
    assert.ok(drawList.entries.every((entry) => entry.tint === BANNER_DYE_COLORS.red));
  });
});
