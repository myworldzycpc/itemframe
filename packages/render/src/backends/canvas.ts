/**
 * Canvas/software execution of a {@link DrawList}.
 *
 * This backend contains no projection maths at all: it walks the draw list,
 * resolves each entry's texture and animation frame, and issues one
 * {@link PixelSurface.drawImage} per quad. Because both the Canvas and the
 * software rasteriser implement the same primitive, this function is the single
 * place that decides *what* to draw; the surfaces decide *how*.
 */

import { MODEL_SIZE, type Vec2 } from '@itemframe/core';
import { frameAt, frameBlendAt, type RenderableTexture } from '../texture.ts';
import { affineForQuad, type Affine, type PixelSurface } from '../surface/types.ts';
import type { DrawList, DrawListEntry } from '../pipeline.ts';

/** Synchronous texture lookup; the icon layer preloads before painting. */
export type TextureLookup = (textureId: string) => RenderableTexture | null;

/**
 * A map keyed by texture id.
 *
 * Mutable because hosts typically populate it incrementally as textures resolve;
 * every function that consumes one also accepts a `ReadonlyMap`.
 */
export type TextureMap = Map<string, RenderableTexture>;

/** Options for {@link renderToSurface}. */
export interface RenderToSurfaceOptions {
  /** Clear the surface first. Defaults to `true`. */
  readonly clear?: boolean;
  /** Called for each texture that is not ready yet; the quad is skipped. */
  readonly onMissingTexture?: (textureId: string) => void;
}

/** Adapt a map to the lookup signature. */
export function textureLookupFromMap(map: ReadonlyMap<string, RenderableTexture>): TextureLookup {
  return (id) => map.get(id) ?? null;
}

function lookupOf(textures: TextureLookup | ReadonlyMap<string, RenderableTexture>): TextureLookup {
  return typeof textures === 'function' ? textures : textureLookupFromMap(textures);
}

/** Number of vertical frames actually present in a sheet. */
function stripCount(texture: RenderableTexture): number {
  return Math.max(1, Math.floor(texture.image.height / texture.frameHeight));
}

/**
 * Affine + source rectangle for one entry at one strip index.
 *
 * UVs are authored in `0..16` units and the affine maps *frame-local* pixel
 * coordinates to screen, so the UV corners are scaled by the real frame size and
 * the strip offset is folded into the source rectangle.
 */
function entryGeometry(
  entry: DrawListEntry,
  texture: RenderableTexture,
  strip: number,
): { matrix: Affine; sourceRect: { x: number; y: number; width: number; height: number } } | null {
  const uScale = texture.frameWidth / MODEL_SIZE;
  const vScale = texture.frameHeight / MODEL_SIZE;
  const uv = entry.uv;
  const t0: Vec2 = [uv[0][0] * uScale, uv[0][1] * vScale];
  const t1: Vec2 = [uv[1][0] * uScale, uv[1][1] * vScale];
  const t3: Vec2 = [uv[3][0] * uScale, uv[3][1] * vScale];
  const matrix = affineForQuad(entry.screen[0], entry.screen[1], entry.screen[3], t0, t1, t3);
  if (!matrix) return null;
  return {
    matrix,
    sourceRect: {
      x: 0,
      y: strip * texture.frameHeight,
      width: texture.frameWidth,
      height: texture.frameHeight,
    },
  };
}

/**
 * Draw a whole draw list onto a surface.
 *
 * Skips (and reports) entries whose texture has not been loaded yet: the icon
 * layer repaints when the texture promise resolves, so a skipped quad is a
 * transient state, never a permanently blank icon unless the texture is truly
 * missing.
 */
export function renderToSurface(
  surface: PixelSurface,
  drawList: DrawList,
  textures: TextureLookup | ReadonlyMap<string, RenderableTexture>,
  time: number,
  options: RenderToSurfaceOptions = {},
): void {
  if (options.clear ?? true) surface.clear();
  const lookup = lookupOf(textures);

  for (const entry of drawList.entries) {
    const texture = lookup(entry.texture.id);
    if (!texture) {
      options.onMissingTexture?.(entry.texture.id);
      continue;
    }

    const strip = Math.min(frameAt(texture, time), stripCount(texture) - 1);
    const geometry = entryGeometry(entry, texture, strip);
    if (!geometry) continue;
    surface.drawImage({
      image: texture.image,
      sourceRect: geometry.sourceRect,
      matrix: geometry.matrix,
      clip: entry.screen,
      shade: entry.shade,
      tint: entry.tint,
    });

    // Interpolated animations cross-fade the next frame over the current one.
    // One extra source-over pass at `weight` is a linear blend for opaque
    // texels and stays correct for cutouts, without a blending shader.
    if (texture.interpolate && texture.animated) {
      const blend = frameBlendAt(texture, time);
      if (blend.weight > 0 && blend.to !== blend.from) {
        const next = entryGeometry(entry, texture, Math.min(blend.to, stripCount(texture) - 1));
        if (next) {
          surface.drawImage({
            image: texture.image,
            sourceRect: next.sourceRect,
            matrix: next.matrix,
            clip: entry.screen,
            shade: entry.shade,
            tint: entry.tint,
            opacity: blend.weight,
          });
        }
      }
    }
  }
}
