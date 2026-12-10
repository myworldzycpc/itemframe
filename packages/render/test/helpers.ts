/**
 * Test helpers.
 *
 * Exported from a `.ts` module (not a `*.test.ts` file) so the suites can share
 * them without the runner treating the helper as a test file.
 */

import {
  bakeModel,
  type ModelIR,
  type Quad,
  type RawElement,
  type ResolvedModel,
  type TextureRef,
} from '@itemframe/model';
import type { SurfaceImage } from '../src/surface/types.ts';
import type { RenderableTexture, TextureFrame } from '../src/texture.ts';

/** Build an RGBA image from a per-pixel painter. */
export function imageFrom(
  key: string,
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly [number, number, number, number],
): SurfaceImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = paint(x, y);
      const index = (y * width + x) * 4;
      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = a;
    }
  }
  return { key, width, height, data };
}

/** A solid-colour RGBA image. */
export function solidImage(
  key: string,
  rgba: readonly [number, number, number, number],
  width = 16,
  height = 16,
): SurfaceImage {
  return imageFrom(key, width, height, () => rgba);
}

/** Wrap an image as a static single-frame texture as backends expect it. */
export function textureFromImage(
  id: string,
  image: SurfaceImage,
  options: {
    readonly frames?: readonly TextureFrame[];
    readonly animated?: boolean;
    readonly interpolate?: boolean;
  } = {},
): RenderableTexture {
  const frames = options.frames ?? [{ index: 0, time: 1 }];
  return {
    id,
    image,
    url: null,
    frameWidth: image.width,
    frameHeight: image.height,
    frameCount: 1,
    frames,
    animated: options.animated ?? false,
    interpolate: options.interpolate ?? false,
  };
}

/** A minimal resolved model around the given elements. */
export function resolvedModel(
  elements: readonly RawElement[],
  options: { readonly guiLight?: 'front' | 'side'; readonly shade?: boolean } = {},
): ResolvedModel {
  return {
    id: 'test:model',
    textures: {},
    elements,
    display: {},
    guiLight: options.guiLight ?? 'side',
    shade: options.shade ?? true,
    ambientOcclusion: true,
    builtin: false,
    overrides: [],
  };
}

/**
 * Bake a synthetic model into IR.
 *
 * `textures` maps the model's texture variables (`a`, `b`, ...) to concrete ids;
 * faces reference them as `#a`.
 */
export function bakeSynthetic(
  elements: readonly RawElement[],
  textures: Readonly<Record<string, string>>,
  options: { readonly guiLight?: 'front' | 'side'; readonly shade?: boolean } = {},
): ModelIR {
  const model = resolvedModel(elements, options);
  return bakeModel({ ...model, textures }, { material: 'cutout' });
}

/** Build a full box element with every face on one texture variable. */
export function boxElement(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  textureVariable: string,
  faces: readonly string[] = ['down', 'up', 'north', 'south', 'west', 'east'],
): RawElement {
  const definitions: Record<string, { texture: string }> = {};
  for (const face of faces) definitions[face] = { texture: textureVariable };
  return { from, to, faces: definitions };
}

/** A hand-built quad, for tests that do not need the baker. */
export function quadOf(options: {
  readonly positions: Quad['positions'];
  readonly normal?: Quad['normal'];
  readonly texture?: TextureRef;
  readonly shade?: number;
  readonly tintIndex?: number | null;
  readonly face?: Quad['face'];
  readonly uvs?: Quad['uvs'];
}): Quad {
  return {
    positions: options.positions,
    uvs: options.uvs ?? [[0, 0], [0, 16], [16, 16], [16, 0]],
    normal: options.normal ?? [0, 0, 1],
    texture: options.texture ?? { id: 'test:texture', animated: false },
    tintIndex: options.tintIndex ?? null,
    shade: options.shade ?? 1,
    cullface: null,
    material: 'cutout',
    element: 0,
    face: options.face ?? 'south',
    flatShaded: false,
  };
}

/** A hand-built model IR. */
export function irOf(
  quads: readonly Quad[],
  options: { readonly guiLight?: 'front' | 'side'; readonly layers?: TextureRef[] } = {},
): ModelIR {
  return {
    kind: 'model',
    quads,
    layers: options.layers ?? [],
    display: {},
    guiLight: options.guiLight ?? 'side',
    shade: true,
    textures: {},
    source: 'test:model',
    builtin: false,
    bounds: null,
  };
}

// ---------------------------------------------------------------- PNG fixture

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let value = n;
    for (let k = 0; k < 8; k++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function u32(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array(4);
  for (let i = 0; i < 4; i++) typeBytes[i] = type.charCodeAt(i);
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes, 0);
  body.set(data, 4);
  const output = new Uint8Array(12 + data.length);
  output.set(u32(data.length), 0);
  output.set(body, 4);
  // `body` occupies bytes 4..8+len, so the CRC starts right after it.
  output.set(u32(crc32(body)), 8 + data.length);
  return output;
}

/**
 * Assemble a PNG by hand.
 *
 * The production encoder only emits colour type 6; this builder exercises the
 * decoder's grey/RGB/palette paths and `tRNS`.
 */
export async function buildPng(options: {
  readonly width: number;
  readonly height: number;
  readonly colorType: number;
  readonly rows: Uint8Array;
  readonly palette?: Uint8Array;
  readonly transparency?: Uint8Array;
}): Promise<Uint8Array> {
  const ihdr = new Uint8Array(13);
  ihdr.set(u32(options.width), 0);
  ihdr.set(u32(options.height), 4);
  ihdr[8] = 8;
  ihdr[9] = options.colorType;
  const stride = options.rows.length / options.height;
  const filtered = new Uint8Array((stride + 1) * options.height);
  for (let y = 0; y < options.height; y++) {
    filtered[y * (stride + 1)] = 0;
    filtered.set(options.rows.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const idat = await deflateRaw(filtered);
  const chunks: Uint8Array[] = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
  ];
  if (options.palette) chunks.push(chunk('PLTE', options.palette));
  if (options.transparency) chunks.push(chunk('tRNS', options.transparency));
  chunks.push(chunk('IDAT', idat), chunk('IEND', new Uint8Array(0)));
  const total = chunks.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of chunks) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

/** True when every byte of the RGBA buffer matches `expected`. */
export function rgbaEqual(actual: Uint8ClampedArray | readonly number[], expected: readonly number[]): boolean {
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) if (actual[i] !== expected[i]) return false;
  return true;
}
