/**
 * The rasterisation boundary.
 *
 * The projection pipeline produces the same {@link DrawList} for every backend;
 * a `PixelSurface` is the only thing that has to know *how* those quads become
 * pixels. Two implementations exist:
 *
 * - {@link SoftwareSurface} (pure TypeScript, runs in Node and in tests);
 * - `Canvas2DSurface` (a thin wrapper over `CanvasRenderingContext2D`).
 *
 * Both accept exactly one primitive, {@link DrawImageOptions}: draw a cropped
 * texture region through an affine transform, clipped to a convex polygon, with
 * a multiplicative shade and tint. That mirrors the reference renderer's
 * `shadedFrame` + `setTransform` trick and is deliberately the *only* primitive,
 * because one primitive is what makes the two backends comparable pixel by
 * pixel.
 */

import type { Vec2 } from '@itemframe/core';

/**
 * A texture sheet the surfaces know how to draw.
 *
 * `data` is the decoded RGBA sheet (needed by the software rasteriser and by CSS
 * tinting); `native` is the browser-native handle the Canvas backend prefers
 * because it avoids a `putImageData` round-trip. At least one must be present.
 */
export interface SurfaceImage {
  /** Stable identity, used as part of every sprite-cache key. */
  readonly key: string;
  readonly width: number;
  readonly height: number;
  /** Row-major RGBA, length `width * height * 4`. */
  readonly data?: Uint8ClampedArray;
  /** Browser-native image (ImageBitmap, canvas, image element, ...). */
  readonly native?: CanvasImageSource;
}

/** Sub-rectangle in image pixels. Animation frames are vertical strips. */
export interface SourceRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Affine transform `[a, b, c, d, e, f]` mapping image space to surface space:
 *
 * ```
 * x' = a * x + c * y + e
 * y' = b * x + d * y + f
 * ```
 *
 * This is exactly the argument order of `CanvasRenderingContext2D.setTransform`.
 */
export type Affine = readonly [number, number, number, number, number, number];

/** How a pixel is combined with what is already in the destination. */
export type BlendMode = 'source-over' | 'copy';

/** One textured quad (or sprite) to rasterise. */
export interface DrawImageOptions {
  readonly image: SurfaceImage;
  /** Region of `image` to sample. */
  readonly sourceRect: SourceRect;
  /**
   * Affine mapping **source-rect-local** pixel coordinates (the origin is the
   * top-left of `sourceRect`) to surface pixels. This matches the destination
   * rectangle semantics of `CanvasRenderingContext2D.drawImage`, so the Canvas
   * backend can hand the matrix straight to `setTransform`.
   */
  readonly matrix: Affine;
  /**
   * Convex clip polygon in surface pixels. Under an orthographic projection a
   * model quad projects to a parallelogram, so four points is always enough.
   */
  readonly clip?: readonly Vec2[];
  /** Multiplied into RGB; `1` leaves the texture untouched. */
  readonly shade?: number;
  /** `0xRRGGBB` multiplied into RGB, or `null` for no tint. */
  readonly tint?: number | null;
  /** Defaults to `source-over`. */
  readonly blend?: BlendMode;
  /**
   * Extra source alpha in `0..1`. Used for interpolated animated textures:
   * drawing the next frame at `weight` over the current one is a linear blend
   * for opaque pixels and visually correct for cutouts.
   */
  readonly opacity?: number;
}

/** A drawable RGBA buffer. */
export interface PixelSurface {
  readonly width: number;
  readonly height: number;
  /** Fill the whole surface with transparent black. */
  clear(): void;
  drawImage(options: DrawImageOptions): void;
}

/** Apply an affine transform to a point. */
export function applyAffine(matrix: Affine, x: number, y: number): Vec2 {
  return [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
}

/**
 * Invert an affine transform, or return `null` when it is singular.
 *
 * The software rasteriser walks destination pixels and needs the inverse
 * mapping to sample the source; the Canvas backend never needs it because
 * `setTransform` does the forward mapping in hardware.
 */
export function invertAffine(matrix: Affine): Affine | null {
  const [a, b, c, d, e, f] = matrix;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  return [d * inv, -b * inv, -c * inv, a * inv, (c * f - d * e) * inv, (b * e - a * f) * inv];
}

/**
 * Build the affine that maps texture pixels to screen pixels for one quad.
 *
 * Three corners are enough to solve a 2D affine, and orthographic projection of
 * a planar quad is always an affine map — which is why no perspective divide is
 * needed anywhere in this package. Corner order is `[top-left, bottom-left,
 * bottom-right, top-right]`, so `p0`, `p1`, `p3` span the two axes.
 *
 * Returns `null` for degenerate quads (zero area, e.g. an edge-on sliver).
 */
export function affineForQuad(
  p0: Vec2,
  p1: Vec2,
  p3: Vec2,
  t0: Vec2,
  t1: Vec2,
  t3: Vec2,
): Affine | null {
  const du1 = t1[0] - t0[0];
  const dv1 = t1[1] - t0[1];
  const du3 = t3[0] - t0[0];
  const dv3 = t3[1] - t0[1];
  const det = du1 * dv3 - du3 * dv1;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;

  const ax = p1[0] - p0[0];
  const ay = p1[1] - p0[1];
  const bx = p3[0] - p0[0];
  const by = p3[1] - p0[1];

  const a = (ax * dv3 - bx * dv1) / det;
  const b = (ay * dv3 - by * dv1) / det;
  const c = (bx * du1 - ax * du3) / det;
  const d = (by * du1 - ay * du3) / det;
  return [a, b, c, d, p0[0] - a * t0[0] - c * t0[1], p0[1] - b * t0[0] - d * t0[1]];
}
