/**
 * Model baking: raw elements → camera-independent quads.
 *
 * This is the module the whole rendering story hinges on, and the one the two
 * original implementations got subtly wrong by folding the camera into it. The
 * rules encoded here:
 *
 * 1. **Face geometry is authored, not derived from the camera.** Each face has a
 *    fixed corner order — top-left, bottom-left, bottom-right, top-right as seen
 *    from outside — and a fixed outward normal.
 * 2. **UVs stay in texture space** (`0..16` units), never pixels. A renderer
 *    scales by the texture's real frame size, so 16×16 and 64×64 textures behave
 *    identically.
 * 3. **Face rotation rotates the corner→UV assignment**, not the geometry.
 * 4. **Element rotation rotates both corners and normal**, so shading follows.
 * 5. **No culling, no sorting, no projection.** Those are per-frame decisions.
 */

import { boundsOf, type Vec2, type Vec3 } from '@itemframe/core';
import {
  isIdentityTransform,
  transformNormal,
  transformPoint,
  type ItemModelTransform,
} from './transform.ts';
import {
  FACES,
  FACE_NORMALS,
  FACE_SHADE,
  type Face,
  type ModelIR,
  type Quad,
  type QuadMaterial,
  type RawElement,
  type RawElementRotation,
  type RawFace,
  type ResolvedModel,
  type TextureRef,
  type UvRect,
} from './types.ts';

/**
 * Corner positions per face for the box `from → to`.
 *
 * Order is the one every other constant in this file assumes:
 * `[top-left, bottom-left, bottom-right, top-right]` viewed from outside.
 */
const FACE_CORNERS: Readonly<
  Record<Face, (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => Vec3[]>
> = Object.freeze({
  up: (x0, _y0, z0, x1, y1, z1) => [
    [x0, y1, z0],
    [x0, y1, z1],
    [x1, y1, z1],
    [x1, y1, z0],
  ],
  down: (x0, y0, z0, x1, _y1, z1) => [
    [x0, y0, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y0, z0],
  ],
  north: (x0, y0, z0, x1, y1, _z1) => [
    [x1, y1, z0],
    [x1, y0, z0],
    [x0, y0, z0],
    [x0, y1, z0],
  ],
  south: (x0, y0, z0, x1, y1, z1) => [
    [x0, y1, z1],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
  ],
  east: (x0, y0, z0, x1, y1, z1) => [
    [x1, y1, z1],
    [x1, y0, z1],
    [x1, y0, z0],
    [x1, y1, z0],
  ],
  west: (x0, y0, z0, _x1, y1, z1) => [
    [x0, y1, z0],
    [x0, y0, z0],
    [x0, y0, z1],
    [x0, y1, z1],
  ],
});

/**
 * Default UV for a face that does not declare one: project the element onto the
 * plane perpendicular to the face. A full 0..16 cube therefore maps to `0..16`.
 */
export function defaultUV(face: Face, from: Vec3, to: Vec3): UvRect {
  const [x0, y0, z0] = from;
  const [x1, y1, z1] = to;
  switch (face) {
    case 'up':
    case 'down':
      return [x0, z0, x1, z1];
    case 'north':
    case 'south':
      return [x0, 16 - y1, x1, 16 - y0];
    case 'east':
    case 'west':
      return [z0, 16 - y1, z1, 16 - y0];
  }
}

/**
 * UV corners in the same order as {@link FACE_CORNERS}.
 * `rotation` is in 90° steps and rotates which corner gets which UV.
 */
export function faceUVs(face: RawFace, direction: Face, from: Vec3, to: Vec3): [Vec2, Vec2, Vec2, Vec2] {
  const [u1, v1, u2, v2] = face.uv ?? defaultUV(direction, from, to);
  const base: [Vec2, Vec2, Vec2, Vec2] = [
    [u1, v1],
    [u1, v2],
    [u2, v2],
    [u2, v1],
  ];
  const steps = (((Math.round((face.rotation ?? 0) / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
  if (steps === 0) return base;
  const rotated: [Vec2, Vec2, Vec2, Vec2] = [base[0], base[0], base[0], base[0]];
  for (let i = 0; i < 4; i++) rotated[i] = base[(i + steps) % 4];
  return rotated;
}

/** Rotate a point about the element's origin, right-handed about `axis`. */
export function rotatePoint(point: Vec3, rotation: RawElementRotation | undefined): Vec3 {
  if (!rotation) return point;
  const origin = rotation.origin ?? [8, 8, 8];
  const angle = ((rotation.angle ?? 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let x = point[0] - origin[0];
  let y = point[1] - origin[1];
  let z = point[2] - origin[2];
  switch (rotation.axis) {
    case 'x':
      [y, z] = [y * cos - z * sin, y * sin + z * cos];
      break;
    case 'y':
      [x, z] = [x * cos + z * sin, -x * sin + z * cos];
      break;
    case 'z':
      [x, y] = [x * cos - y * sin, x * sin + y * cos];
      break;
  }
  return [x + origin[0], y + origin[1], z + origin[2]];
}

/** Rotate a direction vector (no translation) — used for normals. */
export function rotateNormal(normal: Vec3, rotation: RawElementRotation | undefined): Vec3 {
  if (!rotation) return normal;
  const angle = ((rotation.angle ?? 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let [x, y, z] = normal;
  switch (rotation.axis) {
    case 'x':
      [y, z] = [y * cos - z * sin, y * sin + z * cos];
      break;
    case 'y':
      [x, z] = [x * cos + z * sin, -x * sin + z * cos];
      break;
    case 'z':
      [x, y] = [x * cos - y * sin, x * sin + y * cos];
      break;
  }
  return [x, y, z];
}

/**
 * Resolve a face's `texture` field to a concrete texture id.
 *
 * `#variable` entries are followed through the model's texture map (itself
 * allowed to chain); a direct id is taken as-is. Unresolvable references return
 * `null` so the caller can report a diagnostic instead of rendering noise.
 */
export function resolveTextureReference(
  textures: Readonly<Record<string, string>>,
  reference: string,
  depth = 0,
): string | null {
  if (depth > 32) return null;
  if (typeof reference !== 'string' || reference.length === 0) return null;
  if (!reference.startsWith('#')) return reference;
  const next = textures[reference.slice(1)];
  if (next === undefined) return null;
  return resolveTextureReference(textures, next, depth + 1);
}

/** Options for {@link bakeModel}. */
export interface BakeOptions {
  /**
   * Material hint for every quad. Defaults to `cutout` because item textures are
   * overwhelmingly cutout; the renderer refines it from the texture's alpha.
   */
  readonly material?: QuadMaterial;
  /** Skip faces whose texture cannot be resolved (default `true`). */
  readonly skipMissingTextures?: boolean;
  /** Called for each unresolvable texture reference. */
  readonly onMissingTexture?: (reference: string, modelId: string) => void;
  /** Mark textures as animated so renderers can schedule updates up front. */
  readonly isAnimated?: (textureId: string) => boolean;
  /**
   * Model-space transform from the item model definition (`transformation`).
   *
   * Applied to every baked vertex and normal after element rotation — the bed item
   * is a `composite` whose foot half is translated one block, so without this the
   * two halves overlap.
   */
  readonly transformation?: ItemModelTransform | null;
  /**
   * Token substitutions for base-model texture ids.
   *
   * The entity-model overlay ships one geometry per `minecraft:special` kind with a
   * `\u0000texture\u0000` token in its texture ids; the item definition supplies the
   * actual texture (`copper` for a chest, `shulker_white` for a shulker box, …).
   */
  readonly textureSubstitutions?: Readonly<Record<string, string>>;
}

/**
 * Bake a resolved model into {@link ModelIR}.
 *
 * Deterministic: the quad order is element order then {@link FACES} order, which
 * keeps snapshots stable and lets a renderer's painter sort be stable too.
 */
export function bakeModel(model: ResolvedModel, options: BakeOptions = {}): ModelIR {
  const material = options.material ?? 'cutout';
  const skipMissing = options.skipMissingTextures ?? true;
  const animatedOf = options.isAnimated;
  const substitutions = options.textureSubstitutions;
  /** Fill in the overlay's texture token, if the model has one. */
  const substitute = (textureId: string | null): string | null => {
    if (textureId === null || !substitutions) return textureId;
    let result = textureId;
    for (const [token, value] of Object.entries(substitutions)) {
      if (result.includes(token)) result = result.split(token).join(value);
    }
    return result;
  };

  const layers = collectLayers(model.textures).map<TextureRef>((id) => ({
    id,
    animated: animatedOf?.(id) ?? false,
  }));

  if (!model.elements || model.elements.length === 0) {
    return {
      kind: 'flat',
      quads: [],
      layers,
      display: model.display,
      guiLight: model.guiLight,
      shade: model.shade,
      textures: model.textures,
      source: model.id,
      builtin: model.builtin,
      bounds: null,
    };
  }

  const transform = options.transformation ?? null;
  const applyTransform = !isIdentityTransform(transform);
  const quads: Quad[] = [];
  const points: Vec3[] = [];

  model.elements.forEach((element, elementIndex) => {
    const [x0, y0, z0] = element.from;
    const [x1, y1, z1] = element.to;
    const rotation = element.rotation;
    const flatShaded = element.shade === false || !model.shade;

    for (const face of FACES) {
      const definition = element.faces[face];
      if (!definition) continue;

      const textureId = substitute(resolveTextureReference(model.textures, definition.texture));
      if (!textureId) {
        options.onMissingTexture?.(definition.texture, model.id);
        if (skipMissing) continue;
      }

      const corners = FACE_CORNERS[face](x0, y0, z0, x1, y1, z1);
      let screenOrder = corners.map((corner) => rotatePoint(corner, rotation));
      let normal = rotateNormal(FACE_NORMALS[face], rotation);
      if (applyTransform && transform) {
        screenOrder = screenOrder.map((point) => transformPoint(transform, point));
        normal = transformNormal(transform, normal);
      }
      const uvs = faceUVs(definition, face, element.from, element.to);

      for (const point of screenOrder) points.push(point);

      quads.push({
        positions: [screenOrder[0], screenOrder[1], screenOrder[2], screenOrder[3]],
        uvs,
        normal,
        texture: { id: textureId ?? 'minecraft:missingno', animated: animatedOf?.(textureId ?? '') ?? false },
        tintIndex: definition.tintindex !== undefined && definition.tintindex >= 0 ? definition.tintindex : null,
        shade: flatShaded ? 1 : FACE_SHADE[face],
        cullface: definition.cullface ?? null,
        material,
        element: elementIndex,
        face,
        flatShaded,
      });
    }
  });

  return {
    kind: 'model',
    quads,
    layers,
    display: model.display,
    guiLight: model.guiLight,
    shade: model.shade,
    textures: model.textures,
    source: model.id,
    builtin: model.builtin,
    bounds: boundsOf(points),
  };
}

/**
 * Collect `layer0..layerN` textures in numeric order.
 *
 * Sorting numerically matters: `layer10` must come after `layer9`, which a
 * lexicographic sort would break.
 */
export function collectLayers(textures: Readonly<Record<string, string>>): string[] {
  const keys = Object.keys(textures).filter((key) => /^layer\d+$/.test(key));
  keys.sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
  const out: string[] = [];
  for (const key of keys) {
    const resolved = resolveTextureReference(textures, `#${key}`);
    if (resolved && !out.includes(resolved)) out.push(resolved);
  }
  return out;
}

/** A quad's outward normal after the display transform — used for culling. */
export function quadNormal(quad: Quad): Vec3 {
  return quad.normal;
}

/** Convenience: element-space extent of a model, for camera framing. */
export function modelCenter(ir: ModelIR): Vec3 {
  if (!ir.bounds) return [8, 8, 8];
  return [
    (ir.bounds.min[0] + ir.bounds.max[0]) / 2,
    (ir.bounds.min[1] + ir.bounds.max[1]) / 2,
    (ir.bounds.min[2] + ir.bounds.max[2]) / 2,
  ];
}
