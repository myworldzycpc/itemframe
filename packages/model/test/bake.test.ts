import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  FACE_SHADE,
  bakeModel,
  blockstateModels,
  collectLayers,
  defaultUV,
  displayMatrix,
  evaluateModelDefinition,
  evaluateOverrides,
  faceUVs,
  mergeDisplay,
  parseTintSource,
  resolveDisplay,
  resolveTextureReference,
  resolveTint,
  rotateNormal,
  rotatePoint,
  type RawModel,
  type ResolvedModel,
} from '../src/index.ts';

/** Build a resolved model from a raw model plus the resolver's defaults. */
function resolved(raw: RawModel, id = 'test:model'): ResolvedModel {
  const textures: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw.textures ?? {})) {
    textures[key] = typeof value === 'string' ? value : (value.sprite ?? '');
  }
  return {
    id,
    textures,
    elements: raw.elements ?? null,
    display: raw.display ?? {},
    guiLight: raw.gui_light ?? 'side',
    shade: raw.shade ?? true,
    ambientOcclusion: raw.ambientocclusion ?? true,
    builtin: false,
    overrides: raw.overrides ?? [],
  };
}

const CUBE: RawModel = {
  textures: { all: 'minecraft:block/stone', top: 'minecraft:block/stone_top' },
  elements: [
    {
      from: [0, 0, 0],
      to: [16, 16, 16],
      faces: {
        up: { texture: '#top' },
        down: { texture: '#all' },
        north: { texture: '#all' },
        south: { texture: '#all' },
        east: { texture: '#all' },
        west: { texture: '#all' },
      },
    },
  ],
};

describe('bake: geometry', () => {
  it('produces one quad per face with correct winding and normals', () => {
    const ir = bakeModel(resolved(CUBE));
    assert.equal(ir.kind, 'model');
    assert.equal(ir.quads.length, 6);

    const up = ir.quads.find((quad) => quad.face === 'up')!;
    // [top-left, bottom-left, bottom-right, top-right] as seen from outside.
    assert.deepEqual(up.positions, [
      [0, 16, 0],
      [0, 16, 16],
      [16, 16, 16],
      [16, 16, 0],
    ]);
    assert.deepEqual(up.normal, [0, 1, 0]);
    assert.equal(up.texture.id, 'minecraft:block/stone_top');

    const north = ir.quads.find((quad) => quad.face === 'north')!;
    assert.deepEqual(north.normal, [0, 0, -1]);
    assert.deepEqual(north.positions[0], [16, 16, 0]);
  });

  it('applies the directional GUI shading table', () => {
    const ir = bakeModel(resolved(CUBE));
    for (const quad of ir.quads) {
      assert.equal(quad.shade, FACE_SHADE[quad.face], `shade for ${quad.face}`);
    }
    assert.equal(ir.quads.find((quad) => quad.face === 'up')!.shade, 1);
    assert.equal(ir.quads.find((quad) => quad.face === 'down')!.shade, 0.4);
  });

  it('keeps UVs in 0..16 texture units', () => {
    const ir = bakeModel(resolved(CUBE));
    for (const quad of ir.quads) {
      for (const [u, v] of quad.uvs) {
        assert.ok(u >= 0 && u <= 16, `u=${u}`);
        assert.ok(v >= 0 && v <= 16, `v=${v}`);
      }
    }
  });

  it('computes default UVs by projecting the element', () => {
    assert.deepEqual(defaultUV('up', [4, 0, 2], [12, 16, 10]), [4, 2, 12, 10]);
    assert.deepEqual(defaultUV('north', [4, 0, 2], [12, 16, 10]), [4, 0, 12, 16]);
    assert.deepEqual(defaultUV('east', [4, 2, 2], [12, 14, 10]), [2, 2, 10, 14]);
  });

  it('rotates the UV assignment, not the geometry', () => {
    const face = { texture: '#all', uv: [0, 0, 8, 8] as const, rotation: 90 };
    const uvs = faceUVs(face, 'up', [0, 0, 0], [16, 16, 16]);
    assert.deepEqual(uvs, [
      [0, 8],
      [8, 8],
      [8, 0],
      [0, 0],
    ]);
  });

  it('rotates element geometry and its normal together', () => {
    const model = resolved({
      textures: { all: 'minecraft:block/stone' },
      elements: [
        {
          from: [0, 0, 0],
          to: [16, 16, 16],
          rotation: { origin: [8, 8, 8], axis: 'y', angle: 90 },
          faces: { north: { texture: '#all' } },
        },
      ],
    });
    const ir = bakeModel(model);
    const quad = ir.quads[0];
    // +90° about Y maps -Z (north) to -X (west).
    assert.ok(Math.abs(quad.normal[0] + 1) < 1e-9, `normal.x=${quad.normal[0]}`);
    assert.ok(Math.abs(quad.normal[2]) < 1e-9);

    // The corner at (16,16,0) is (8,8,8) relative to the origin; +90° about Y
    // maps (8,·,-8) to (-8,·,-8), i.e. (0,16,0) in model space.
    const rotated = rotatePoint([16, 16, 0], { origin: [8, 8, 8], axis: 'y', angle: 90 });
    assert.deepEqual(
      rotated.map((value) => Math.round(value * 1e6) / 1e6),
      [0, 16, 0],
    );
  });

  it('keeps facing normals unit length under rotation', () => {
    const rotated = rotateNormal([0, 0, -1], { axis: 'x', angle: 45 });
    assert.ok(Math.abs(Math.hypot(...rotated) - 1) < 1e-9);
  });

  it('reports the model bounds', () => {
    const ir = bakeModel(resolved(CUBE));
    assert.deepEqual(ir.bounds, { min: [0, 0, 0], max: [16, 16, 16] });
  });

  it('marks tintindex and skips it when negative', () => {
    const model = resolved({
      textures: { all: 'minecraft:block/grass_block_top' },
      elements: [
        {
          from: [0, 0, 0],
          to: [16, 16, 16],
          faces: {
            up: { texture: '#all', tintindex: 0 },
            down: { texture: '#all', tintindex: -1 },
          },
        },
      ],
    });
    const ir = bakeModel(model);
    assert.equal(ir.quads.find((quad) => quad.face === 'up')!.tintIndex, 0);
    assert.equal(ir.quads.find((quad) => quad.face === 'down')!.tintIndex, null);
  });

  it('resolves texture variables through chains', () => {
    assert.equal(
      resolveTextureReference({ a: '#b', b: '#c', c: 'minecraft:block/stone' }, '#a'),
      'minecraft:block/stone',
    );
    assert.equal(resolveTextureReference({ a: '#missing' }, '#a'), null);
    assert.equal(resolveTextureReference({}, '#a'), null);
    assert.equal(resolveTextureReference({}, 'minecraft:block/stone'), 'minecraft:block/stone');
  });

  it('reports missing textures instead of emitting broken quads', () => {
    const missing: string[] = [];
    const ir = bakeModel(
      resolved({
        textures: {},
        elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: '#nope' } } }],
      }),
      { onMissingTexture: (reference) => missing.push(reference) },
    );
    assert.deepEqual(missing, ['#nope']);
    assert.equal(ir.quads.length, 0);
  });
});

describe('bake: flat sprites', () => {
  it('collects layered sprites in numeric order', () => {
    const layers = collectLayers({
      layer0: 'minecraft:item/leather_helmet',
      layer10: 'minecraft:item/ten',
      layer2: 'minecraft:item/two',
      particle: 'minecraft:item/leather_helmet',
    });
    assert.deepEqual(layers, [
      'minecraft:item/leather_helmet',
      'minecraft:item/two',
      'minecraft:item/ten',
    ]);
  });

  it('emits a flat IR when there are no elements', () => {
    const ir = bakeModel(
      resolved({ parent: 'minecraft:builtin/generated', textures: { layer0: 'minecraft:item/apple' } }),
    );
    assert.equal(ir.kind, 'flat');
    assert.equal(ir.quads.length, 0);
    assert.deepEqual(ir.layers.map((layer) => layer.id), ['minecraft:item/apple']);
  });
});

describe('display transforms', () => {
  it('applies vanilla defaults per context', () => {
    const display = resolveDisplay({});
    assert.deepEqual(display.gui.rotation, [30, 225, 0]);
    assert.deepEqual(display.gui.scale, [0.625, 0.625, 0.625]);
    assert.deepEqual(display.ground.translation, [0, 3, 0]);
    assert.deepEqual(display.firstperson_righthand.scale, [0.4, 0.4, 0.4]);
  });

  it('merges per field, child wins', () => {
    const merged = mergeDisplay(
      { gui: { rotation: [0, 0, 0], translation: [1, 2, 3], scale: [1, 1, 1] } },
      { gui: { scale: [2, 2, 2] } },
    );
    assert.deepEqual(merged.gui, { rotation: [0, 0, 0], translation: [1, 2, 3], scale: [2, 2, 2] });
  });

  it('keeps unknown contexts from mods', () => {
    const merged = mergeDisplay({}, { custom_context: { rotation: [1, 2, 3] } });
    assert.deepEqual(merged.custom_context?.rotation, [1, 2, 3]);
  });

  it('builds the Rx*Ry*Rz matrix for the GUI context', () => {
    const display = resolveDisplay({});
    const { matrix, scale, translation } = displayMatrix(display, 'gui');
    // Rx(30) * Ry(225) * Rz(0): m[2][2] = cos(rx) * cos(ry).
    const expected = Math.cos((30 * Math.PI) / 180) * Math.cos((225 * Math.PI) / 180);
    assert.ok(Math.abs(matrix[2][2] - expected) < 1e-9, `m22=${matrix[2][2]}`);
    assert.deepEqual(scale, [0.625, 0.625, 0.625]);
    assert.deepEqual(translation, [0, 0, 0]);
  });
});

describe('tints', () => {
  it('parses modern tint sources', () => {
    assert.deepEqual(parseTintSource({ type: 'minecraft:grass' }), { type: 'grass' });
    assert.deepEqual(parseTintSource({ type: 'minecraft:constant', value: 0x123456 }), {
      type: 'constant',
      value: 0x123456,
    });
    assert.equal(parseTintSource({ type: 'custom_mod:thing' }).type, 'named');
    assert.deepEqual(parseTintSource(0xffffff), { type: 'constant', value: 0xffffff });
  });

  it('resolves biome and component driven colours', () => {
    assert.equal(resolveTint({ type: 'grass' }), 0x91bd59);
    assert.equal(resolveTint({ type: 'grass' }, { biome: { grass: 0x112233 } }), 0x112233);
    assert.equal(resolveTint({ type: 'dyed', defaultColor: 0xa06540 }), 0xa06540);
    assert.equal(
      resolveTint(
        { type: 'dyed', defaultColor: 0xa06540 },
        { stack: { id: 'minecraft:leather_helmet', count: 1, components: { 'minecraft:dyed_color': 0xff0000 } } },
      ),
      0xff0000,
    );
    assert.equal(resolveTint({ type: 'none' }), null);
  });
});

describe('item definitions', () => {
  it('selects a model directly', () => {
    const choices = evaluateModelDefinition({
      type: 'minecraft:model',
      model: 'minecraft:item/diamond_sword',
      tints: [{ type: 'minecraft:constant', value: 1 }],
    });
    assert.equal(choices.length, 1);
    assert.equal(choices[0].modelId, 'minecraft:item/diamond_sword');
    assert.deepEqual(choices[0].tints, [{ type: 'constant', value: 1 }]);
  });

  it('dispatches on damage thresholds, picking the highest reached', () => {
    const node = {
      type: 'minecraft:range_dispatch',
      property: 'damage',
      entries: [
        { threshold: 0, model: { type: 'minecraft:model', model: 'item/bow' } },
        { threshold: 0.5, model: { type: 'minecraft:model', model: 'item/bow_pulling_0' } },
      ],
      fallback: { type: 'minecraft:model', model: 'item/bow_fallback' },
    };
    const stack = (damage: number) => ({
      id: 'minecraft:bow',
      count: 1,
      components: { 'minecraft:damage': damage, 'minecraft:max_damage': 100 },
    });
    assert.equal(evaluateModelDefinition(node, { stack: stack(10) })[0].modelId, 'minecraft:item/bow');
    assert.equal(
      evaluateModelDefinition(node, { stack: stack(60) })[0].modelId,
      'minecraft:item/bow_pulling_0',
    );
  });

  it('selects on custom_model_data', () => {
    const node = {
      type: 'minecraft:select',
      property: 'custom_model_data',
      cases: [
        { when: 1, model: { type: 'minecraft:model', model: 'item/variant_one' } },
        { when: [2, 3], model: { type: 'minecraft:model', model: 'item/variant_two' } },
      ],
      fallback: { type: 'minecraft:model', model: 'item/base' },
    };
    const cmd = (value: number) => ({
      id: 'minecraft:paper',
      count: 1,
      components: { 'minecraft:custom_model_data': value },
    });
    assert.equal(evaluateModelDefinition(node, { stack: cmd(1) })[0].modelId, 'minecraft:item/variant_one');
    assert.equal(evaluateModelDefinition(node, { stack: cmd(3) })[0].modelId, 'minecraft:item/variant_two');
    assert.equal(evaluateModelDefinition(node, { stack: cmd(9) })[0].modelId, 'minecraft:item/base');
  });

  it('flattens composite definitions', () => {
    const choices = evaluateModelDefinition({
      type: 'minecraft:composite',
      models: [
        { type: 'minecraft:model', model: 'item/a' },
        { type: 'minecraft:model', model: 'item/b' },
      ],
    });
    assert.deepEqual(choices.map((choice) => choice.modelId), ['minecraft:item/a', 'minecraft:item/b']);
  });

  it('returns nothing for an empty definition', () => {
    assert.deepEqual(evaluateModelDefinition({ type: 'minecraft:empty' }), []);
  });

  it('evaluates legacy overrides with last-match-wins semantics', () => {
    const overrides = [
      { predicate: { damage: 0 }, model: 'item/bow' },
      { predicate: { damage: 0.65 }, model: 'item/bow_pulling_2' },
      { predicate: { damage: 0.9 }, model: 'item/bow_pulling_1' },
    ];
    const context = {
      stack: {
        id: 'minecraft:bow',
        count: 1,
        components: { 'minecraft:damage': 95, 'minecraft:max_damage': 100 },
      },
    };
    // Both 0.65 and 0.9 match 0.95; vanilla keeps the last one that matches.
    assert.equal(evaluateOverrides(overrides, context), 'minecraft:item/bow_pulling_1');
    assert.equal(evaluateOverrides(overrides, { stack: null }), 'minecraft:item/bow');
  });
});

describe('blockstates', () => {
  it('prefers the canonical variant', () => {
    const models = blockstateModels({
      variants: {
        'facing=north,half=top': { model: 'block/trapdoor_top' },
        'facing=north,half=bottom': { model: 'block/trapdoor_bottom' },
        '': { model: 'block/oak_log' },
      },
    });
    assert.deepEqual(models, ['block/oak_log']);
  });

  it('falls back to the fewest properties', () => {
    const models = blockstateModels({
      variants: {
        'a=1,b=2': { model: 'block/complex' },
        'a=1': { model: 'block/simple' },
      },
    });
    assert.deepEqual(models, ['block/simple']);
  });

  it('picks the first entry of a weighted variant', () => {
    const models = blockstateModels({
      variants: { '': [{ model: 'block/first', weight: 1 }, { model: 'block/second' }] },
    });
    assert.deepEqual(models, ['block/first']);
  });

  it('merges unconditional multipart parts', () => {
    const models = blockstateModels({
      multipart: [
        { when: { north: 'true' }, apply: { model: 'block/fence_side' } },
        { apply: { model: 'block/fence_post' } },
      ],
    });
    assert.deepEqual(models, ['block/fence_post']);
  });

  it('returns nothing for a missing blockstate', () => {
    assert.deepEqual(blockstateModels(null), []);
    assert.deepEqual(blockstateModels({ variants: {} }), []);
  });
});
