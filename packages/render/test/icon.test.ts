import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ItemRenderer } from '../src/icons.ts';
import { SoftwareSurface } from '../src/surface/software.ts';
import { renderToSurface } from '../src/backends/canvas.ts';
import { projectQuads } from '../src/pipeline.ts';
import { encodePng } from '../src/image/png.ts';
import type { ModelIR, TextureRef } from '@itemframe/model';
import { resolveDisplay } from '@itemframe/model';
import type { TextureSource } from '../src/texture.ts';
import type { RenderableTexture } from '../src/texture.ts';
import type { RenderDiagnostic } from '../src/icons.ts';
import { bakeSynthetic, boxElement, imageFrom } from './helpers.ts';

async function solidPng(rgba: readonly [number, number, number, number]): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(rgba);
  return encodePng({ width: 1, height: 1, data });
}

function memorySource(files: Readonly<Record<string, Uint8Array>>): TextureSource {
  return {
    async texture(id) {
      return files[id] ?? null;
    },
    async textureMeta() {
      return null;
    },
  };
}

const RED: readonly [number, number, number, number] = [255, 0, 0, 255];
const BLUE: readonly [number, number, number, number] = [0, 0, 255, 255];

/** Two stacked elements: upper half texture A, lower half texture B. */
function stackedIr(): ModelIR {
  return bakeSynthetic(
    [
      boxElement([0, 8, 0], [16, 16, 16], '#a', ['south']),
      boxElement([0, 0, 0], [16, 8, 16], '#b', ['south']),
    ],
    { a: 'test:top', b: 'test:bottom' },
    { guiLight: 'front' },
  );
}

describe('renderToSurface', () => {
  it('picks the animation frame for the requested time', () => {
    // 16×32 sheet: frame 0 red, frame 1 green.
    const sheet = imageFrom('test:anim', 16, 32, (_x, y) => (y < 16 ? [255, 0, 0, 255] : [0, 255, 0, 255]));
    const layer: TextureRef = { id: 'test:anim', animated: true };
    const flat: ModelIR = {
      kind: 'flat',
      quads: [],
      layers: [layer],
      display: {},
      guiLight: 'side',
      shade: true,
      textures: {},
      source: 'test:flat',
      builtin: true,
      bounds: null,
    };
    const drawList = projectQuads(flat, {
      display: resolveDisplay(flat.display),
      context: 'gui',
      viewport: { width: 16, height: 16 },
    });
    const texture = {
      id: 'test:anim',
      image: sheet,
      url: null,
      frameWidth: 16,
      frameHeight: 16,
      frameCount: 2,
      frames: [
        { index: 0, time: 1 },
        { index: 1, time: 1 },
      ],
      animated: true,
      interpolate: false,
    } satisfies RenderableTexture;

    const atTime = (time: number): readonly [number, number, number, number] => {
      const surface = new SoftwareSurface(16, 16);
      renderToSurface(surface, drawList, new Map([['test:anim', texture]]), time);
      return surface.getPixel(8, 8);
    };
    assert.deepEqual(atTime(0), [255, 0, 0, 255]);
    assert.deepEqual(atTime(50), [0, 255, 0, 255]);
    assert.deepEqual(atTime(100), [255, 0, 0, 255]);
  });
});

describe('ItemRenderer.renderTo', () => {
  it('renders a two-element icon to exact pixels through the software surface', async () => {
    const renderer = new ItemRenderer({
      textures: memorySource({
        'test:top': await solidPng(RED),
        'test:bottom': await solidPng(BLUE),
      }),
      models: {
        async bakeItem() {
          return stackedIr();
        },
      },
      reducedMotion: true,
    });

    const surface = new SoftwareSurface(16, 16);
    const ok = await renderer.renderTo(
      surface,
      { id: 'test:item', count: 1 },
      { context: 'fixed' },
    );
    assert.equal(ok, true);
    // Identity context: top element (model y 8..16) covers screen y 0..8.
    assert.deepEqual(surface.getPixel(4, 4), [255, 0, 0, 255]);
    assert.deepEqual(surface.getPixel(8, 8), [0, 0, 255, 255]);
    assert.deepEqual(surface.getPixel(12, 12), [0, 0, 255, 255]);

    // Rendering is deterministic.
    const again = new SoftwareSurface(16, 16);
    assert.equal(await renderer.renderTo(again, { id: 'test:item', count: 1 }, { context: 'fixed' }), true);
    assert.deepEqual(Array.from(again.toRgba()), Array.from(surface.toRgba()));
    renderer.dispose();
  });

  it('owns and disposes its texture provider', async () => {
    const renderer = new ItemRenderer({
      textures: memorySource({}),
      models: { async bakeItem() { return null; } },
    });
    assert.equal(renderer.textures.isDisposed, false);
    renderer.dispose();
    assert.equal(renderer.textures.isDisposed, true);
    assert.equal(renderer.isDisposed, true);
    // Disposal is idempotent.
    renderer.dispose();
  });

  it('returns false and reports when no model resolver is configured', async () => {
    const diagnostics: RenderDiagnostic[] = [];
    const renderer = new ItemRenderer({
      textures: memorySource({}),
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    });
    const ok = await renderer.renderTo(new SoftwareSurface(16, 16), { id: 'test:x', count: 1 });
    assert.equal(ok, false);
    assert.ok(diagnostics.some((diagnostic) => diagnostic.code === 'render/no-model-source'));
    renderer.dispose();
  });

  it('returns false and reports when the resolver has no model', async () => {
    const diagnostics: RenderDiagnostic[] = [];
    const renderer = new ItemRenderer({
      textures: memorySource({}),
      models: { async bakeItem() { return null; } },
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    });
    const ok = await renderer.renderTo(new SoftwareSurface(16, 16), { id: 'test:x', count: 1 });
    assert.equal(ok, false);
    assert.ok(diagnostics.some((diagnostic) => diagnostic.code === 'render/model-missing'));
    renderer.dispose();
  });

  it('refuses DOM creation in Node and after disposal', () => {
    const renderer = new ItemRenderer({ textures: memorySource({}) });
    assert.throws(() => renderer.createElement({ id: 'test:x', count: 1 }), /DOM/);
    renderer.dispose();
    assert.throws(() => renderer.createElement(null), /disposed/);
  });
});
