/**
 * Item-model `transformation` parsing and application.
 *
 * The field is what places the two halves of a bed side by side; these tests pin
 * both spellings from the wiki (`transformation` → display-entity transformation)
 * and the mirror-safe normal rule.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  isIdentityTransform,
  parseTransformation,
  transformNormal,
  transformPoint,
} from '../src/transform.ts';

const tolerance = 1e-9;

function close(actual: readonly number[], expected: readonly number[], message?: string): void {
  assert.equal(actual.length, expected.length, message);
  actual.forEach((value, index) => {
    assert.ok(
      Math.abs(value - (expected[index] ?? 0)) < 1e-6,
      `${message ?? 'value'} [${index}]: ${value} !== ${expected[index]}`,
    );
  });
}

const identityQuaternion = [0, 0, 0, 1];
const identityScale = [1, 1, 1];

describe('item model transformation', () => {
  it('translates in blocks, converting to the 16-unit model space', () => {
    // This is exactly the bed item: the foot half is one block along +Z.
    const transform = parseTransformation({
      right_rotation: identityQuaternion,
      left_rotation: identityQuaternion,
      scale: identityScale,
      translation: [0, 0, 1],
    });
    assert.ok(transform);
    assert.deepEqual(transform.translation, [0, 0, 16]);
    assert.deepEqual(transform.matrix, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    close(transformPoint(transform, [3, 4, 5]), [3, 4, 21]);
  });

  it('treats an absent field as null and an all-default object as identity', () => {
    assert.equal(parseTransformation(undefined), null);
    assert.equal(parseTransformation(null), null);
    const transform = parseTransformation({
      right_rotation: identityQuaternion,
      left_rotation: identityQuaternion,
      scale: identityScale,
      translation: [0, 0, 0],
    });
    assert.ok(transform);
    assert.equal(isIdentityTransform(transform), true);
  });

  it('applies right_rotation, scale, left_rotation and translation in the documented order', () => {
    // 90° about +Y as a quaternion: (x, y, z, w) = (0, sin45, 0, cos45).
    const quarter = Math.SQRT1_2;
    const transform = parseTransformation({
      right_rotation: [0, quarter, 0, quarter],
      scale: [2, 1, 1],
      translation: [1, 0, 0],
    });
    assert.ok(transform);
    // Right rotation maps +X to -Z; the X-only scale leaves Z alone; T adds one block.
    close(transformPoint(transform, [1, 0, 0]), [16, 0, -1]);
    close(transformPoint(transform, [2, 0, 0]), [16, 0, -2]);
  });

  it('supports axis-angle rotations and non-unit quaternion scale', () => {
    const axisAngle = parseTransformation({ right_rotation: { angle: Math.PI / 2, axis: [0, 1, 0] } });
    assert.ok(axisAngle);
    close(transformPoint(axisAngle, [1, 0, 0]), [0, 0, -1]);

    // |q|² = 4 for a quaternion of length 2: the whole model scales by 4.
    const scaled = parseTransformation({ right_rotation: [0, 0, 0, 2] });
    assert.ok(scaled);
    assert.deepEqual(scaled.matrix, [4, 0, 0, 0, 4, 0, 0, 0, 4]);
  });

  it('reads a 16-float matrix and ignores its translation row', () => {
    const transform = parseTransformation({
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 9, 9, 9, 2],
    });
    assert.ok(transform);
    // The 16th value divides the first twelve; the 13th–15th have no effect.
    assert.deepEqual(transform.matrix, [0.5, 0, 0, 0, 0.5, 0, 0, 0, 0.5]);
    assert.deepEqual(transform.translation, [0, 0, 0]);
  });

  it('keeps mirrored normals consistent with the flipped winding', () => {
    const transform = parseTransformation({
      right_rotation: identityQuaternion,
      left_rotation: identityQuaternion,
      scale: [-1, 1, 1],
      translation: [0, 0, 0],
    });
    assert.ok(transform);
    // A negative determinant flips the winding; the cofactor keeps the normal
    // pointing the same way as that winding, so back-face culling stays correct.
    close(transformNormal(transform, [1, 0, 0]), [1, 0, 0]);
    close(transformNormal(transform, [0, 1, 0]), [0, -1, 0]);
  });
});
