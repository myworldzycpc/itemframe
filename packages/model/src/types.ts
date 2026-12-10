/**
 * Model data types: the raw JSON we read, and the camera-independent IR we emit.
 *
 * The split matters. The original implementations baked `display.gui`, backface
 * culling and painter sorting into the geometry at load time, which made a model
 * unusable in any other display context and made the Canvas and CSS 3D backends
 * disagree. Here:
 *
 * - {@link RawModel} mirrors Mojang's JSON one-to-one (plus ItemFrame's tolerant
 *   extras), so nothing is lost on the way in.
 * - {@link ModelIR} holds **model-space** quads only: positions, UVs, normals,
 *   tint indices. No camera, no sorting, no culling.
 * - {@link DisplayContexts} is carried alongside and applied by the renderer.
 *
 * A renderer may therefore project the same IR for a GUI icon, a rotating hover
 * preview or an isometric block preview without re-parsing anything.
 */

import type { Mat3, Vec2, Vec3 } from '@itemframe/core';

/** The six axis-aligned faces of a model element. */
export type Face = 'down' | 'up' | 'north' | 'south' | 'west' | 'east';

/** Canonical face order. Geometry and tests depend on this order being stable. */
export const FACES: readonly Face[] = ['down', 'up', 'north', 'south', 'west', 'east'];

/** Outward normal of each face in model space (Y up, +Z towards the viewer). */
export const FACE_NORMALS: Readonly<Record<Face, Vec3>> = Object.freeze({
  down: [0, -1, 0],
  up: [0, 1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
});

/**
 * Directional shading for side-lit (`gui_light: side`) models.
 *
 * These are *not* the world rendering values. Minecraft's inventory item light
 * comes from the upper left, so screen-left faces (`east`) are brighter than
 * screen-right ones (`north`); vanilla item icons confirm it. Both original
 * sites used these numbers, and matching them is what makes an icon look "right".
 */
export const FACE_SHADE: Readonly<Record<Face, number>> = Object.freeze({
  up: 1,
  down: 0.4,
  north: 0.4,
  south: 0.4,
  east: 0.7,
  west: 0.7,
});

/** UV rectangle in texture units (`0..16` spans the whole texture). */
export type UvRect = readonly [number, number, number, number];

/** One face of one element, as authored. */
export interface RawFace {
  /** `[u1, v1, u2, v2]` in 0..16 units. Defaults to the element's own footprint. */
  readonly uv?: UvRect;
  /** `#variable` or a direct texture id. */
  readonly texture: string;
  /** Skip this face when the neighbouring block face is opaque. Irrelevant for items. */
  readonly cullface?: Face;
  /** Rotation of the texture in 90° steps. */
  readonly rotation?: number;
  /** Tint slot, or absent for untinted geometry. */
  readonly tintindex?: number;
}

/** Rotation of a whole element about an axis through `origin`. */
export interface RawElementRotation {
  readonly origin?: Vec3;
  readonly axis: 'x' | 'y' | 'z';
  /** Degrees, counter-clockwise looking down the axis. */
  readonly angle: number;
  /**
   * When true the element keeps its apparent size after rotation.
   *
   * Vanilla uses this on angled geometry. ItemFrame records the flag on the IR
   * but does not yet apply the compensation; see `docs/en/limitations.md`.
   */
  readonly rescale?: boolean;
}

/** A cuboid in model space. */
export interface RawElement {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly rotation?: RawElementRotation;
  /** Per-element `shade` override (rare; used to flatten flat-shaded models). */
  readonly shade?: boolean;
  readonly faces: Partial<Record<Face, RawFace>>;
}

/** `display` transform for one context. All fields optional; parent values apply. */
export interface RawDisplayTransform {
  readonly rotation?: Vec3;
  readonly translation?: Vec3;
  readonly scale?: Vec3;
}

/** Map of display context (`gui`, `ground`, `firstperson_righthand`, ...) to transform. */
export type RawDisplay = Readonly<Record<string, RawDisplayTransform>>;

/** Legacy item model override predicate. */
export interface RawOverride {
  readonly predicate: Readonly<Record<string, number>>;
  readonly model?: string;
}

/**
 * A model file.
 *
 * `builtin/generated` and `builtin/entity` are real parents used by vanilla; the
 * former means "build a flat sprite from `layer0..N`", the latter means "render
 * an entity"; ItemFrame handles the first and falls back on a sprite for the
 * second (see {@link ModelIR.builtin}).
 */
export interface RawModel {
  readonly parent?: string;
  readonly ambientocclusion?: boolean;
  readonly gui_light?: 'front' | 'side';
  readonly textures?: Readonly<Record<string, string | { sprite?: string }>>;
  readonly elements?: readonly RawElement[];
  readonly display?: RawDisplay;
  /** Model-level shade flag; defaults to `true`. */
  readonly shade?: boolean;
  readonly overrides?: readonly RawOverride[];
  /** Present when the model is a builtin; set by the resolver. */
  readonly builtin?: 'generated' | 'entity' | 'missing';
}

/** A texture reference: resource id without the `.png` extension. */
export interface TextureRef {
  /** `minecraft:block/stone` style id. */
  readonly id: string;
  /** True when the texture is animated (`*.png.mcmeta` with `animation`). */
  readonly animated?: boolean;
}

/** How a quad should be blended. A hint; the renderer may refine it from alpha. */
export type QuadMaterial = 'opaque' | 'cutout' | 'translucent';

/**
 * One renderable quad in model space.
 *
 * Corner order is **[top-left, bottom-left, bottom-right, top-right] as seen from
 * outside the model**, matching vanilla's baked quads and the UV order of the
 * source face. Renderers may assume that winding.
 */
export interface Quad {
  /** Model-space corners, winding as described above. */
  readonly positions: readonly [Vec3, Vec3, Vec3, Vec3];
  /** Texture-space coordinates per corner, in `0..16` units. */
  readonly uvs: readonly [Vec2, Vec2, Vec2, Vec2];
  /** Outward normal, already rotated with the element. */
  readonly normal: Vec3;
  readonly texture: TextureRef;
  /** Tint slot, or `null` when the face is not tinted. */
  readonly tintIndex: number | null;
  /** Directional brightness for side-lit models, in `(0, 1]`. */
  readonly shade: number;
  /** Adjacent-block face this quad hides behind, when known. */
  readonly cullface: Face | null;
  readonly material: QuadMaterial;
  /** Source element index, for debugging and picking. */
  readonly element: number;
  /** Which block face this quad came from. */
  readonly face: Face;
  /** Element-level `shade: false`; forces uniform brightness. */
  readonly flatShaded: boolean;
}

/** Bounding box of the baked geometry in model space. */
export interface ModelBounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Which display context an icon is rendered for. */
export type DisplayContext =
  | 'gui'
  | 'ground'
  | 'fixed'
  | 'head'
  | 'thirdperson_righthand'
  | 'thirdperson_lefthand'
  | 'firstperson_righthand'
  | 'firstperson_lefthand';

/**
 * Camera-independent model output.
 *
 * Everything here can be cached and reused across contexts, renderers and
 * instances. It deliberately contains no projection, no sorting and no culling.
 */
export interface ModelIR {
  /** `model` for element geometry, `flat` for generated sprites. */
  readonly kind: 'model' | 'flat';
  readonly quads: readonly Quad[];
  /** Sprite layers for `kind === 'flat'`, bottom first. */
  readonly layers: readonly TextureRef[];
  readonly display: RawDisplay;
  /** `front` means "light from the viewer", `side` the directional GUI light. */
  readonly guiLight: 'front' | 'side';
  /** Model-level shade flag. */
  readonly shade: boolean;
  /** Resolved texture variable map, kept for diagnostics. */
  readonly textures: Readonly<Record<string, string>>;
  /** Id of the model this IR was baked from. */
  readonly source: string;
  /** True when the source was a builtin parent we had to approximate. */
  readonly builtin: boolean;
  readonly bounds: ModelBounds | null;
}

/** Normalised display transform; every field is filled in. */
export interface DisplayTransform {
  readonly rotation: Vec3;
  readonly translation: Vec3;
  readonly scale: Vec3;
}

/** Fully normalised display map. */
export type ResolvedDisplay = Readonly<Record<DisplayContext, DisplayTransform>>;

/** A rotation matrix ready for projection, plus the translation to apply after. */
export interface DisplayMatrix {
  readonly matrix: Mat3;
  readonly translation: Vec3;
  readonly scale: Vec3;
}

/** A model with its parent chain flattened. */
export interface ResolvedModel {
  readonly id: string;
  readonly textures: Readonly<Record<string, string>>;
  readonly elements: readonly RawElement[] | null;
  readonly display: RawDisplay;
  readonly guiLight: 'front' | 'side';
  readonly shade: boolean;
  readonly ambientOcclusion: boolean;
  readonly builtin: boolean;
  /** `overrides` from this model or its parents, child first. */
  readonly overrides: readonly RawOverride[];
}
