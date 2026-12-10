/**
 * Pure-TypeScript software rasteriser.
 *
 * This is the backend that makes an icon renderable in Node: the CLI can bake a
 * PNG without a canvas, and every pipeline test can assert exact pixels. It
 * implements only the single primitive {@link PixelSurface.drawImage} defines:
 * inverse-affine nearest-neighbour sampling inside a convex clip polygon.
 *
 * Nearest-neighbour is deliberate. Minecraft textures are pixel art whose whole
 * look depends on hard 1-pixel edges; bilinear filtering would turn a 16×16
 * sword into a blur. The Canvas backend sets `imageSmoothingEnabled = false` for
 * the same reason.
 */

import { ItemFrameError } from '@itemframe/core';
import {
  invertAffine,
  type Affine,
  type DrawImageOptions,
  type PixelSurface,
  type SurfaceImage,
} from './types.ts';

/** Tolerance for the polygon half-plane test; keeps edges from flickering. */
const EDGE_EPSILON = 1e-9;

/**
 * Point-in-convex-polygon test.
 *
 * A point is inside a convex polygon when every edge half-plane agrees on its
 * side. The polygon may be wound either way (projected faces change winding with
 * the camera), so we accept a consistent positive or consistent negative sign
 * instead of assuming counter-clockwise.
 */
function insideConvexPolygon(polygon: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let positive = false;
  let negative = false;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const cross = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (cross > EDGE_EPSILON) positive = true;
    else if (cross < -EDGE_EPSILON) negative = true;
    if (positive && negative) return false;
  }
  return true;
}

/** Axis-aligned bounds of a list of points. */
function boundsOf(points: readonly (readonly [number, number])[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point[0] < minX) minX = point[0];
    if (point[0] > maxX) maxX = point[0];
    if (point[1] < minY) minY = point[1];
    if (point[1] > maxY) maxY = point[1];
  }
  return { minX, minY, maxX, maxY };
}

/**
 * A `PixelSurface` backed by a plain RGBA array.
 *
 * Row-major, 4 bytes per pixel, exactly the layout of `ImageData`, so
 * `putImageData` and PNG encoding are a direct copy.
 */
export class SoftwareSurface implements PixelSurface {
  readonly width: number;
  readonly height: number;
  /** RGBA bytes, length `width * height * 4`. */
  readonly data: Uint8ClampedArray;

  constructor(width: number, height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new ItemFrameError('render/no-surface', `Invalid surface size ${width}x${height}`);
    }
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.data = new Uint8ClampedArray(this.width * this.height * 4);
  }

  clear(): void {
    this.data.fill(0);
  }

  /** A detached copy of the RGBA buffer (safe to hand to `ImageData`/PNG). */
  toRgba(): Uint8ClampedArray {
    return this.data.slice();
  }

  /** Read one pixel; out-of-bounds returns transparent black. */
  getPixel(x: number, y: number): readonly [number, number, number, number] {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return [0, 0, 0, 0];
    const index = (y * this.width + x) * 4;
    return [this.data[index], this.data[index + 1], this.data[index + 2], this.data[index + 3]];
  }

  drawImage(options: DrawImageOptions): void {
    const { image, sourceRect } = options;
    const pixels = image.data;
    if (!pixels || pixels.length < image.width * image.height * 4) {
      throw new ItemFrameError(
        'render/texture-error',
        'SoftwareSurface needs decoded RGBA data; this texture only has a native image handle',
        { resource: image.key },
      );
    }

    const inverse = invertAffine(options.matrix);
    if (!inverse) return;

    const blend = options.blend ?? 'source-over';
    const shade = options.shade ?? 1;
    const opacity = Math.max(0, Math.min(1, options.opacity ?? 1));
    if (opacity <= 0) return;
    const tint = options.tint ?? null;
    // Tint is a channel multiply in 0..1, mirroring `shadedFrame` in the
    // reference renderer: shade * tint is baked into the sampled colour.
    const tintR = tint === null ? 1 : ((tint >>> 16) & 0xff) / 255;
    const tintG = tint === null ? 1 : ((tint >>> 8) & 0xff) / 255;
    const tintB = tint === null ? 1 : (tint & 0xff) / 255;

    // Destination bounding box: the clip polygon when present (those are the
    // pixels the reference would fill), otherwise the transformed source rect.
    let bounds;
    const clip = options.clip;
    if (clip && clip.length >= 3) {
      bounds = boundsOf(clip);
    } else {
      const corners: (readonly [number, number])[] = [];
      for (const [x, y] of [
        [0, 0],
        [sourceRect.width, 0],
        [0, sourceRect.height],
        [sourceRect.width, sourceRect.height],
      ]) {
        corners.push([
          options.matrix[0] * x + options.matrix[2] * y + options.matrix[4],
          options.matrix[1] * x + options.matrix[3] * y + options.matrix[5],
        ]);
      }
      bounds = boundsOf(corners);
    }

    const x0 = Math.max(0, Math.floor(bounds.minX));
    const y0 = Math.max(0, Math.floor(bounds.minY));
    const x1 = Math.min(this.width - 1, Math.ceil(bounds.maxX) - 1);
    const y1 = Math.min(this.height - 1, Math.ceil(bounds.maxY) - 1);
    if (x1 < x0 || y1 < y0) return;

    // `matrix` works in source-rect-local pixels; the sheet offset is added when
    // sampling (the same convention as Canvas2D's destination rectangle).
    const srcX = sourceRect.x;
    const srcY = sourceRect.y;
    const frameWidth = sourceRect.width;
    const frameHeight = sourceRect.height;
    const [ia, ib, ic, id, ie, iff] = inverse;

    for (let y = y0; y <= y1; y++) {
      // Sample at pixel centres: this is what makes a 2× nearest-neighbour
      // upscale produce exact 2×2 blocks instead of drifting by one texel.
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        if (clip && clip.length >= 3 && !insideConvexPolygon(clip, px, py)) continue;

        const lx = ia * px + ic * py + ie;
        const ly = ib * px + id * py + iff;
        if (lx < 0 || lx >= frameWidth || ly < 0 || ly >= frameHeight) continue;

        const ix = srcX + Math.floor(lx);
        const iy = srcY + Math.floor(ly);
        const si = (iy * image.width + ix) * 4;
        const alpha = (pixels[si + 3] / 255) * opacity;
        if (alpha <= 0) continue;

        const sr = pixels[si] * shade * tintR;
        const sg = pixels[si + 1] * shade * tintG;
        const sb = pixels[si + 2] * shade * tintB;

        const di = (y * this.width + x) * 4;
        if (blend === 'copy') {
          this.data[di] = sr;
          this.data[di + 1] = sg;
          this.data[di + 2] = sb;
          this.data[di + 3] = alpha * 255;
          continue;
        }

        const da = this.data[di + 3] / 255;
        if (da <= 0) {
          this.data[di] = sr;
          this.data[di + 1] = sg;
          this.data[di + 2] = sb;
          this.data[di + 3] = alpha * 255;
          continue;
        }
        const outAlpha = alpha + da * (1 - alpha);
        if (outAlpha <= 0) continue;
        const inverseAlpha = 1 / outAlpha;
        // Source-over in non-premultiplied space; Uint8ClampedArray does the
        // final clamp and rounding, matching Canvas2D closely enough that the
        // icon test can compare against the Canvas output.
        this.data[di] = (sr * alpha + this.data[di] * da * (1 - alpha)) * inverseAlpha;
        this.data[di + 1] = (sg * alpha + this.data[di + 1] * da * (1 - alpha)) * inverseAlpha;
        this.data[di + 2] = (sb * alpha + this.data[di + 2] * da * (1 - alpha)) * inverseAlpha;
        this.data[di + 3] = outAlpha * 255;
      }
    }
  }
}

/** Create a surface from an existing RGBA buffer (inverse of {@link SoftwareSurface.toRgba}). */
export function surfaceFromRgba(width: number, height: number, data: Uint8ClampedArray): SoftwareSurface {
  const surface = new SoftwareSurface(width, height);
  if (data.length !== surface.data.length) {
    throw new ItemFrameError(
      'render/no-surface',
      `RGBA buffer has ${data.length} bytes but ${width}x${height} needs ${surface.data.length}`,
    );
  }
  surface.data.set(data);
  return surface;
}

/** Wrap a decoded image as a {@link SurfaceImage} for the software rasteriser. */
export function surfaceImageFrom(
  key: string,
  width: number,
  height: number,
  data: Uint8ClampedArray,
): SurfaceImage {
  return { key, width, height, data };
}

/** Convenience for tests and callers that build quads by hand. */
export type Point = readonly [number, number];

/** Exported for callers that need the same clip test outside the rasteriser. */
export { insideConvexPolygon };

/** Re-export the affine helpers so `@itemframe/render/surface` is self-contained. */
export type { Affine };
