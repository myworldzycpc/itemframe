/**
 * `@itemframe/model` — Minecraft model data in, camera-independent IR out.
 *
 * This package is pure logic: give it a {@link PackReader} and an
 * {@link ItemStack} and it produces a {@link ModelIR} that any backend can draw.
 * It never touches the DOM, never loads an image and never projects a point.
 *
 * ```ts
 * import { ModelResolver } from '@itemframe/model';
 *
 * const resolver = new ModelResolver({ reader });
 * const ir = await resolver.bakeItem({ id: 'minecraft:diamond_sword', count: 1 });
 * ```
 */

export {
  FACES,
  FACE_NORMALS,
  FACE_SHADE,
  type DisplayContext,
  type DisplayMatrix,
  type DisplayTransform,
  type Face,
  type ModelBounds,
  type ModelIR,
  type Quad,
  type QuadMaterial,
  type RawDisplay,
  type RawDisplayTransform,
  type RawElement,
  type RawElementRotation,
  type RawFace,
  type RawModel,
  type RawOverride,
  type ResolvedDisplay,
  type ResolvedModel,
  type TextureRef,
  type UvRect,
} from './types.ts';

export {
  DISPLAY_CONTEXTS,
  DISPLAY_DEFAULTS,
  IDENTITY_TRANSFORM,
  applyDisplay,
  displayMatrix,
  identityDisplay,
  mergeDisplay,
  resolveDisplay,
} from './display.ts';

export {
  bakeModel,
  collectLayers,
  defaultUV,
  faceUVs,
  modelCenter,
  quadNormal,
  resolveTextureReference,
  rotateNormal,
  rotatePoint,
  type BakeOptions,
} from './bake.ts';

export {
  DEFAULT_TINTS,
  LEGACY_ITEM_TINTS,
  legacyTintFor,
  parseTintSource,
  resolveTint,
  tintFromComponents,
  type TintContext,
  type TintSource,
} from './tint.ts';

export {
  evaluateModelDefinition,
  evaluateOverrides,
  normalizeModelId,
  readProperty,
  type ItemModelChoice,
  type ItemModelContext,
  type RawItemDefinition,
  type RawModelDefinitionNode,
} from './item-definition.ts';

export {
  blockModelFallbacks,
  blockstateModels,
  type RawBlockstate,
  type RawVariantModel,
} from './blockstate.ts';

export {
  ModelResolver,
  isDrawableModel,
  itemCacheKey,
  resolveItemModel,
  type ItemResolution,
  type ModelDiagnostic,
  type ModelResolverOptions,
  type ResolvedModelResult,
} from './resolve.ts';
