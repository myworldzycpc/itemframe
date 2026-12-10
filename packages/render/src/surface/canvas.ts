/**
 * `CanvasRenderingContext2D` implementation of {@link PixelSurface}.
 *
 * The trick that makes a Canvas backend fast is the same one the reference
 * renderer uses: instead of shading every pixel in JS, pre-rasterise a
 * "shaded frame" (texture × shade × tint) into an offscreen canvas and cache it
 * by `(texture, frame, shade, tint)`. Drawing a quad is then one
 * `clip()` + `setTransform()` + `drawImage()`.
 *
 * The affine passed by the pipeline maps *sheet* pixel coordinates to surface
 * pixels. Because the cached sprite holds a single frame, this class rebases the
 * affine to sprite-local coordinates before calling `drawImage` (the
 * `e += a*srcX + c*srcY` adjustment below).
 */

import { ItemFrameError } from '@itemframe/core';
import { LruCache, createCanvas, createCanvas2D } from '../util.ts';
import type { Affine, BlendMode, DrawImageOptions, PixelSurface } from './types.ts';

/** Options for {@link Canvas2DSurface}. */
export interface Canvas2DSurfaceOptions {
  readonly context: CanvasRenderingContext2D;
  /** Defaults to `context.canvas.width` / `.height`. */
  readonly width?: number;
  readonly height?: number;
  /** Shaded-frame cache size, in frames. Defaults to 64. */
  readonly cacheSize?: number;
}

function factor(tint: number | null, shift: number): number {
  return tint === null ? 1 : ((tint >>> shift) & 0xff) / 255;
}

/**
 * A pixel surface over a `CanvasRenderingContext2D`.
 *
 * Not usable in Node; {@link SoftwareSurface} covers that. The class is
 * deliberately thin — all projection lives in the pipeline, so this is only
 * rasterisation and caching.
 */
export class Canvas2DSurface implements PixelSurface {
  readonly width: number;
  readonly height: number;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly spriteCache: LruCache<string, HTMLCanvasElement | null>;
  private readonly sheetCache: LruCache<string, HTMLCanvasElement>;

  constructor(options: Canvas2DSurfaceOptions) {
    this.ctx = options.context;
    this.width = options.width ?? this.ctx.canvas.width;
    this.height = options.height ?? this.ctx.canvas.height;
    this.spriteCache = new LruCache(options.cacheSize ?? 64);
    this.sheetCache = new LruCache(Math.max(8, options.cacheSize ?? 64));
  }

  clear(): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.width, this.height);
  }

  dispose(): void {
    this.spriteCache.clear();
    this.sheetCache.clear();
  }

  drawImage(options: DrawImageOptions): void {
    const { image, sourceRect } = options;
    const ctx = this.ctx;
    const blend: BlendMode = options.blend ?? 'source-over';
    const opacity = Math.max(0, Math.min(1, options.opacity ?? 1));
    if (opacity <= 0) return;

    const sprite = this.spriteFor(options);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = blend;
    ctx.globalAlpha = opacity;
    ctx.imageSmoothingEnabled = false;
    const clip = options.clip;
    if (clip && clip.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(clip[0][0], clip[0][1]);
      for (let i = 1; i < clip.length; i++) ctx.lineTo(clip[i][0], clip[i][1]);
      ctx.closePath();
      ctx.clip();
    }
    // `options.matrix` is source-rect-local, which is exactly what the
    // frame-sized sprite (or the destination rectangle below) expects.
    ctx.setTransform(options.matrix[0], options.matrix[1], options.matrix[2], options.matrix[3], options.matrix[4], options.matrix[5]);
    if (sprite) {
      ctx.drawImage(sprite, 0, 0);
    } else if (image.native) {
      ctx.drawImage(
        image.native,
        sourceRect.x,
        sourceRect.y,
        sourceRect.width,
        sourceRect.height,
        0,
        0,
        sourceRect.width,
        sourceRect.height,
      );
    } else {
      const sheet = this.sheetFor(image);
      if (!sheet) {
        ctx.restore();
        throw new ItemFrameError(
          'render/texture-error',
          'Canvas2DSurface needs either a native image or decoded RGBA data',
          { resource: image.key },
        );
      }
      ctx.drawImage(
        sheet,
        sourceRect.x,
        sourceRect.y,
        sourceRect.width,
        sourceRect.height,
        0,
        0,
        sourceRect.width,
        sourceRect.height,
      );
    }
    ctx.restore();
  }

  /** Cache key: a frame is identified by texture key + source rect + shade + tint. */
  private spriteKey(options: DrawImageOptions): string {
    const { image, sourceRect } = options;
    const shade = options.shade ?? 1;
    const tint = options.tint ?? null;
    return `${image.key}|${sourceRect.x},${sourceRect.y},${sourceRect.width},${sourceRect.height}|${shade}|${tint === null ? 'n' : tint}`;
  }

  /**
   * Get (or build) the shaded/tinted frame sprite.
   *
   * Returns `null` when the frame needs no processing, or when the canvas is
   * tainted (local files loaded through `file://`): the reference renderer has
   * the same fallback and draws the raw texture instead of failing.
   */
  private spriteFor(options: DrawImageOptions): HTMLCanvasElement | null {
    const shade = options.shade ?? 1;
    const tint = options.tint ?? null;
    const key = this.spriteKey(options);
    if (this.spriteCache.has(key)) return this.spriteCache.get(key) ?? null;
    if (shade === 1 && tint === null) {
      this.spriteCache.set(key, null);
      return null;
    }

    const { image, sourceRect } = options;
    const sprite = createCanvas2D(sourceRect.width, sourceRect.height);
    if (!sprite) return null;
    const { canvas, ctx } = sprite;

    let pixels: Uint8ClampedArray | null = null;
    if (image.data && image.data.length >= image.width * image.height * 4) {
      const frame = ctx.createImageData(sourceRect.width, sourceRect.height);
      const data = image.data;
      for (let y = 0; y < sourceRect.height; y++) {
        const from = ((sourceRect.y + y) * image.width + sourceRect.x) * 4;
        frame.data.set(data.subarray(from, from + sourceRect.width * 4), y * sourceRect.width * 4);
      }
      pixels = frame.data;
    } else if (image.native) {
      ctx.drawImage(
        image.native,
        sourceRect.x,
        sourceRect.y,
        sourceRect.width,
        sourceRect.height,
        0,
        0,
        sourceRect.width,
        sourceRect.height,
      );
      try {
        pixels = ctx.getImageData(0, 0, sourceRect.width, sourceRect.height).data;
      } catch {
        // Tainted canvas (file:// images); cache the failure so we do not retry
        // for every quad of every frame.
        this.spriteCache.set(key, null);
        return null;
      }
    } else {
      this.spriteCache.set(key, null);
      return null;
    }

    const tintR = factor(tint, 16) * shade;
    const tintG = factor(tint, 8) * shade;
    const tintB = factor(tint, 0) * shade;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] *= tintR;
      pixels[i + 1] *= tintG;
      pixels[i + 2] *= tintB;
    }
    const imageData = ctx.createImageData(sourceRect.width, sourceRect.height);
    imageData.data.set(pixels);
    ctx.putImageData(imageData, 0, 0);
    this.spriteCache.set(key, canvas);
    return canvas;
  }

  /** Full-sheet canvas for data-only images (needed by `drawImage` region calls). */
  private sheetFor(image: DrawImageOptions['image']): HTMLCanvasElement | null {
    const cached = this.sheetCache.get(image.key);
    if (cached) return cached;
    if (!image.data) return null;
    const created = createCanvas2D(image.width, image.height);
    if (!created) return null;
    const imageData = created.ctx.createImageData(image.width, image.height);
    imageData.data.set(image.data.subarray(0, image.width * image.height * 4));
    created.ctx.putImageData(imageData, 0, 0);
    this.sheetCache.set(image.key, created.canvas);
    return created.canvas;
  }
}

/** Re-exported for backends that need to rebase affines themselves. */
export type { Affine };
