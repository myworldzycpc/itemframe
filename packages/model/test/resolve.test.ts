import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createMemorySource, createPackReader, createResourcePack } from '@itemframe/assets';
import { ModelResolver, isDrawableModel } from '../src/index.ts';

/** Encode a JSON value as a memory-source entry. */
const json = (value: unknown) => JSON.stringify(value);

/** Build a reader over the given packs, lowest priority first. */
async function readerOf(packs: Record<string, string | Uint8Array>[]) {
  const sources = [];
  for (const files of packs) sources.push(await createResourcePack(createMemorySource(files)));
  return createPackReader({ packs: sources });
}

const CUBE = {
  textures: { all: 'minecraft:block/stone' },
  elements: [
    {
      from: [0, 0, 0],
      to: [16, 16, 16],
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
};

describe('drawable model resolution', () => {
  it('skips a builtin/entity stub and uses lower-pack geometry', async () => {
    const reader = await readerOf([
      // Lowest priority: the fallback pack with real geometry.
      { 'assets/minecraft/models/item/chest.json': json(CUBE) },
      // Highest priority: the vanilla placeholder.
      { 'assets/minecraft/models/item/chest.json': json({ parent: 'minecraft:builtin/entity' }) },
    ]);
    const resolver = new ModelResolver({ reader });

    // Override semantics are preserved for direct model lookups.
    const stub = await resolver.resolve('minecraft:item/chest');
    assert.ok(stub);
    assert.equal(isDrawableModel(stub!.model), false);
    assert.equal(stub!.model.builtin, true);

    // Item resolution looks past the placeholder.
    const ir = await resolver.bakeItem({ id: 'minecraft:chest', count: 1 });
    assert.ok(ir, 'expected geometry from the fallback pack');
    assert.equal(ir!.kind, 'model');
    assert.equal(ir!.quads.length, 6);
  });

  it('prefers a real model from a higher-priority pack over the fallback', async () => {
    const custom = { ...CUBE, textures: { all: 'minecraft:block/custom' } };
    const reader = await readerOf([
      { 'assets/minecraft/models/item/chest.json': json(CUBE) },
      { 'assets/minecraft/models/item/chest.json': json(custom) },
    ]);
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'minecraft:chest', count: 1 });
    assert.equal(ir!.quads[0].texture.id, 'minecraft:block/custom');
  });

  it('falls through a display-only stub with no elements', async () => {
    const reader = await readerOf([
      { 'assets/minecraft/models/item/shield.json': json(CUBE) },
      {
        'assets/minecraft/models/item/shield.json': json({
          gui_light: 'front',
          textures: { particle: 'minecraft:block/iron_block' },
          display: { gui: { rotation: [30, 45, 0] } },
        }),
      },
    ]);
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'minecraft:shield', count: 1 });
    assert.ok(ir);
    assert.equal(ir!.quads.length, 6);
    // The placeholder's `gui_light` must not leak into the fallback model.
    assert.equal(ir!.guiLight, 'side');
  });

  it('keeps parent chains intact for template models', async () => {
    const reader = await readerOf([
      {
        'assets/minecraft/models/item/handheld.json': json({
          parent: 'minecraft:builtin/generated',
          display: { gui: { rotation: [0, -135, 25], scale: [0.68, 0.68, 0.68] } },
        }),
        'assets/minecraft/models/item/test_sword.json': json({
          parent: 'minecraft:item/handheld',
          textures: { layer0: 'minecraft:item/test_sword' },
        }),
      },
    ]);
    const resolver = new ModelResolver({ reader });

    // `item/handheld` alone draws nothing, but it is not "unsupported": the
    // parent lookup must still return it so children inherit the display block.
    const template = await resolver.resolve('minecraft:item/handheld');
    assert.ok(template);
    assert.equal(isDrawableModel(template!.model), false);

    const ir = await resolver.bakeItem({ id: 'minecraft:test_sword', count: 1 });
    assert.ok(ir);
    assert.equal(ir!.kind, 'flat');
    assert.deepEqual(ir!.display.gui?.rotation, [0, -135, 25]);
    assert.deepEqual(ir!.display.gui?.scale, [0.68, 0.68, 0.68]);
  });

  it('falls through a special-renderer item definition', async () => {
    const reader = await readerOf([
      { 'assets/minecraft/models/item/conduit.json': json(CUBE) },
      {
        'assets/minecraft/items/conduit.json': json({
          model: { type: 'minecraft:special', base: 'minecraft:item/conduit', model: { type: 'minecraft:conduit' } },
        }),
      },
    ]);
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'minecraft:conduit', count: 1 });
    assert.ok(ir);
    assert.equal(ir!.quads.length, 6);
  });

  it('reports unsupported when no pack has drawable content', async () => {
    const diagnostics: string[] = [];
    const reader = await readerOf([{ 'assets/minecraft/models/item/chest.json': json({ parent: 'minecraft:builtin/entity' }) }]);
    const resolver = new ModelResolver({
      reader,
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic.code),
    });
    const ir = await resolver.bakeItem({ id: 'minecraft:chest', count: 1 });
    assert.equal(ir, null);
    assert.ok(diagnostics.includes('model/unsupported'), diagnostics.join(', '));
  });

  it('still reports a genuinely missing model as not-found', async () => {
    const diagnostics: string[] = [];
    const reader = await readerOf([{ 'pack.json': json({ schema: 1 }) }]);
    const resolver = new ModelResolver({
      reader,
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic.code),
    });
    assert.equal(await resolver.bakeItem({ id: 'minecraft:nothing', count: 1 }), null);
    assert.ok(diagnostics.includes('model/not-found'), diagnostics.join(', '));
  });
});

describe('custom namespaces', () => {
  it('resolves a legacy item model inside a mod namespace', async () => {
    // Regression: fallbacks used to be built as `item/<path>` and normalised to
    // `minecraft:item/<path>`, silently dropping the item's own namespace.
    const reader = await readerOf([
      {
        'assets/myns/models/item/widget.json': json({ parent: 'myns:block/widget' }),
        'assets/myns/models/block/widget.json': json(CUBE),
      },
    ]);
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'myns:widget', count: 1 });
    assert.ok(ir, 'expected the mod-namespace model to resolve');
    assert.equal(ir!.quads.length, 6);
  });

  it('falls back to a sprite inside the item namespace', async () => {
    const reader = await readerOf([
      {
        'assets/myns/textures/item/thing.png': new Uint8Array([1]),
      },
    ]);
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'myns:thing', count: 1 });
    assert.ok(ir, 'expected a generated sprite');
    assert.equal(ir!.kind, 'flat');
    assert.equal(ir!.layers[0].id, 'myns:item/thing');
  });

  it('tries block model suffixes inside the item namespace', async () => {
    const reader = await readerOf([
      {
        'assets/myns/models/block/gadget_inventory.json': json(CUBE),
      },
    ]);
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'myns:gadget', count: 1 });
    assert.ok(ir);
    assert.equal(ir!.quads.length, 6);
  });
});

describe('composite transformations', () => {
  it('offsets the translated half instead of drawing both at the origin', async () => {
    // The bed item's shape: a composite of two block models, the foot translated one
    // block along +Z. Without the transformation both halves overlap.
    const half = {
      textures: { all: 'minecraft:block/stone' },
      elements: [
        {
          from: [0, 0, 0],
          to: [16, 1, 1],
          faces: { up: { texture: '#all' } },
        },
      ],
    };
    const reader = await readerOf([
      {
        'assets/minecraft/items/widget.json': json({
          model: {
            type: 'minecraft:composite',
            models: [
              { type: 'minecraft:model', model: 'minecraft:block/widget_head' },
              {
                type: 'minecraft:model',
                model: 'minecraft:block/widget_foot',
                transformation: { translation: [0, 0, 1] },
              },
            ],
          },
        }),
        'assets/minecraft/models/block/widget_head.json': json(half),
        'assets/minecraft/models/block/widget_foot.json': json(half),
      },
    ]);
    const resolver = new ModelResolver({ reader });
    const ir = await resolver.bakeItem({ id: 'minecraft:widget', count: 1 });
    assert.ok(ir);
    assert.equal(ir.kind, 'model');
    const zs = new Set(ir.quads.flatMap((quad) => quad.positions.map((position) => position[2])));
    assert.deepEqual([...zs].sort((a, b) => a - b), [0, 1, 16, 17]);
    assert.equal(ir.bounds?.max[2], 17, 'the foot half sits one block further along Z');
  });
});
