/**
 * Resource locations (`namespace:path`).
 *
 * ItemFrame keeps ids as plain strings on purpose:
 *
 * - they are JSON-native, so packs and recipe data round-trip losslessly;
 * - they work as `Map` / `Set` keys without wrapper allocation;
 * - they are cheap to compare in the hot paths (recipe matching, slot merging).
 *
 * The trade-off is that the canonical form must be enforced at the edges. All
 * pack, recipe and inventory entry points run ids through {@link normalizeId}.
 *
 * Rules mirror the vanilla resource location syntax:
 *
 * - a path segment may contain `[a-z0-9_.-]`;
 * - the namespace may contain `[a-z0-9_.-]`;
 * - a missing namespace defaults to `minecraft`.
 */

import { ItemFrameError } from './errors.ts';

/** A resource location in canonical `namespace:path` form. */
export type ResourceLocation = string;

/** Namespace used when an id has no `:`. */
export const DEFAULT_NAMESPACE = 'minecraft';

const VALID_PART = /^[a-z0-9_.\-/]+$/;
const VALID_NAMESPACE = /^[a-z0-9_.\-]+$/;
const HAS_NAMESPACE = /^[a-z0-9_.\-]+:/;

/** Split `namespace:path`, defaulting the namespace. Never throws. */
export function splitId(id: string): { namespace: string; path: string } {
  if (typeof id !== 'string' || id.length === 0) {
    return { namespace: DEFAULT_NAMESPACE, path: '' };
  }
  const colon = id.indexOf(':');
  if (colon < 0) return { namespace: DEFAULT_NAMESPACE, path: id };
  return { namespace: id.slice(0, colon), path: id.slice(colon + 1) };
}

/** Join a namespace and path without validating. */
export function joinId(namespace: string, path: string): ResourceLocation {
  return path ? `${namespace}:${path}` : namespace;
}

/** The namespace part of an id, defaulting to `minecraft`. */
export function idNamespace(id: string): string {
  return splitId(id).namespace;
}

/** The path part of an id (namespace stripped). */
export function idPath(id: string): string {
  return splitId(id).path;
}

/** True when `id` carries an explicit namespace. */
export function hasNamespace(id: string): boolean {
  return HAS_NAMESPACE.test(id);
}

/**
 * Canonicalise an id: lowercase, default namespace, no leading/trailing slash.
 * Throws `core/invalid-argument` for malformed input.
 */
export function normalizeId(id: string): ResourceLocation {
  if (typeof id !== 'string' || id.length === 0) {
    throw new ItemFrameError('core/invalid-argument', `Invalid resource location: ${String(id)}`);
  }
  let { namespace, path } = splitId(id.trim().toLowerCase());
  while (path.startsWith('/')) path = path.slice(1);
  while (path.endsWith('/')) path = path.slice(0, -1);
  if (!VALID_NAMESPACE.test(namespace)) {
    throw new ItemFrameError('core/invalid-argument', `Invalid namespace in "${id}"`, {
      resource: id,
    });
  }
  if (!path || !VALID_PART.test(path)) {
    throw new ItemFrameError('core/invalid-argument', `Invalid path in "${id}"`, { resource: id });
  }
  return joinId(namespace, path);
}

/** Non-throwing variant of {@link normalizeId}: returns `null` when invalid. */
export function tryNormalizeId(id: string): ResourceLocation | null {
  try {
    return normalizeId(id);
  } catch {
    return null;
  }
}

/** True when the id is syntactically valid. */
export function isValidId(id: string): boolean {
  return tryNormalizeId(id) !== null;
}

/**
 * Canonicalise a tag reference.
 *
 * Tags are written `#namespace:path` in JSON but stored without the `#` in
 * pack indexes. This helper accepts both and always returns the bare form.
 */
export function normalizeTag(id: string): string {
  const bare = id.startsWith('#') ? id.slice(1) : id;
  return normalizeId(bare);
}

/** True when `id` looks like a tag reference (`#...`). */
export function isTag(id: string): boolean {
  return typeof id === 'string' && id.startsWith('#');
}

/** Prefix a normalised id with `#` for display / JSON output. */
export function tagRef(id: string): string {
  return `#${normalizeTag(id)}`;
}

/**
 * An entry in an ingredient list: either a concrete item id or a tag reference.
 *
 * Both live in the same union because vanilla recipes allow `{"tag": ...}` and
 * `{"item": ...}` side by side, and shapeless ingredient lists mix them.
 */
export type ItemOrTag = { type: 'item'; id: ResourceLocation } | { type: 'tag'; id: string };

/** Parse `"minecraft:oak_planks"` or `"#minecraft:planks"` into {@link ItemOrTag}. */
export function parseItemOrTag(value: string): ItemOrTag {
  return isTag(value)
    ? { type: 'tag', id: normalizeTag(value) }
    : { type: 'item', id: normalizeId(value) };
}

/** Render an {@link ItemOrTag} back to its JSON form. */
export function formatItemOrTag(value: ItemOrTag): string {
  return value.type === 'tag' ? `#${value.id}` : value.id;
}
