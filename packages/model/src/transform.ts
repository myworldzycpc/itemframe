/**
 * Item-model `transformation` support.
 *
 * A modern item model definition may attach a `transformation` to a node:
 *
 * ```json
 * { "type": "minecraft:model", "model": "minecraft:block/white_bed_foot",
 *   "transformation": { "translation": [0, 0, 1] } }
 * ```
 *
 * The bed is the canonical case: the item is a `composite` of the head and the foot
 * block model, and the foot is translated one block along Z. Ignoring the field
 * draws both halves on top of each other.
 *
 * Two spellings exist, matching the wiki (`物品模型映射` → `transformation`, which
 * links to the display-entity transformation):
 *
 * 1. **16 floats, row-major.** A 4×4 matrix; the 13th–15th values (the translation
 *    row/column depending on convention) have no effect and the 16th divides the
 *    first twelve values. Item-model matrices are therefore linear-only.
 * 2. **Decomposed** (`right_rotation`, `scale`, `left_rotation`, `translation`).
 *    The effective matrix is `T · R_left · S · R_right`; rotations are quaternions
 *    (`[x, y, z, w]`) or `{ angle, axis }`, and a non-unit quaternion additionally
 *    scales the model by `|q|²`. Translations are in **blocks**, so they are
 *    multiplied by 16 to land in model units.
 *
 * This module only parses and composes; {@link bakeModel} applies the result.
 */

import type { Vec3 } from '@itemframe/core';

/** A parsed item-model transformation: 3×3 linear part plus a model-space offset. */
export interface ItemModelTransform {
  /** Row-major 3×3 matrix applied to every vertex. */
  readonly matrix: readonly [number, number, number, number, number, number, number, number, number];
  /** Offset in model units (blocks × 16). */
  readonly translation: Vec3;
}

/** The raw JSON shape, left loose because both spellings share one field. */
export interface RawTransformation {
  readonly matrix?: readonly unknown[];
  readonly right_rotation?: unknown;
  readonly scale?: readonly unknown[];
  readonly left_rotation?: unknown;
  readonly translation?: readonly unknown[];
}

const IDENTITY: readonly [number, number, number, number, number, number, number, number, number] = [
  1, 0, 0, 0, 1, 0, 0, 0, 1,
];

function numberAt(list: readonly unknown[] | undefined, index: number): number {
  const value = list?.[index];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Multiply two row-major 3×3 matrices. */
function multiply(
  a: readonly [number, number, number, number, number, number, number, number, number],
  b: readonly [number, number, number, number, number, number, number, number, number],
): [number, number, number, number, number, number, number, number, number] {
  const out = new Array<number>(9);
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      out[row * 3 + column] =
        (a[row * 3] ?? 0) * (b[column] ?? 0) +
        (a[row * 3 + 1] ?? 0) * (b[3 + column] ?? 0) +
        (a[row * 3 + 2] ?? 0) * (b[6 + column] ?? 0);
    }
  }
  return out as [number, number, number, number, number, number, number, number, number];
}

/** Quaternion (`[x, y, z, w]`) → row-major rotation matrix, plus the |q|² scale. */
function fromQuaternion(value: unknown): { matrix: ReturnType<typeof multiply>; scale: number } | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const [x, y, z, w] = value.map((entry) => (typeof entry === 'number' ? entry : 0)) as [
    number,
    number,
    number,
    number,
  ];
  const lengthSquared = x * x + y * y + z * z + w * w;
  if (lengthSquared === 0) return { matrix: [...IDENTITY], scale: 1 };
  const length = Math.sqrt(lengthSquared);
  const nx = x / length;
  const ny = y / length;
  const nz = z / length;
  const nw = w / length;
  return {
    matrix: [
      1 - 2 * (ny * ny + nz * nz),
      2 * (nx * ny - nw * nz),
      2 * (nx * nz + nw * ny),
      2 * (nx * ny + nw * nz),
      1 - 2 * (nx * nx + nz * nz),
      2 * (ny * nz - nw * nx),
      2 * (nx * nz - nw * ny),
      2 * (ny * nz + nw * nx),
      1 - 2 * (nx * nx + ny * ny),
    ],
    // Vanilla multiplies the whole model by |q|² for a non-unit quaternion.
    scale: lengthSquared,
  };
}

/** Axis-angle (`{ angle × axis }`) → rotation matrix; the axis is normalised first. */
function fromAxisAngle(value: unknown): { matrix: ReturnType<typeof multiply>; scale: number } | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as { angle?: unknown; axis?: unknown };
  const angle = typeof record.angle === 'number' ? record.angle : 0;
  const axis = Array.isArray(record.axis) ? record.axis : [];
  const ax = numberAt(axis, 0);
  const ay = numberAt(axis, 1);
  const az = numberAt(axis, 2);
  const length = Math.hypot(ax, ay, az);
  if (length === 0) return { matrix: [...IDENTITY], scale: 1 };
  const ex = ax / length;
  const ey = ay / length;
  const ez = az / length;
  const cos = Math.cos(angle / 2);
  const sin = Math.sin(angle / 2);
  // Unit quaternion → no extra |q|² scaling.
  return fromQuaternion([ex * sin, ey * sin, ez * sin, cos]);
}

/** Parse one rotation field: quaternion array first, then axis-angle object. */
function parseRotation(value: unknown): { matrix: ReturnType<typeof multiply>; scale: number } | null {
  return fromQuaternion(value) ?? fromAxisAngle(value);
}

/**
 * Parse a raw `transformation` field.
 *
 * Returns `null` for an absent field and the identity for an empty object, so the
 * baker can skip the no-op case without special-casing callers.
 */
export function parseTransformation(raw: RawTransformation | undefined | null): ItemModelTransform | null {
  if (!raw || typeof raw !== 'object') return null;

  if (Array.isArray(raw.matrix)) {
    const values = raw.matrix;
    const divisor = numberAt(values, 15);
    const scale = divisor !== 0 ? 1 / divisor : 1;
    // Row-major 3×3 from the first twelve values; the translation part has no
    // effect in this spelling (see the module comment).
    const matrix = [
      numberAt(values, 0) * scale,
      numberAt(values, 1) * scale,
      numberAt(values, 2) * scale,
      numberAt(values, 4) * scale,
      numberAt(values, 5) * scale,
      numberAt(values, 6) * scale,
      numberAt(values, 8) * scale,
      numberAt(values, 9) * scale,
      numberAt(values, 10) * scale,
    ] as [number, number, number, number, number, number, number, number, number];
    return { matrix, translation: [0, 0, 0] };
  }

  const right = parseRotation(raw.right_rotation);
  const left = parseRotation(raw.left_rotation);
  const sx = raw.scale ? numberAt(raw.scale, 0) : 1;
  const sy = raw.scale ? numberAt(raw.scale, 1) : 1;
  const sz = raw.scale ? numberAt(raw.scale, 2) : 1;

  // T · R_left · S · R_right, with the non-unit quaternion factors folded into S.
  const scaleFactor = (right?.scale ?? 1) * (left?.scale ?? 1);
  const scaleMatrix: [number, number, number, number, number, number, number, number, number] = [
    sx * scaleFactor,
    0,
    0,
    0,
    sy * scaleFactor,
    0,
    0,
    0,
    sz * scaleFactor,
  ];
  let matrix: [number, number, number, number, number, number, number, number, number] =
    right?.matrix ?? [...IDENTITY];
  matrix = multiply(scaleMatrix, matrix);
  if (left) matrix = multiply(left.matrix, matrix);

  // Translations are authored in blocks; model space is 16 units per block.
  const translation: Vec3 = [
    (raw.translation ? numberAt(raw.translation, 0) : 0) * 16,
    (raw.translation ? numberAt(raw.translation, 1) : 0) * 16,
    (raw.translation ? numberAt(raw.translation, 2) : 0) * 16,
  ];

  return { matrix, translation };
}

/**
 * True when the transform would not move anything (identity matrix, no offset).
 *
 * Keeps {@link bakeModel} allocation-free for the overwhelmingly common case.
 */
export function isIdentityTransform(transform: ItemModelTransform | null): boolean {
  if (!transform) return true;
  if (transform.translation[0] !== 0 || transform.translation[1] !== 0 || transform.translation[2] !== 0) {
    return false;
  }
  return transform.matrix.every((value, index) => value === IDENTITY[index]);
}

/** Apply the linear part of a transform to a point. */
export function transformPoint(transform: ItemModelTransform, point: Vec3): Vec3 {
  const [x, y, z] = point;
  const m = transform.matrix;
  return [
    m[0] * x + m[1] * y + m[2] * z + transform.translation[0],
    m[3] * x + m[4] * y + m[5] * z + transform.translation[1],
    m[6] * x + m[7] * y + m[8] * z + transform.translation[2],
  ];
}

/**
 * Apply a transform to a direction (normal), using the cofactor matrix.
 *
 * The cofactor — `det(M) · M⁻ᵀ` — is the map that keeps normals consistent with the
 * transformed *winding*, which matters for mirrored transformations (the banner
 * template uses a negative scale): with plain `M⁻ᵀ` an inverted model's faces would
 * be culled backwards.
 */
export function transformNormal(transform: ItemModelTransform, normal: Vec3): Vec3 {
  const m = transform.matrix;
  // Cofactor columns, computed from the matrix in row-major order.
  const a = m[0];
  const b = m[1];
  const c = m[2];
  const d = m[3];
  const e = m[4];
  const f = m[5];
  const g = m[6];
  const h = m[7];
  const i = m[8];
  const cofactor: [number, number, number, number, number, number, number, number, number] = [
    e * i - f * h,
    f * g - d * i,
    d * h - e * g,
    c * h - b * i,
    a * i - c * g,
    b * g - a * h,
    b * f - c * e,
    c * d - a * f,
    a * e - b * d,
  ];
  const [nx, ny, nz] = normal;
  const out: Vec3 = [
    cofactor[0] * nx + cofactor[1] * ny + cofactor[2] * nz,
    cofactor[3] * nx + cofactor[4] * ny + cofactor[5] * nz,
    cofactor[6] * nx + cofactor[7] * ny + cofactor[8] * nz,
  ];
  const length = Math.hypot(out[0], out[1], out[2]);
  if (length === 0) return [0, 0, 1];
  return [out[0] / length, out[1] / length, out[2] / length];
}
