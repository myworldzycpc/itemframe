/**
 * CSS 3D backend: one absolutely-positioned pill per quad inside a `matrix3d`
 * scene.
 *
 * The maths is the verified reference implementation, kept verbatim because its
 * peculiarities are not arbitrary:
 *
 * - **`S · R · S`**: model space is Y-up, CSS is Y-down, so the display rotation
 *   `R` is conjugated by `S = diag(1, -1, 1)`.
 * - **`matrix3d` is column-major**: the matrix is written out column by column,
 *   i.e. `m[0][0], m[1][0], m[2][0], 0, ...`, not row by row.
 * - **`SUPERSAMPLE = 4`**: browsers rasterise an element's background image and
 *   filters at its local size. A 16 px face scaled up later looks soft, so each
 *   face is built 4× larger and its local axes are divided by 4 again — the
 *   geometry is unchanged but the sampled resolution is 4× finer.
 *
 * Tinting is done on a canvas first because Chrome does not apply SVG `filter`s
 * to `preserve-3d` elements; brightness uses the plain CSS `brightness()` filter,
 * which does work on 3D-transformed elements.
 */

import { ItemFrameError, MODEL_SIZE, type Mat3, type Vec3 } from '@itemframe/core';
import { frameAt, type RenderableTexture } from '../texture.ts';
import type { DrawList, DrawListEntry, DrawTransform } from '../pipeline.ts';
import type { TextureLookup, TextureMap } from './canvas.ts';
import { textureLookupFromMap } from './canvas.ts';
import { getStylePrefix } from '../css.ts';
import { LruCache, createCanvas2D, hasDom } from '../util.ts';

/** Face geometry resolution multiplier; see the module comment. */
const SUPERSAMPLE = 4;

/** Tinted sprite data URLs; bounded because each one is a PNG-sized string. */
const tintedUrlCache = new LruCache<string, string>(128);

/** Drop every cached tinted sprite; used by `ItemRenderer.dispose`. */
export function clearCss3dCaches(): void {
  tintedUrlCache.clear();
}

// ---------------------------------------------------------------- matrix helpers

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function length(value: Vec3): number {
  return Math.hypot(value[0], value[1], value[2]);
}

function normalize(value: Vec3): Vec3 {
  const len = length(value) || 1;
  return [value[0] / len, value[1] / len, value[2] / len];
}

/**
 * Convert a model-space rotation matrix to CSS space: `S · R · S` with
 * `S = diag(1, -1, 1)`. Kept as a separate exported function because it is the
 * one place the Y-up/Y-down mismatch is handled, and it is unit-tested.
 */
export function toCssRotation(matrix: Mat3): Mat3 {
  return [
    [matrix[0][0], -matrix[0][1], matrix[0][2]],
    [-matrix[1][0], matrix[1][1], -matrix[1][2]],
    [matrix[2][0], -matrix[2][1], matrix[2][2]],
  ];
}

/**
 * Format a 3×3 matrix + translation as a CSS `matrix3d(...)` argument string.
 *
 * CSS matrices are **column-major**: the first four numbers are the first
 * *column*, so `matrix[row][column]` appears at position `column * 4 + row`.
 * Writing it row-major produces a transposed rotation, which looks plausible
 * for symmetric scenes and catastrophic for everything else.
 */
export function matrix3dString(matrix: Mat3, translation: Vec3 = [0, 0, 0]): string {
  const values = [
    matrix[0][0],
    matrix[1][0],
    matrix[2][0],
    0,
    matrix[0][1],
    matrix[1][1],
    matrix[2][1],
    0,
    matrix[0][2],
    matrix[1][2],
    matrix[2][2],
    0,
    translation[0],
    translation[1],
    translation[2],
    1,
  ];
  return `matrix3d(${values.join(',')})`;
}

// ---------------------------------------------------------------- tinting

function texturePixels(texture: RenderableTexture): ImageData | null {
  const { image } = texture;
  if (image.data && image.data.length >= image.width * image.height * 4) {
    const created = createCanvas2D(image.width, image.height);
    if (!created) return null;
    const imageData = created.ctx.createImageData(image.width, image.height);
    imageData.data.set(image.data.subarray(0, image.width * image.height * 4));
    return imageData;
  }
  if (image.native) {
    const created = createCanvas2D(image.width, image.height);
    if (!created) return null;
    created.ctx.drawImage(image.native, 0, 0);
    try {
      return created.ctx.getImageData(0, 0, image.width, image.height);
    } catch {
      // Tainted canvas (`file://` images): fall back to the untinted URL, which
      // is exactly what the reference CSS backend does.
      return null;
    }
  }
  return null;
}

/** Data URL for a whole tinted sheet (all animation frames at once). */
function tintedUrl(texture: RenderableTexture, tint: number): string | null {
  const key = `${texture.id}|${tint}`;
  const cached = tintedUrlCache.get(key);
  if (cached) return cached;
  const imageData = texturePixels(texture);
  if (!imageData) return texture.url ?? dataUrl(texture);
  const r = ((tint >>> 16) & 0xff) / 255;
  const g = ((tint >>> 8) & 0xff) / 255;
  const b = (tint & 0xff) / 255;
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    data[i] *= r;
    data[i + 1] *= g;
    data[i + 2] *= b;
  }
  const created = createCanvas2D(texture.image.width, texture.image.height);
  if (!created) return null;
  const output = created.ctx.createImageData(texture.image.width, texture.image.height);
  output.data.set(data);
  created.ctx.putImageData(output, 0, 0);
  const url = created.canvas.toDataURL();
  tintedUrlCache.set(key, url);
  return url;
}

/** Data URL fallback for textures that only exist as decoded RGBA (Node-built sheets). */
function dataUrl(texture: RenderableTexture): string | null {
  const imageData = texturePixels(texture);
  if (!imageData) return null;
  const created = createCanvas2D(texture.image.width, texture.image.height);
  if (!created) return null;
  created.ctx.putImageData(imageData, 0, 0);
  return created.canvas.toDataURL();
}

/** Background image URL for a texture, tinted when needed. */
function backgroundUrl(texture: RenderableTexture, tint: number | null): string | null {
  if (tint !== null) return tintedUrl(texture, tint);
  return texture.url ?? dataUrl(texture);
}

// ---------------------------------------------------------------- scene types

/** One animated face/layer; `setTime` rewrites its background-position. */
export interface Css3dFace {
  readonly el: HTMLElement;
  readonly texture: RenderableTexture;
  /** `background-position-y` of frame 0, in px. */
  readonly baseY: number;
  /** One frame's height in px, in the face's local (supersampled) space. */
  readonly bgH: number;
}

/** A built CSS 3D scene. */
export interface Css3dScene {
  readonly root: HTMLElement;
  readonly faces: readonly Css3dFace[];
  readonly animated: boolean;
  /** Advance animated backgrounds to `time` (ms since an arbitrary epoch). */
  setTime(time: number): void;
  dispose(): void;
}

/** Options for {@link buildCss3dScene}. */
export interface Css3dOptions {
  readonly textures: TextureLookup | ReadonlyMap<string, RenderableTexture>;
  /** Icon box size in CSS pixels; the 16-unit scene is scaled to fit. */
  readonly size: number;
  /** Initial animation time, defaults to 0. */
  readonly time?: number;
  readonly onMissingTexture?: (textureId: string) => void;
}

// ---------------------------------------------------------------- face builder

interface FaceBuildResult {
  el: HTMLElement;
  texture: RenderableTexture;
  baseY: number;
  bgH: number;
}

/**
 * Build one face div from a quad, following the reference implementation: find
 * the geometry corners that carry the min/max UVs, use them as the local x/y
 * axes, and let the background image crop fill in the rest. UV flips and
 * rotations are absorbed by this corner lookup instead of being special-cased.
 */
function buildFace(
  entry: DrawListEntry,
  texture: RenderableTexture,
  doc: Document,
  prefix: string,
  onMissing: (id: string) => void,
): FaceBuildResult | null {
  const uvUnits = entry.uv;
  const points = entry.corners.map(([x, y, z]) => [x - MODEL_SIZE / 2, MODEL_SIZE / 2 - y, z - MODEL_SIZE / 2] as Vec3);

  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const [u, v] of uvUnits) {
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const du = uMax - uMin;
  const dv = vMax - vMin;
  if (du < 1e-6 || dv < 1e-6) return null;

  const find = (u: number, v: number): number =>
    uvUnits.findIndex(([a, b]) => Math.abs(a - u) < 1e-6 && Math.abs(b - v) < 1e-6);
  const iTL = find(uMin, vMin);
  const iTR = find(uMax, vMin);
  const iBL = find(uMin, vMax);
  const iBR = find(uMax, vMax);
  if (iTL < 0 || iTR < 0 || iBL < 0 || iBR < 0) return null;

  const tl = points[iTL];
  const tr = points[iTR];
  const bl = points[iBL];
  const br = points[iBR];
  const uAxis = sub(tr, tl);
  const vAxis = sub(bl, tl);
  const w = length(uAxis);
  const h = length(vAxis);
  if (w < 1e-6 || h < 1e-6) return null;

  const ux = normalize(uAxis);
  const vx = normalize(vAxis);
  const nx = cross(ux, vx);
  const center: Vec3 = [(tl[0] + br[0]) / 2, (tl[1] + br[1]) / 2, (tl[2] + br[2]) / 2];

  const url = backgroundUrl(texture, entry.tint);
  if (!url) {
    onMissing(texture.id);
    return null;
  }

  const el = doc.createElement('div');
  el.className = `${prefix}css3d-face`;
  const localW = w * SUPERSAMPLE;
  const localH = h * SUPERSAMPLE;
  el.style.width = `${localW}px`;
  el.style.height = `${localH}px`;
  el.style.marginLeft = `${-localW / 2}px`;
  el.style.marginTop = `${-localH / 2}px`;
  el.style.transform = matrix3dString(
    [
      [ux[0] / SUPERSAMPLE, vx[0] / SUPERSAMPLE, nx[0]],
      [ux[1] / SUPERSAMPLE, vx[1] / SUPERSAMPLE, nx[1]],
      [ux[2] / SUPERSAMPLE, vx[2] / SUPERSAMPLE, nx[2]],
    ],
    center,
  );
  el.style.backgroundImage = `url("${url}")`;

  // A quad spanning `du` UV units covers `w` scene units; the DOM face is
  // SUPERSAMPLE times larger, hence the factor.
  const bgW = ((w * MODEL_SIZE) / du) * SUPERSAMPLE;
  const bgH = ((h * MODEL_SIZE) / dv) * SUPERSAMPLE;
  const frames = Math.max(1, Math.floor(texture.image.height / texture.frameHeight));
  el.style.backgroundSize = `${bgW}px ${bgH * frames}px`;
  const baseY = -(vMin / MODEL_SIZE) * bgH;
  el.style.backgroundPosition = `${-(uMin / MODEL_SIZE) * bgW}px ${baseY}px`;
  if (entry.shade !== 1) el.style.filter = `brightness(${entry.shade})`;

  return { el, texture, baseY, bgH };
}

/** Build one flat sprite layer. */
function buildFlatLayer(
  entry: DrawListEntry,
  texture: RenderableTexture,
  doc: Document,
  prefix: string,
  onMissing: (id: string) => void,
): FaceBuildResult | null {
  const url = backgroundUrl(texture, entry.tint);
  if (!url) {
    onMissing(texture.id);
    return null;
  }
  const el = doc.createElement('div');
  el.className = `${prefix}css3d-flat-layer`;
  const frames = Math.max(1, Math.floor(texture.image.height / texture.frameHeight));
  el.style.backgroundImage = `url("${url}")`;
  // The flat layer fills the 16 px scene; frames stack vertically.
  el.style.backgroundSize = `${MODEL_SIZE}px ${MODEL_SIZE * frames}px`;
  el.style.backgroundPosition = '0px 0px';
  return { el, texture, baseY: 0, bgH: MODEL_SIZE };
}

// ---------------------------------------------------------------- scene

class Css3dSceneImpl implements Css3dScene {
  readonly root: HTMLElement;
  readonly faces: Css3dFace[];
  readonly animated: boolean;
  private disposed = false;

  constructor(root: HTMLElement, faces: Css3dFace[], animated: boolean) {
    this.root = root;
    this.faces = faces;
    this.animated = animated;
  }

  setTime(time: number): void {
    if (this.disposed) return;
    for (const face of this.faces) {
      if (!face.texture.animated) continue;
      const frame = frameAt(face.texture, time);
      face.el.style.backgroundPositionY = `${face.baseY - frame * face.bgH}px`;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.remove();
  }
}

/**
 * Build the DOM for a draw list.
 *
 * Throws `render/no-surface` outside a DOM rather than silently doing nothing:
 * asking for the CSS backend in Node/SSR is a caller bug, and the Canvas backend
 * (or nothing) is the correct choice there.
 */
export function buildCss3dScene(drawList: DrawList, options: Css3dOptions): Css3dScene {
  if (!hasDom()) {
    throw new ItemFrameError('render/no-surface', 'The CSS 3D backend requires a DOM');
  }
  const doc = document;
  const lookup: TextureLookup =
    typeof options.textures === 'function' ? options.textures : textureLookupFromMap(options.textures);
  const onMissing = options.onMissingTexture ?? (() => {});
  const prefix = getStylePrefix();

  const root = doc.createElement('div');
  root.className = `${prefix}css3d`;
  // The scene is authored at 16 CSS px and scaled to the icon box, mirroring the
  // reference site's `.held-css { transform: scale(var(--item-scale)) }`.
  root.style.width = `${MODEL_SIZE}px`;
  root.style.height = `${MODEL_SIZE}px`;
  root.style.marginLeft = `${-MODEL_SIZE / 2}px`;
  root.style.marginTop = `${-MODEL_SIZE / 2}px`;
  root.style.transform = `scale(${Math.max(0.01, options.size / MODEL_SIZE)})`;

  const faces: Css3dFace[] = [];

  if (drawList.kind === 'flat') {
    const flat = doc.createElement('div');
    flat.className = `${prefix}css3d-flat`;
    for (const entry of drawList.entries) {
      const texture = lookup(entry.texture.id);
      if (!texture) {
        onMissing(entry.texture.id);
        continue;
      }
      const layer = buildFlatLayer(entry, texture, doc, prefix, onMissing);
      if (!layer) continue;
      flat.append(layer.el);
      faces.push(layer);
    }
    root.append(flat);
  } else {
    const model = doc.createElement('div');
    model.className = `${prefix}css3d-model`;
    model.style.transform = modelTransform(drawList.transform);
    for (const entry of drawList.entries) {
      const texture = lookup(entry.texture.id);
      if (!texture) {
        onMissing(entry.texture.id);
        continue;
      }
      const face = buildFace(entry, texture, doc, prefix, onMissing);
      if (!face) continue;
      model.append(face.el);
      faces.push(face);
    }
    root.append(model);
  }

  const scene = new Css3dSceneImpl(root, faces, faces.some((face) => face.texture.animated));
  scene.setTime(options.time ?? 0);
  return scene;
}

/**
 * The root `matrix3d` for a model: `S·R·S` rotation, then the display scale,
 * then the display translation (with CSS's flipped Y). Scaling columns of the
 * rotation is the same as multiplying `rotation * diag(scale)`.
 */
export function modelTransform(transform: DrawTransform): string {
  const rotation = toCssRotation(transform.matrix);
  const [sx, sy, sz] = transform.scale;
  const [tx, ty, tz] = transform.translation;
  const matrix: Mat3 = [
    [rotation[0][0] * sx, rotation[0][1] * sy, rotation[0][2] * sz],
    [rotation[1][0] * sx, rotation[1][1] * sy, rotation[1][2] * sz],
    [rotation[2][0] * sx, rotation[2][1] * sy, rotation[2][2] * sz],
  ];
  // Display translation is in model units; CSS Y grows downwards.
  return matrix3dString(matrix, [tx, -ty, tz]);
}

/** Re-export for consumers that build their own texture lookup. */
export type { TextureLookup, TextureMap };
