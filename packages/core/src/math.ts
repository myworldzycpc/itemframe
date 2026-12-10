/**
 * Small 3D maths used by the model baker and both render backends.
 *
 * The conventions match Minecraft's model space:
 *
 * - right-handed, **Y up**, Z towards the viewer for models;
 * - model coordinates run `0..16` per block, so 1 model unit is 1/16 block;
 * - rotations inside models are applied about an `origin`, right-handed around
 *   the named axis.
 *
 * CSS 3D uses **Y down**, so the CSS backend flips Y at the boundary rather than
 * duplicating maths (see `@itemframe/render`).
 */

/** Immutable 3-component vector. */
export type Vec3 = readonly [number, number, number];
/** Immutable 2-component vector. */
export type Vec2 = readonly [number, number];

export const VEC3_ZERO: Vec3 = [0, 0, 0];

export const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale3 = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const mul3 = (a: Vec3, b: Vec3): Vec3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
export const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length3 = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const normalize3 = (a: Vec3): Vec3 => {
  const len = length3(a) || 1;
  return [a[0] / len, a[1] / len, a[2] / len];
};
export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Row-major 3x3 matrix. `m[row][column]`. */
export type Mat3 = readonly [Vec3, Vec3, Vec3];

export const MAT3_IDENTITY: Mat3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** `a * b`, i.e. apply `b` first, then `a`. */
export function multiplyMat3(a: Mat3, b: Mat3): Mat3 {
  const out: number[][] = [];
  for (let r = 0; r < 3; r++) {
    const row: number[] = [];
    for (let c = 0; c < 3; c++) {
      row.push(a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c]);
    }
    out.push(row);
  }
  return out as unknown as Mat3;
}

/** Transform a vector by a 3x3 matrix (no translation). */
export function applyMat3(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

/**
 * Compose Minecraft's `display` rotation from Euler angles in degrees.
 *
 * Vanilla applies `Rx * Ry * Rz` (see `Transformation` in the client), which is
 * the order the GUI icons were authored for. Getting this order wrong flips
 * every sword in the game, so it lives here as a single shared helper.
 */
export function eulerToMat3(rotation: Vec3): Mat3 {
  const rx = (rotation[0] * Math.PI) / 180;
  const ry = (rotation[1] * Math.PI) / 180;
  const rz = (rotation[2] * Math.PI) / 180;

  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);

  return [
    [cy * cz, -cy * sz, sy],
    [sx * sy * cz + cx * sz, -sx * sy * sz + cx * cz, -sx * cy],
    [-cx * sy * cz + sx * sz, cx * sy * sz + sx * cz, cx * cy],
  ];
}

/** Axis-aligned box in model space. */
export interface Aabb {
  readonly min: Vec3;
  readonly max: Vec3;
}

/** Smallest box enclosing every point. Returns `null` for an empty list. */
export function boundsOf(points: readonly Vec3[]): { min: Vec3; max: Vec3 } | null {
  if (points.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let i = 0; i < 3; i++) {
      if (p[i] < min[i]) min[i] = p[i];
      if (p[i] > max[i]) max[i] = p[i];
    }
  }
  return { min, max };
}

/** Clamp `value` into `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Linear interpolation. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Round to a fixed number of decimals; keeps snapshot tests stable. */
export function round(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
