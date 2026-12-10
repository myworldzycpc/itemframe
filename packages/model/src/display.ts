/**
 * `display` transforms.
 *
 * Vanilla defines a default transform per context and lets models override
 * individual fields, inheriting the rest through the `parent` chain. Merging
 * happens *per field*, which is why a model can set only `scale` and still get
 * the standard GUI rotation.
 *
 * The defaults below are the ones the vanilla client ships (`ModelBakery` /
 * `BlockModel`). They are the reason a sword appears at 45° in the inventory
 * without any model saying so.
 */

import { MAT3_IDENTITY, eulerToMat3, type Mat3, type Vec3 } from '@itemframe/core';
import {
  type DisplayContext,
  type DisplayMatrix,
  type DisplayTransform,
  type RawDisplay,
  type RawDisplayTransform,
  type ResolvedDisplay,
} from './types.ts';

/** The contexts ItemFrame renders. */
export const DISPLAY_CONTEXTS: readonly DisplayContext[] = [
  'gui',
  'ground',
  'fixed',
  'head',
  'thirdperson_righthand',
  'thirdperson_lefthand',
  'firstperson_righthand',
  'firstperson_lefthand',
];

const IDENTITY_TRANSFORM: DisplayTransform = Object.freeze({
  rotation: [0, 0, 0] as Vec3,
  translation: [0, 0, 0] as Vec3,
  scale: [1, 1, 1] as Vec3,
});

/**
 * Vanilla per-context defaults.
 *
 * Only `gui` and the first/third person contexts differ from identity in
 * practice, but all eight are listed so `resolveDisplay` never guesses.
 */
export const DISPLAY_DEFAULTS: Readonly<Record<DisplayContext, DisplayTransform>> = Object.freeze({
  gui: { rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] },
  ground: { rotation: [0, 0, 0], translation: [0, 3, 0], scale: [0.25, 0.25, 0.25] },
  fixed: { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] },
  head: { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] },
  thirdperson_righthand: {
    rotation: [0, 75, 45],
    translation: [0, 2.5, 0],
    scale: [0.375, 0.375, 0.375],
  },
  thirdperson_lefthand: {
    rotation: [0, 75, 45],
    translation: [0, 2.5, 0],
    scale: [0.375, 0.375, 0.375],
  },
  firstperson_righthand: { rotation: [0, 45, 0], translation: [0, 0, 0], scale: [0.4, 0.4, 0.4] },
  firstperson_lefthand: { rotation: [0, 45, 0], translation: [0, 0, 0], scale: [0.4, 0.4, 0.4] },
});

/**
 * Merge a `display` block onto a base one, field by field.
 *
 * Unknown contexts are preserved: mods invent contexts and a host may render
 * them, so dropping them would be a silent data loss.
 */
export function mergeDisplay(base: RawDisplay, override: RawDisplay | undefined): RawDisplay {
  if (!override) return base;
  const out: Record<string, RawDisplayTransform> = { ...base };
  for (const [context, transform] of Object.entries(override)) {
    const previous = out[context] ?? {};
    out[context] = {
      rotation: transform.rotation ?? previous.rotation,
      translation: transform.translation ?? previous.translation,
      scale: transform.scale ?? previous.scale,
    };
  }
  return out;
}

/**
 * Fill in defaults for every known context.
 *
 * A model rarely states all eight contexts; assuming identity for the unstated
 * ones would make held items render at the wrong size, so the vanilla defaults
 * are applied first.
 */
export function resolveDisplay(display: RawDisplay): ResolvedDisplay {
  const out = {} as Record<DisplayContext, DisplayTransform>;
  for (const context of DISPLAY_CONTEXTS) {
    const base = DISPLAY_DEFAULTS[context] ?? IDENTITY_TRANSFORM;
    const override = display[context];
    out[context] = override
      ? {
          rotation: override.rotation ?? base.rotation,
          translation: override.translation ?? base.translation,
          scale: override.scale ?? base.scale,
        }
      : base;
  }
  return out;
}

/**
 * The matrix a renderer applies to model-space points for one context.
 *
 * Returns `R * S` and the translation in model units, so a renderer only needs
 * to normalize by 16 and flip Y as appropriate. Keeping the composition here
 * means Canvas and CSS 3D cannot disagree about it.
 */
export function displayMatrix(
  display: ResolvedDisplay,
  context: DisplayContext,
): DisplayMatrix {
  const transform = display[context] ?? IDENTITY_TRANSFORM;
  const rotation = eulerToMat3(transform.rotation);
  return { matrix: rotation, translation: transform.translation, scale: transform.scale };
}

/** Apply the display transform to a model-space point, returning model units. */
export function applyDisplay(
  point: Vec3,
  matrix: Mat3,
  scale: Vec3,
  translation: Vec3,
): Vec3 {
  // Order matches vanilla `Transformation`: translate(-0.5), scale, rotate, translate(+0.5 + t/16).
  // Expressed relative to the model centre so callers never subtract 8 themselves.
  const x = point[0] - 8;
  const y = point[1] - 8;
  const z = point[2] - 8;
  const sx = x * scale[0];
  const sy = y * scale[1];
  const sz = z * scale[2];
  const rx = matrix[0][0] * sx + matrix[0][1] * sy + matrix[0][2] * sz;
  const ry = matrix[1][0] * sx + matrix[1][1] * sy + matrix[1][2] * sz;
  const rz = matrix[2][0] * sx + matrix[2][1] * sy + matrix[2][2] * sz;
  return [rx + translation[0], ry + translation[1], rz + translation[2]];
}

/** Identity display map, useful as a default in tests. */
export function identityDisplay(): ResolvedDisplay {
  const out = {} as Record<DisplayContext, DisplayTransform>;
  for (const context of DISPLAY_CONTEXTS) out[context] = IDENTITY_TRANSFORM;
  return out;
}

/** Expose the identity constant for callers that need a shared reference. */
export { IDENTITY_TRANSFORM, MAT3_IDENTITY };
