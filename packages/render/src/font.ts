/**
 * Bitmap font: Minecraft's `minecraft:font/ascii` glyph sheet.
 *
 * The sheet is a 16 × 16 grid of 8×8 cells. The printable ASCII range starts at
 * row 2 (rows 0–1 are unassigned), so `charCode - 32` indexes into the cells from
 * there. Digits are 5×7 pixels with a 6-pixel advance; the same advance is used
 * for every glyph here, matching the reference renderer and keeping
 * `measure('123') === 18`.
 *
 * Two target types are supported by one method:
 *
 * - `CanvasRenderingContext2D` — draws pre-tinted white/shadow atlas canvases
 *   (the reference's `source-in` trick, which still works when the page is
 *   served from `file://` because it never reads pixels);
 * - `PixelSurface` — draws through the shared `drawImage` primitive, which is
 *   what lets the CLI rasterise a count label in Node.
 *
 * A +1 pixel dark shadow is drawn first, exactly like vanilla's drop shadow.
 */

import { ItemFrameError } from '@itemframe/core';
import type { PixelSurface, SurfaceImage } from './surface/types.ts';
import { isCanvas2D, createCanvas2D } from './util.ts';
import { TextureProvider, type TextureSource } from './texture.ts';

/** Glyph cells per sheet row. */
export const FONT_COLUMNS = 16;
/** First sheet row that contains printable ASCII (rows 0–1 are blank). */
export const FONT_ASCII_START_ROW = 2;
/** Logical glyph box in GUI pixels. */
export const FONT_CELL_SIZE = 8;
/** Horizontal advance per character in GUI pixels. */
export const FONT_ADVANCE = 6;
/** Vanilla drop-shadow colour. */
export const FONT_SHADOW_COLOR = 0x3f3f3f;
/** Colour the glyphs are tinted to before drawing. */
export const FONT_WHITE = 0xffffff;
/** Texture id of the vanilla ASCII sheet. */
export const DEFAULT_FONT_ID = 'minecraft:font/ascii';

/** True when `target` is a `PixelSurface` (duck-typed to survive bundling). */
function isPixelSurface(target: unknown): target is PixelSurface {
  if (!target || typeof target !== 'object') return false;
  const candidate = target as PixelSurface;
  return (
    typeof candidate.drawImage === 'function' &&
    typeof candidate.clear === 'function' &&
    typeof candidate.width === 'number' &&
    typeof candidate.height === 'number'
  );
}

/**
 * A loaded ASCII font sheet.
 *
 * Instances are cheap: the tinted atlases are built lazily and cached, and the
 * class implements no listeners or timers, so it never needs disposal.
 */
export class BitmapFont {
  /** The source sheet (already decoded RGBA or a native image). */
  readonly image: SurfaceImage;
  /** Actual glyph cell size in sheet pixels (`image.width / 16`). */
  readonly cell: number;
  readonly columns = FONT_COLUMNS;
  readonly startRow = FONT_ASCII_START_ROW;

  private readonly atlasCache = new Map<number, SurfaceImage>();
  private readonly canvasAtlasCache = new Map<number, HTMLCanvasElement>();

  constructor(image: SurfaceImage) {
    if (!image || image.width <= 0 || image.height <= 0) {
      throw new ItemFrameError('render/font-error', 'BitmapFont needs a non-empty glyph sheet');
    }
    if (image.width % FONT_COLUMNS !== 0) {
      // Vanilla sheets are exactly 16 columns wide; a fractional cell would
      // sample between glyphs and produce noise.
      throw new ItemFrameError(
        'render/font-error',
        `BitmapFont sheet width ${image.width} is not divisible by ${FONT_COLUMNS}`,
      );
    }
    this.image = image;
    this.cell = image.width / FONT_COLUMNS;
  }

  /**
   * Load `minecraft:font/ascii` through a texture provider (or a raw source,
   * which is wrapped in a temporary provider and released again).
   */
  static async load(
    source: TextureProvider | TextureSource,
    id: string = DEFAULT_FONT_ID,
    options: { readonly onDiagnostic?: (message: string) => void } = {},
  ): Promise<BitmapFont | null> {
    const isProvider = typeof (source as TextureProvider).load === 'function';
    const provider = (isProvider ? source : new TextureProvider(source as TextureSource)) as TextureProvider;
    try {
      const texture = await provider.load(id);
      if (!texture) {
        options.onDiagnostic?.(`Font sheet "${id}" could not be loaded`);
        return null;
      }
      return new BitmapFont(texture.image);
    } finally {
      // Only dispose the provider we created here; a caller-provided provider
      // owns its own cache and lifetime.
      if (!isProvider) provider.dispose();
    }
  }

  /** Text width in GUI pixels. */
  measure(text: string): number {
    return text.length * FONT_ADVANCE;
  }

  /** Text width scaled to device pixels. */
  textWidth(text: string, scale = 1): number {
    return this.measure(text) * scale;
  }

  /**
   * Draw `text` with a +1 pixel shadow.
   *
   * `x`, `y` and the shadow offset are in GUI pixels; `scale` converts GUI
   * pixels to the target's pixels (an icon canvas at 2× DPR passes `scale = 2`).
   */
  drawText(
    target: CanvasRenderingContext2D | PixelSurface,
    text: string,
    x: number,
    y: number,
    scale = 1,
  ): void {
    if (!text) return;
    if (isCanvas2D(target)) {
      this.drawOnCanvas(target, text, x, y, scale);
      return;
    }
    if (isPixelSurface(target)) {
      this.drawOnSurface(target, text, x, y, scale);
      return;
    }
    throw new ItemFrameError('render/no-surface', 'drawText needs a canvas context or a PixelSurface');
  }

  // --------------------------------------------------------------- canvases

  private drawOnCanvas(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    scale: number,
  ): void {
    const shadow = this.canvasAtlas(FONT_SHADOW_COLOR);
    const white = this.canvasAtlas(FONT_WHITE);
    if (!shadow || !white) return;
    ctx.imageSmoothingEnabled = false;
    this.drawCanvasGlyphs(ctx, shadow, text, (x + 1) * scale, (y + 1) * scale, scale);
    this.drawCanvasGlyphs(ctx, white, text, x * scale, y * scale, scale);
  }

  private drawCanvasGlyphs(
    ctx: CanvasRenderingContext2D,
    atlas: HTMLCanvasElement,
    text: string,
    startX: number,
    startY: number,
    scale: number,
  ): void {
    const size = FONT_CELL_SIZE * scale;
    let pen = startX;
    for (const character of text) {
      const cell = this.cellFor(character);
      if (cell) {
        ctx.drawImage(
          atlas,
          cell.column * this.cell,
          (this.startRow + cell.row) * this.cell,
          this.cell,
          this.cell,
          pen,
          startY,
          size,
          size,
        );
      }
      pen += FONT_ADVANCE * scale;
    }
  }

  // --------------------------------------------------------------- surfaces

  private drawOnSurface(
    surface: PixelSurface,
    text: string,
    x: number,
    y: number,
    scale: number,
  ): void {
    this.drawSurfaceGlyphs(surface, this.atlas(FONT_SHADOW_COLOR), text, x + 1, y + 1, scale);
    this.drawSurfaceGlyphs(surface, this.atlas(FONT_WHITE), text, x, y, scale);
  }

  private drawSurfaceGlyphs(
    surface: PixelSurface,
    atlas: SurfaceImage | null,
    text: string,
    x: number,
    y: number,
    scale: number,
  ): void {
    if (!atlas) return;
    // Fractional glyph cell sizes (non-vanilla sheets) still map onto the
    // logical 8×8 box, so one factor covers both packing conventions.
    const factor = (FONT_CELL_SIZE * scale) / this.cell;
    let pen = x;
    for (const character of text) {
      const cell = this.cellFor(character);
      if (cell) {
        const sourceX = cell.column * this.cell;
        const sourceY = (this.startRow + cell.row) * this.cell;
        surface.drawImage({
          image: atlas,
          sourceRect: { x: sourceX, y: sourceY, width: this.cell, height: this.cell },
          // The matrix is source-rect-local: the glyph cell's top-left maps to
          // the pen position.
          matrix: [factor, 0, 0, factor, pen * scale, y * scale],
        });
      }
      pen += FONT_ADVANCE;
    }
  }

  /** Grid position of a character, or `null` for a blank/unmapped one. */
  private cellFor(character: string): { column: number; row: number } | null {
    const code = character.codePointAt(0);
    if (code === undefined || code < 32) return null;
    const index = code - 32;
    const column = index % FONT_COLUMNS;
    const row = Math.floor(index / FONT_COLUMNS);
    // Rows above the sheet would sample outside the atlas.
    if (this.startRow + row > 15) return null;
    return { column, row };
  }

  // ---------------------------------------------------------------- atlases

  /**
   * A glyph sheet where every visible pixel is `color`, preserving alpha.
   *
   * This mirrors the reference's `source-in` fill: the shadow atlas must be a
   * solid dark colour, not the source colour multiplied by dark grey.
   */
  private atlas(color: number): SurfaceImage | null {
    const cached = this.atlasCache.get(color);
    if (cached) return cached;
    const source = this.image.data;
    if (!source || source.length < this.image.width * this.image.height * 4) return null;
    const data = new Uint8ClampedArray(source.length);
    const r = (color >>> 16) & 0xff;
    const g = (color >>> 8) & 0xff;
    const b = color & 0xff;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = source[i + 3];
    }
    const atlas: SurfaceImage = {
      key: `${this.image.key}#font-${color.toString(16)}`,
      width: this.image.width,
      height: this.image.height,
      data,
    };
    this.atlasCache.set(color, atlas);
    return atlas;
  }

  private canvasAtlas(color: number): HTMLCanvasElement | null {
    const cached = this.canvasAtlasCache.get(color);
    if (cached) return cached;
    const atlas = this.atlas(color);
    if (!atlas || !atlas.data) return null;
    const created = createCanvas2D(atlas.width, atlas.height);
    if (!created) return null;
    const imageData = created.ctx.createImageData(atlas.width, atlas.height);
    imageData.data.set(atlas.data);
    created.ctx.putImageData(imageData, 0, 0);
    this.canvasAtlasCache.set(color, created.canvas);
    return created.canvas;
  }
}

/** Vanilla's shadow colour, spelled out for callers that draw their own text. */
export const BITMAP_FONT_DEFAULTS = Object.freeze({
  shadowColor: FONT_SHADOW_COLOR,
  color: FONT_WHITE,
  advance: FONT_ADVANCE,
});
