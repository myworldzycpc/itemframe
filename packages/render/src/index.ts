/**
 * `@itemframe/render` — turn a camera-independent model into pixels or DOM.
 *
 * The package splits rendering into three layers so the same model reaches both
 * a `CanvasRenderingContext2D` and a CSS 3D scene, and so everything below the
 * DOM boundary is testable in Node:
 *
 * ```
 * ModelIR --projectQuads--> DrawList --renderToSurface--> PixelSurface (software | canvas)
 *                                   `--buildCss3dScene--> DOM (matrix3d faces)
 * ```
 *
 * Typical use:
 *
 * ```ts
 * import { ItemRenderer, BitmapFont } from '@itemframe/render';
 *
 * const renderer = new ItemRenderer({ textures: reader, models: resolver });
 * const icon = renderer.createElement({ id: 'minecraft:diamond_sword', count: 1 });
 * document.body.append(icon.el);
 * ```
 */

// ---------------------------------------------------------------- surfaces
export { SoftwareSurface, surfaceFromRgba, surfaceImageFrom } from './surface/software.ts';
export { Canvas2DSurface } from './surface/canvas.ts';
export { affineForQuad, applyAffine, invertAffine } from './surface/types.ts';
export type {
  Affine,
  BlendMode,
  DrawImageOptions,
  PixelSurface,
  SourceRect,
  SurfaceImage,
} from './surface/types.ts';
export type { Canvas2DSurfaceOptions } from './surface/canvas.ts';

// ---------------------------------------------------------------- image codec
export { decodePng, encodePng } from './image/png.ts';
export type { PngImage } from './image/png.ts';

// ---------------------------------------------------------------- textures
export {
  TextureProvider,
  anyAnimated,
  frameAt,
  frameBlendAt,
  parseAnimationMeta,
} from './texture.ts';
export type {
  AnimationMeta,
  DecodedTexture,
  FrameBlend,
  RenderableTexture,
  TextureDecoder,
  TextureDiagnostic,
  TextureFrame,
  TextureProviderOptions,
  TextureSource,
} from './texture.ts';

// ---------------------------------------------------------------- pipeline
export { DEFAULT_VIEWPORT, cameraForContext, drawListTextureIds, projectQuads } from './pipeline.ts';
export type {
  Camera,
  DrawList,
  DrawListEntry,
  DrawTransform,
  ProjectOptions,
  Viewport,
} from './pipeline.ts';

// ---------------------------------------------------------------- banner tint
export {
  BANNER_BASE_TEXTURE,
  BANNER_DYE_COLORS,
  bannerTextureAlias,
} from './banner.ts';
export type { BannerColor, BannerTextureAlias } from './banner.ts';

// ---------------------------------------------------------------- backends
export { renderToSurface, textureLookupFromMap } from './backends/canvas.ts';
export type {
  RenderToSurfaceOptions,
  TextureLookup,
  TextureMap,
} from './backends/canvas.ts';
export {
  buildCss3dScene,
  clearCss3dCaches,
  matrix3dString,
  modelTransform,
  toCssRotation,
} from './backends/css3d.ts';
export type { Css3dFace, Css3dOptions, Css3dScene } from './backends/css3d.ts';

// ---------------------------------------------------------------- font
export {
  BITMAP_FONT_DEFAULTS,
  BitmapFont,
  DEFAULT_FONT_ID,
  FONT_ADVANCE,
  FONT_ASCII_START_ROW,
  FONT_CELL_SIZE,
  FONT_COLUMNS,
  FONT_SHADOW_COLOR,
  FONT_WHITE,
} from './font.ts';

// ---------------------------------------------------------------- icons
export { ItemRenderer } from './icons.ts';
export type {
  CreateIconOptions,
  IconElement,
  IconModelResolver,
  ItemRendererOptions,
  RenderBackend,
  RenderDiagnostic,
} from './icons.ts';

// ---------------------------------------------------------------- styles
export { STYLE_PREFIX, cls as styleClass, getStylePrefix } from './css.ts';
