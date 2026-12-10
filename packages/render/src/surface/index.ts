/**
 * `@itemframe/render/surface` — the rasterisation boundary on its own.
 *
 * Hosts that already have their own projection (or just want to draw a sprite)
 * can import the surfaces without pulling in the model pipeline:
 *
 * ```ts
 * import { SoftwareSurface } from '@itemframe/render/surface';
 * ```
 */

export { affineForQuad, applyAffine, invertAffine } from './types.ts';
export type {
  Affine,
  BlendMode,
  DrawImageOptions,
  PixelSurface,
  SourceRect,
  SurfaceImage,
} from './types.ts';

export {
  SoftwareSurface,
  insideConvexPolygon,
  surfaceFromRgba,
  surfaceImageFrom,
} from './software.ts';
export type { Point } from './software.ts';

export { Canvas2DSurface } from './canvas.ts';
export type { Canvas2DSurfaceOptions } from './canvas.ts';
