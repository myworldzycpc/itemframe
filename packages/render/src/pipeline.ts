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
 */

import { applyMat3, MODEL_SIZE, type Mat3, type Vec2, type Vec3 } from '@itemframe/core';
import {
  applyDisplay,
  displayMatrix,
  type DisplayContext,
  type ModelIR,
  type ResolvedDisplay,
  type TextureRef,
} from '@itemframe/model';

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
  /** Multiplied into the texture; `1` means unshaded. */
  readonly shade: number;
  /** `0xRRGGBB` tint for this quad, or `null`. */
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
 * Brightness for one quad.
 *
 * Side-lit models use the baked directional table. Front-lit models derive the
 * brightness from the *view-space* normal, which is the whole point of the flag:
 * a shield's front plate faces the camera and must be bright even though the
 * side-lit table would give every cardinal direction 0.4-1.0 by world direction.
 */
function shadeFor(ir: ModelIR, quad: ModelIR['quads'][number], viewNormal: Vec3): number {
  if (quad.flatShaded || !ir.shade) return 1;
  if (ir.guiLight === 'front') {
    const towardsViewer = Math.max(0, Math.min(1, viewNormal[2]));
    return FRONT_LIGHT_MIN + (1 - FRONT_LIGHT_MIN) * towardsViewer;
  }
  return quad.shade;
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

    ordered.push({
      order: index,
      entry: {
        key: `${index}:${quad.face}:${quad.texture.id}`,
        screen,
        uv: quad.uvs,
        corners: quad.positions,
        texture: quad.texture,
        shade: shadeFor(ir, quad, viewNormal),
        tint: tintFor(quad, options),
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
