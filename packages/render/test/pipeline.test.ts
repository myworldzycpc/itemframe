import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  identityDisplay,
  resolveDisplay,
  type ModelIR,
  type RawElement,
  type TextureRef,
} from '@itemframe/model';

import {
  cameraForContext,
  drawListTextureIds,
  projectQuads,
} from '../src/pipeline.ts';
import { bakeSynthetic, boxElement } from './helpers.ts';

const IDENTITY_VIEWPORT = { width: 16, height: 16 } as const;

/** A model whose only face is the south face of a full 16³ cube. */
function southFacingCube(guiLight: 'front' | 'side' = 'side'): ModelIR {
  return bakeSynthetic([boxElement([0, 0, 0], [16, 16, 16], '#a', ['south'])], { a: 'test:a' }, { guiLight });
}

describe('projectQuads', () => {
  it('projects a centred cube face to exact pixel corners for an identity context', () => {
    const ir = southFacingCube();
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
    });

    assert.equal(drawList.kind, 'model');
    assert.equal(drawList.projection, 16);
    assert.equal(drawList.entries.length, 1);
    const entry = drawList.entries[0];
    // 16 model units fill a 16 px viewport; model Y is up, screen Y is down.
    assert.deepEqual(entry.screen, [[0, 0], [0, 16], [16, 16], [16, 0]]);
    assert.deepEqual(entry.uv, [[0, 0], [0, 16], [16, 16], [16, 0]]);
    // Side-lit south face uses the vanilla 0.4 directional shade.
    assert.equal(entry.shade, 0.4);
    // Centre of the face sits half a block towards the camera.
    assert.ok(Math.abs(entry.depth - 0.5) < 1e-12, `depth was ${entry.depth}`);
    assert.equal(entry.texture.id, 'test:a');
    assert.equal(entry.tint, null);
  });

  it('culls back faces in view space, keeping only the south face', () => {
    const ir = bakeSynthetic([boxElement([0, 0, 0], [16, 16, 16], '#a')], { a: 'test:a' });
    assert.equal(ir.quads.length, 6);
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
    });
    // North points away; up/down/east/west are exactly edge-on and culled by the
    // 1e-9 epsilon, so a straight-on camera sees one face only.
    assert.equal(drawList.entries.length, 1);
    assert.ok(drawList.entries[0].key.includes(':south:'));
  });

  it('sorts quads far-to-near for the painter algorithm', () => {
    const ir = bakeSynthetic(
      [
        boxElement([0, 0, -8], [16, 16, 0], '#a', ['south']),
        boxElement([0, 0, 0], [16, 16, 8], '#b', ['south']),
      ],
      { a: 'test:a', b: 'test:b' },
    );
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
    });
    assert.equal(drawList.entries.length, 2);
    // Deeper quad (negative view Z) first.
    assert.equal(drawList.entries[0].texture.id, 'test:a');
    assert.equal(drawList.entries[1].texture.id, 'test:b');
    assert.ok(drawList.entries[0].depth < drawList.entries[1].depth);
  });

  it('keeps element order for identical depths (stable ties)', () => {
    const ir = bakeSynthetic(
      [
        boxElement([0, 0, 0], [16, 16, 16], '#a', ['south']),
        boxElement([0, 0, 0], [16, 16, 16], '#b', ['south']),
      ],
      { a: 'test:a', b: 'test:b' },
    );
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
    });
    assert.equal(drawList.entries.length, 2);
    assert.equal(drawList.entries[0].depth, drawList.entries[1].depth);
    assert.equal(drawList.entries[0].texture.id, 'test:a');
    assert.equal(drawList.entries[1].texture.id, 'test:b');
  });

  it('produces a different shade for side-lit and front-lit models', () => {
    const elements = [boxElement([0, 0, 0], [16, 16, 16], '#a', ['up'])];
    const sideIr = bakeSynthetic(elements, { a: 'test:a' }, { guiLight: 'side' });
    const frontIr = bakeSynthetic(elements, { a: 'test:a' }, { guiLight: 'front' });
    const project = (ir: ModelIR) =>
      projectQuads(ir, {
        display: resolveDisplay(ir.display),
        context: 'gui',
        viewport: IDENTITY_VIEWPORT,
      });

    const side = project(sideIr);
    const front = project(frontIr);
    assert.equal(side.entries.length, 1);
    assert.equal(front.entries.length, 1);
    // The GUI camera tilts the up-face normal towards the viewer, so side
    // lighting gives the table entry (1) and front lighting gives
    // 0.4 + 0.6 * nz with nz = 0.5 -> 0.7.
    assert.equal(side.entries[0].shade, 1);
    assert.ok(Math.abs(front.entries[0].shade - 0.7) < 1e-9, `front shade was ${front.entries[0].shade}`);
    assert.notEqual(side.entries[0].shade, front.entries[0].shade);
  });

  it('resolves tintindex quads through the tint lookup', () => {
    const ir = bakeSynthetic(
      [
        {
          from: [0, 0, 0],
          to: [16, 16, 16],
          faces: { south: { texture: '#a', tintindex: 0 } },
        },
      ],
      { a: 'test:a' },
      { guiLight: 'front' },
    );
    const untinted = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
    });
    assert.equal(untinted.entries[0].tint, null);

    const tinted = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
      tints: [0x91bd59],
    });
    assert.equal(tinted.entries[0].tint, 0x91bd59);
  });

  it('emits one entry per flat layer with identity transform', () => {
    const layers: TextureRef[] = [
      { id: 'test:layer0', animated: false },
      { id: 'test:layer1', animated: true },
    ];
    const flat: ModelIR = {
      kind: 'flat',
      quads: [],
      layers,
      display: {},
      guiLight: 'side',
      shade: true,
      textures: { layer0: 'test:layer0', layer1: 'test:layer1' },
      source: 'test:flat',
      builtin: true,
      bounds: null,
    };
    const drawList = projectQuads(flat, {
      display: resolveDisplay(flat.display),
      context: 'gui',
      viewport: { width: 32, height: 32 },
      flatTint: 0x123456,
    });
    assert.equal(drawList.kind, 'flat');
    assert.equal(drawList.entries.length, 2);
    assert.deepEqual(drawList.entries[0].screen, [[0, 0], [0, 32], [32, 32], [32, 0]]);
    assert.deepEqual(drawList.entries[0].uv, [[0, 0], [0, 16], [16, 16], [16, 0]]);
    assert.equal(drawList.entries[0].depth, 0);
    assert.equal(drawList.entries[1].depth, 1);
    assert.equal(drawList.entries[0].shade, 1);
    assert.equal(drawList.entries[0].tint, 0x123456);
    assert.deepEqual(drawList.transform.scale, [1, 1, 1]);
    assert.deepEqual(drawList.transform.translation, [0, 0, 0]);
  });

  it('is deterministic for identical inputs', () => {
    const ir = bakeSynthetic([boxElement([0, 0, 0], [16, 16, 16], '#a')], { a: 'test:a' });
    const project = () =>
      projectQuads(ir, {
        display: resolveDisplay(ir.display),
        context: 'gui',
        viewport: { width: 24, height: 24 },
      });
    assert.deepEqual(project(), project());
  });

  it('applies a custom camera zoom', () => {
    const ir = southFacingCube();
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
      camera: { ...cameraForContext(resolveDisplay({}), 'fixed'), zoom: 2 },
    });
    // 2× projection of a full face centres on (8,8) and spans -8..24.
    assert.deepEqual(drawList.entries[0].screen, [[-8, -8], [-8, 24], [24, 24], [24, -8]]);
  });

  it('lists distinct texture ids in first-use order', () => {
    const ir = bakeSynthetic(
      [
        boxElement([0, 0, 0], [16, 16, 16], '#a', ['south', 'north']),
        boxElement([0, 0, 0], [16, 16, 16], '#a', ['south']),
      ],
      { a: 'test:a' },
    );
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
    });
    assert.deepEqual(drawListTextureIds(drawList), ['test:a']);
  });
});

describe('shade follows the authored face direction', () => {
  /** One element with only `face`, rotated about X by `angle`. */
  function rotatedElement(face: 'up' | 'north', angle: number, texture: string): RawElement {
    return {
      from: [0, 0, 0],
      to: [16, 16, 16],
      rotation: { axis: 'x', angle, origin: [8, 8, 8] },
      faces: face === 'up' ? { up: { texture } } : { north: { texture } },
    };
  }

  it('keeps top and side brightness for every element rotation angle', () => {
    const elements: RawElement[] = [
      // Authored up faces, rotated so their geometry points at the identity camera.
      rotatedElement('up', 30, '#a'),
      rotatedElement('up', 90, '#a'),
      rotatedElement('up', 150, '#a'),
      // Authored north faces, same trick.
      rotatedElement('north', 150, '#b'),
      rotatedElement('north', 180, '#b'),
      rotatedElement('north', 210, '#b'),
    ];
    const ir = bakeSynthetic(elements, { a: 'test:top', b: 'test:side' });
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
    });
    // Every geometry above is turned towards the identity camera, so all six
    // quads survive culling; only their authored direction differs.
    assert.equal(drawList.entries.length, 6);
    const ups = drawList.entries.filter((entry) => entry.key.includes(':up:'));
    const norths = drawList.entries.filter((entry) => entry.key.includes(':north:'));
    assert.equal(ups.length, 3);
    assert.equal(norths.length, 3);
    // Vanilla's table: up = 1, north = 0.4. A rotation moves the quad but must
    // not move it from one row of that table to another.
    for (const entry of ups) assert.equal(entry.shade, 1);
    for (const entry of norths) assert.equal(entry.shade, 0.4);
  });

  it('does not let element rotation change front-lit brightness', () => {
    const elements: RawElement[] = [
      // Unrotated: the authored south face points at the identity camera.
      { from: [0, 0, 0], to: [16, 16, 16], faces: { south: { texture: '#a' } } },
      // Rotated 45° about X: geometry moved, the authored `south` direction did
      // not, so front lighting must stay full-bright.
      {
        from: [0, 0, 0],
        to: [16, 16, 16],
        rotation: { axis: 'x', angle: 45, origin: [8, 8, 8] },
        faces: { south: { texture: '#b' } },
      },
      // Rotated 90°: the authored `up` face now points at the camera. It keeps
      // the up-face rule (no component towards the viewer) -> 0.4 floor.
      {
        from: [0, 0, 0],
        to: [16, 16, 16],
        rotation: { axis: 'x', angle: 90, origin: [8, 8, 8] },
        faces: { up: { texture: '#c' } },
      },
    ];
    const ir = bakeSynthetic(
      elements,
      { a: 'test:a', b: 'test:b', c: 'test:c' },
      { guiLight: 'front' },
    );
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
    });
    assert.equal(drawList.entries.length, 3);
    const shades = new Map(drawList.entries.map((entry) => [entry.texture.id, entry.shade]));
    const closeTo = (actual: number | undefined, expected: number): boolean =>
      actual !== undefined && Math.abs(actual - expected) < 1e-12;
    // dot(authored south, viewer) = 1 both rotated and unrotated.
    assert.ok(closeTo(shades.get('test:a'), 1), `unrotated south shade was ${shades.get('test:a')}`);
    assert.ok(closeTo(shades.get('test:b'), 1), `rotated south shade was ${shades.get('test:b')}`);
    // dot(authored up, viewer) = 0, so the 0.4 floor applies.
    assert.equal(shades.get('test:c'), 0.4);
  });
});

describe('cameraForContext', () => {
  it('derives the vanilla GUI transform from the default display', () => {
    const camera = cameraForContext(resolveDisplay({}), 'gui');
    assert.equal(camera.viewport.width, 16);
    assert.equal(camera.viewport.height, 16);
    assert.equal(camera.zoom, 1);
    assert.deepEqual(camera.translation, [0, 0, 0]);
    // Vanilla GUI scale is 0.625 on every axis.
    assert.ok(Math.abs(camera.scale[0] - 0.625) < 1e-12);
    assert.ok(Math.abs(camera.scale[1] - 0.625) < 1e-12);
    assert.ok(Math.abs(camera.scale[2] - 0.625) < 1e-12);
  });

  it('uses the identity transform for the fixed context', () => {
    const camera = cameraForContext(identityDisplay(), 'fixed');
    // `eulerToMat3([0,0,0])` produces `-0` entries (e.g. `-cy * sz`); normalise
    // them so strict deep-equality sees plain zeros.
    const flatten = (matrix: readonly (readonly number[])[]): number[] =>
      matrix.flat().map((value) => (Object.is(value, -0) ? 0 : value));
    assert.deepEqual(flatten(camera.matrix), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    assert.deepEqual(camera.scale, [1, 1, 1]);
  });
});
