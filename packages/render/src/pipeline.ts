/**
 * Projection: `ModelIR` → `DrawList`.
 *
 * This is the split the package exists for. Everything camera-dependent —
 * display transforms, backface culling, painter sorting, gui lighting, tint
 * resolution — happens here, once, and both backends consume the result. The
 * Canvas backend turns `screen` corners into pixels; the CSS 3D backend feeds
 * the same quads' model-space `corners` through a `matrix3d` root transform.
 *
 * Projection is orthographic. Minecraft's item and GUI renders are orthographic
 * (there is no perspective divide in the vanilla block renderer), which is what
 * makes every quad's screen mapping an affine transform and lets both backends
 * avoid a depth buffer.
 *
 * Culling uses the rotation-moved normal (a face is hidden when it points away
 * from the camera), while shading uses the authored face direction — rotating an
 * element must never change how bright it is. Two small vanilla special cases
 * live here as well: front-lit `gui_light: "front"` models light from the viewer,
 * and per-colour banner faces are aliased to the shared base sheet plus dye tint
 * (see `banner.ts`).
 */

import {
  applyMat3,
  clamp,
  dot3,
  MODEL_SIZE,
  type Mat3,
  type Vec2,
  type Vec3,
} from '@itemframe/core';
import {
  FACE_NORMALS,
  FACE_SHADE,
  applyDisplay,
  displayMatrix,
  type DisplayContext,
  type ModelIR,
  type ResolvedDisplay,
  type TextureRef,
} from '@itemframe/model';
import { bannerTextureAlias } from './banner.ts';

/** Screen size the projection targets, in device pixels. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** The 16×16 icon the model is authored for. */
export const DEFAULT_VIEWPORT: Viewport = Object.freeze({ width: MODEL_SIZE, height: MODEL_SIZE });

/**
 * A camera: the display transform plus the projection.
 *
 * `matrix`/`scale`/`translation` are the vanilla `display` transform (see
 * `@itemframe/model`'s `displayMatrix`); `viewport` is the pixel box the 16-unit
 * model is projected into and `zoom` multiplies the projection so hosts can
 * render an enlarged preview. A host wanting a turntable preview composes its
 * own matrix here — the pipeline never assumes the GUI camera.
 */
export interface Camera {
  readonly matrix: Mat3;
  readonly scale: Vec3;
  readonly translation: Vec3;
  readonly viewport: Viewport;
  /** Extra scale on top of the display scale; defaults to 1. */
  readonly zoom?: number;
}

/** The display transform a CSS backend puts on its root element. */
export interface DrawTransform {
  readonly matrix: Mat3;
  readonly scale: Vec3;
  readonly translation: Vec3;
}

/** One quad (or flat sprite layer) ready to rasterise. */
export interface DrawListEntry {
  /** Stable identity: model index + face + texture, unique within one list. */
  readonly key: string;
  /** Projected corners in device pixels: `[top-left, bottom-left, bottom-right, top-right]`. */
  readonly screen: readonly [Vec2, Vec2, Vec2, Vec2];
  /** UVs per corner in texture units (`0..16`), same order as `screen`. */
  readonly uv: readonly [Vec2, Vec2, Vec2, Vec2];
  /**
   * Model-space corners (Y up, `0..16`). The CSS backend needs the unprojected
   * geometry because it applies the display transform as a `matrix3d` on its
   * root; the Canvas backend ignores this field.
   */
  readonly corners: readonly [Vec3, Vec3, Vec3, Vec3];
  readonly texture: TextureRef;
  /**
   * Multiplied into the texture; `1` means unshaded.
   *
   * Derived from the quad's **authored** model-space face direction
   * (`up`/`down`/`north`/…), never from its rotation-moved normal: rotating an
   * element moves geometry but must not turn a top face into a side face. See
   * `shadeFor` below.
   */
  readonly shade: number;
  /**
   * `0xRRGGBB` tint for this quad, or `null`.
   *
   * Usually the resolved `tintindex` colour; per-colour banner faces are
   * aliased to the shared base sheet and carry their dye colour here instead
   * (see {@link bannerTextureAlias}).
   */
  readonly tint: number | null;
  /** Average view-space Z; larger is closer to the camera. */
  readonly depth: number;
}

/** Everything a backend needs to draw one model. */
export interface DrawList {
  readonly kind: 'model' | 'flat';
  readonly viewport: Viewport;
  /** Device pixels per block unit (`min(viewport) * zoom`). */
  readonly projection: number;
  /** Display transform, already resolved; identity for flat sprites. */
  readonly transform: DrawTransform;
  readonly entries: readonly DrawListEntry[];
}

/** Options for {@link projectQuads}. */
export interface ProjectOptions {
  /** Resolved `display` map for the model (`resolveDisplay(ir.display)`). */
  readonly display: ResolvedDisplay;
  /** Which display context to project for. */
  readonly context: DisplayContext;
  /** Full camera override; when absent one is derived from `display`/`context`. */
  readonly camera?: Camera;
  /** Overrides `camera.viewport`; defaults to the camera's (16×16). */
  readonly viewport?: Viewport;
  /**
   * Tint lookup for `tintindex` quads. The model layer owns the `TintSource`
   * semantics; this package only needs the resolved `0xRRGGBB` values.
   */
  readonly tints?: readonly (number | null)[] | ((tintIndex: number) => number | null);
  /** Tint applied to every `flat` layer (builtin/generated sprites). */
  readonly flatTint?: number | null;
}

/**
 * Backface culling epsilon.
 *
 * The reference renderer used `normal.z > 1e-9`. Keeping the identical
 * threshold matters for edge-on faces: a quad rotated exactly 90° should be
 * culled rather than flicker between frames because of floating-point noise.
 */
const CULL_EPSILON = 1e-9;

/**
 * Minimum brightness for front-lit (`gui_light: "front"`) models.
 *
 * Side-lit models read the authored `FACE_SHADE` table, where `north`/`south`
 * are 0.4. Front-lit models (shields, banners) are lit from the camera instead,
 * so a face pointing at the viewer must be full-bright while silhouette faces
 * still get *some* shading — a flat 0.4 floor keeps the shape readable and
 * matches the darkest entry of the side-lit table.
 */
const FRONT_LIGHT_MIN = 0.4;

/**
 * The viewer direction expressed in model space.
 *
 * `camera.matrix` is a pure rotation (every matrix `displayMatrix` produces is
 * one, and a host-supplied `Camera` is documented as a rotation too), so its
 * transpose is its inverse. `transpose(M) · (0,0,1)` selects the third *row* of
 * `M`, i.e. the direction the camera looks from, expressed in model space.
 *
 * Rotating the light *into* the model — rather than rotating the geometry normal
 * *out* of it — is what makes the shade lookup below depend only on the quad's
 * authored `face` direction. An element rotation moves corners and normals; it
 * must not move the brightness.
 */
function modelSpaceLight(matrix: Mat3): Vec3 {
  return [matrix[2][0], matrix[2][1], matrix[2][2]];
}

/**
 * Brightness for one quad.
 *
 * Vanilla shades by the **model-space face direction** the author assigned
 * (`up`, `north`, …), not by that face's direction after `elements[].rotation`
 * or a blockstate rotation. Rotation moves geometry; the shade factor stays put.
 * `quad.normal` is the rotated direction and is only correct for culling, so the
 * lighting paths use `quad.face` (the unrotated direction) exclusively.
 *
 * - `flatShaded` quads and models with `shade: false` get `1`.
 * - Side-lit models use the authored `FACE_SHADE` table, keyed by `quad.face`.
 *   Deriving it here instead of trusting the baked `quad.shade` keeps the rule in
 *   one place: an IR produced by another baker with rotation-derived shades still
 *   renders with the vanilla values.
 * - Front-lit models dot the authored face normal with the viewer direction
 *   rotated into model space, which for an unrotated element is identical to the
 *   old view-space formula but no longer changes when the element is rotated.
 */
function shadeFor(ir: ModelIR, quad: ModelIR['quads'][number], camera: Camera): number {
  if (quad.flatShaded || !ir.shade) return 1;
  if (ir.guiLight === 'front') {
    const light = modelSpaceLight(camera.matrix);
    const towardsViewer = clamp(dot3(FACE_NORMALS[quad.face], light), 0, 1);
    return FRONT_LIGHT_MIN + (1 - FRONT_LIGHT_MIN) * towardsViewer;
  }
  return FACE_SHADE[quad.face];
}

/** Build the default camera for one display context. */
export function cameraForContext(
  display: ResolvedDisplay,
  context: DisplayContext,
  viewport: Viewport = DEFAULT_VIEWPORT,
): Camera {
  const { matrix, translation, scale } = displayMatrix(display, context);
  return { matrix, scale, translation, viewport, zoom: 1 };
}

/** Project one model-space point to screen pixels plus view-space depth. */
function projectPoint(point: Vec3, camera: Camera, viewport: Viewport, projection: number): Vec3 {
  const view = applyDisplay(point, camera.matrix, camera.scale, camera.translation);
  return [
    viewport.width / 2 + (view[0] / MODEL_SIZE) * projection,
    viewport.height / 2 - (view[1] / MODEL_SIZE) * projection,
    view[2] / MODEL_SIZE,
  ];
}

/** Resolve the tint for one quad from the options. */
function tintFor(quad: { readonly tintIndex: number | null }, options: ProjectOptions): number | null {
  if (quad.tintIndex === null) return null;
  const tints = options.tints;
  if (!tints) return null;
  const value = typeof tints === 'function' ? tints(quad.tintIndex) : tints[quad.tintIndex];
  return value === undefined ? null : value;
}

/**
 * Project a model into a {@link DrawList}.
 *
 * Deterministic: quads are emitted in model order and sorted with an explicit
 * element-index tiebreak, so repeated calls deep-equal and snapshot tests are
 * stable even if the JavaScript engine ever changed its sort stability.
 */
export function projectQuads(ir: ModelIR, options: ProjectOptions): DrawList {
  const camera = options.camera ?? cameraForContext(options.display, options.context);
  const viewport = options.viewport ?? camera.viewport;
  const projection = Math.min(viewport.width, viewport.height) * (camera.zoom ?? 1);

  if (ir.kind === 'flat') {
    const entries: DrawListEntry[] = ir.layers.map((layer, index) => ({
      key: `flat:${index}:${layer.id}`,
      // Flat sprites ignore the display camera entirely: a generated item
      // sprite fills the icon, exactly like the vanilla GUI does.
      screen: [
        [0, 0],
        [0, viewport.height],
        [viewport.width, viewport.height],
        [viewport.width, 0],
      ],
      uv: [
        [0, 0],
        [0, MODEL_SIZE],
        [MODEL_SIZE, MODEL_SIZE],
        [MODEL_SIZE, 0],
      ],
      corners: [
        [-MODEL_SIZE / 2, MODEL_SIZE / 2, 0],
        [-MODEL_SIZE / 2, -MODEL_SIZE / 2, 0],
        [MODEL_SIZE / 2, -MODEL_SIZE / 2, 0],
        [MODEL_SIZE / 2, MODEL_SIZE / 2, 0],
      ],
      texture: layer,
      shade: 1,
      tint: options.flatTint ?? null,
      // Layer 0 must be drawn first; the sort is ascending by depth.
      depth: index,
    }));
    return {
      kind: 'flat',
      viewport,
      projection,
      transform: { matrix: IDENTITY_MATRIX, scale: [1, 1, 1], translation: [0, 0, 0] },
      entries,
    };
  }

  const ordered: { entry: DrawListEntry; order: number }[] = [];
  ir.quads.forEach((quad, index) => {
    // Cull in view space: the baked normal is model-space, the camera matrix is
    // a pure rotation, so transforming the normal is enough (scale does not
    // change which side a face points to).
    const viewNormal = applyMat3(camera.matrix, quad.normal);
    if (viewNormal[2] <= CULL_EPSILON) return;

    const projected = quad.positions.map((point) =>
      projectPoint(point, camera, viewport, projection),
    ) as [Vec3, Vec3, Vec3, Vec3];
    const screen: [Vec2, Vec2, Vec2, Vec2] = [
      [projected[0][0], projected[0][1]],
      [projected[1][0], projected[1][1]],
      [projected[2][0], projected[2][1]],
      [projected[3][0], projected[3][1]],
    ];
    const depth =
      (projected[0][2] + projected[1][2] + projected[2][2] + projected[3][2]) / 4;

    // Vanilla banners ship one white base sheet and colourise it with the dye
    // colour, but the optional entity-model geometry references per-colour
    // texture paths. Alias those to the base sheet and carry the dye tint in the
    // draw list so all backends tint the same texels (see `banner.ts`).
    const banner = bannerTextureAlias(quad.texture.id);
    const texture: TextureRef = banner
      ? { id: banner.texture, animated: quad.texture.animated }
      : quad.texture;

    ordered.push({
      order: index,
      entry: {
        key: `${index}:${quad.face}:${texture.id}`,
        screen,
        uv: quad.uvs,
        corners: quad.positions,
        texture,
        shade: shadeFor(ir, quad, camera),
        tint: banner ? banner.tint : tintFor(quad, options),
        depth,
      },
    });
  });

  // Painter's algorithm: far first. Ties keep element order, which is how the
  // vanilla grass-block overlay stays on top of its own side faces.
  ordered.sort((a, b) => a.entry.depth - b.entry.depth || a.order - b.order);

  return {
    kind: 'model',
    viewport,
    projection,
    transform: { matrix: camera.matrix, scale: camera.scale, translation: camera.translation },
    entries: ordered.map((item) => item.entry),
  };
}

/** Distinct texture ids used by a draw list, in first-use order (for preloading). */
export function drawListTextureIds(drawList: DrawList): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of drawList.entries) {
    if (seen.has(entry.texture.id)) continue;
    seen.add(entry.texture.id);
    ids.push(entry.texture.id);
  }
  return ids;
}

/** Identity rotation reused by flat draw lists. */
const IDENTITY_MATRIX: Mat3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
