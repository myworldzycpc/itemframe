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
    // The view-space light lights the toward-viewer face fully (it faces the light).
    assert.equal(entry.shade, 1);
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

  it('shades by the view-space direction, not the authored face name', () => {
    // The GUI camera is the isometric view icons use. In view space the east face lands
    // on the screen-left side (bright, 0.7) and north on the screen-right side (dark,
    // 0.4). A rotation turns the same authored face to a different side, and the shade
    // has to follow the side — that is what keeps stairs and walls lit from the left
    // when a blockstate variant rotates the model.
    const rotated = (angle: number, texture: string) => ({
      from: [0, 0, 0] as [number, number, number],
      to: [16, 16, 16] as [number, number, number],
      rotation: { axis: 'y' as const, angle, origin: [8, 8, 8] as [number, number, number] },
      faces: { north: { texture } },
    });
    const elements: RawElement[] = [
      { from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: '#top' } } },
      { from: [0, 0, 0], to: [16, 16, 16], faces: { east: { texture: '#east' } } },
      { from: [0, 0, 0], to: [16, 16, 16], faces: { north: { texture: '#north' } } },
      // Authored north, turned to the bright side of the view.
      rotated(270, '#rotated'),
    ];
    const ir = bakeSynthetic(elements, {
      top: 'test:top',
      east: 'test:east',
      north: 'test:north',
      rotated: 'test:rotated',
    });
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'gui',
      viewport: IDENTITY_VIEWPORT,
    });
    const shadeOf = (id: string): number | undefined =>
      drawList.entries.find((entry) => entry.texture.id === id)?.shade;
    // The light vector is rounded to three decimals, so allow a thousandth.
    const near = (actual: number | undefined, expected: number): boolean =>
      actual !== undefined && Math.abs(actual - expected) < 1e-3;
    assert.ok(near(shadeOf('test:top'), 1), 'the top face is fully lit');
    assert.ok(near(shadeOf('test:east'), 0.7), 'screen-left face is bright');
    assert.ok(near(shadeOf('test:north'), 0.4), 'screen-right face is dark');
    // Authored north is the dark side, but rotated to the bright side it renders bright.
    assert.ok(
      near(shadeOf('test:rotated'), 0.7),
      `rotated face was ${shadeOf('test:rotated')}`,
    );
  });

  it('keeps the top bright for every rotation about the view axis', () => {
    // Rotations about Y do not move the top face in view space, so its shade stays 1.
    const angles = [0, 30, 90, 150, 180, 210];
    const elements: RawElement[] = angles.map((angle, index) => ({
      from: [0, 0, 0] as [number, number, number],
      to: [16, 16, 16] as [number, number, number],
      rotation: { axis: 'y' as const, angle, origin: [8, 8, 8] as [number, number, number] },
      faces: { up: { texture: `#t${index}` } },
    }));
    const textures = Object.fromEntries(angles.map((_, index) => [`t${index}`, `test:t${index}`]));
    const ir = bakeSynthetic(elements, textures);
    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context: 'fixed',
      viewport: IDENTITY_VIEWPORT,
    });
    for (const entry of drawList.entries) {
      assert.equal(entry.shade, 1, `${entry.texture.id} was shaded ${entry.shade}`);
    }
  });

  it('front lighting follows the view-space normal', () => {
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
    // Front lighting uses the view-space normal: an unrotated south face points at
    // the viewer (1), a 45° rotation leans it away (0.4 + 0.6·cos45°) and the 90°
    // rotation turns the authored up face towards the viewer (1).
    assert.ok(closeTo(shades.get('test:a'), 1), `unrotated south shade was ${shades.get('test:a')}`);
    assert.ok(
      closeTo(shades.get('test:b'), 0.4 + 0.6 * Math.SQRT1_2),
      `45° south shade was ${shades.get('test:b')}`,
    );
    assert.ok(closeTo(shades.get('test:c'), 1), `rotated up shade was ${shades.get('test:c')}`);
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
