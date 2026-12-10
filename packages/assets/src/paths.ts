/**
 * Pack-relative path helpers.
 *
 * Every path that crosses a {@link PackSource} boundary is a *pack path*: POSIX
 * separators only, no leading slash, no `.`/`..` segments, e.g.
 * `assets/minecraft/models/item/diamond.json`. Keeping that canonical form in
 * one module is what stops `assets/` paths from being written with backslashes
 * on Windows and then failing to match a zip built on Linux.
 *
 * Resource ids (`namespace:path`) are a different thing; {@link assetPath} and
 * {@link dataPath} are the only supported bridge between the two.
 */

import { ItemFrameError, normalizeId, splitId } from '@itemframe/core';
import type { AssetKind, DataKind } from './types.ts';

/** Top-level directories under `assets/<namespace>/`, in vanilla order. */
export const ASSET_KINDS = [
  'blockstates',
  'models',
  'textures',
  'lang',
  'font',
  'sounds',
  'particles',
  'atlases',
  'shaders',
  'items',
] as const satisfies readonly AssetKind[];

/**
 * Top-level directories under `data/<namespace>/`.
 *
 * Tag kinds contain a slash (`tags/item`), so data paths are matched against
 * these entries longest-first rather than split on the first segment.
 */
export const DATA_KINDS = [
  'recipe',
  'advancement',
  'loot_table',
  'tags/item',
  'tags/block',
  'tags/entity_type',
  'damage_type',
  'enchantment',
  'worldgen',
] as const satisfies readonly DataKind[];

const NAMESPACE_PATTERN = /^[a-z0-9_.-]+$/;

/**
 * Canonicalise a pack path.
 *
 * Converts Windows separators, strips leading slashes, collapses duplicate
 * separators and resolves `.` / `..` without ever climbing above the pack root.
 * The result contains no trailing slash; an empty string means "pack root".
 * Case is preserved because pack contents may be case sensitive, while resource
 * ids are lowercased by {@link assetPath} / {@link dataPath}.
 */
export function normalizePath(path: string): string {
  if (typeof path !== 'string' || path.length === 0) return '';
  const segments = path.replace(/\\/g, '/').split('/');
  const stack: string[] = [];
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  return stack.join('/');
}

/**
 * True when `path` is `prefix` itself or lives underneath it.
 *
 * Prefix matching happens on segment boundaries, so `assets/minecraft/model`
 * does *not* match `assets/minecraft/models/x.json` — a subtle case that a plain
 * `startsWith` gets wrong and that breaks prefix filtering in readers.
 */
export function hasPathPrefix(path: string, prefix: string): boolean {
  const normalizedPath = normalizePath(path);
  const normalizedPrefix = normalizePath(prefix);
  if (!normalizedPrefix) return normalizedPath.length > 0;
  return normalizedPath === normalizedPrefix || normalizedPath.startsWith(`${normalizedPrefix}/`);
}

/** Validate and lowercase a namespace (`minecraft`, `create`, `my_pack`). */
export function normalizeNamespace(namespace: string): string {
  if (typeof namespace !== 'string') {
    throw new ItemFrameError('core/invalid-argument', `Invalid namespace: ${String(namespace)}`);
  }
  const normalized = namespace.trim().toLowerCase();
  if (!NAMESPACE_PATTERN.test(normalized)) {
    throw new ItemFrameError('core/invalid-argument', `Invalid namespace: "${namespace}"`, {
      resource: namespace,
    });
  }
  return normalized;
}

/**
 * Parsed form of a pack path.
 *
 * `kind` is the directory under the namespace root (`models`, `textures`,
 * `tags/item`, ...), `path` is everything below it without the extension, and
 * `id` reassembles the resource location: `namespace:path`.
 */
export type SplitAssetPath =
  | {
      readonly root: 'assets';
      readonly namespace: string;
      readonly kind: AssetKind;
      readonly path: string;
      readonly extension: string;
      readonly id: string;
    }
  | {
      readonly root: 'data';
      readonly namespace: string;
      readonly kind: DataKind;
      readonly path: string;
      readonly extension: string;
      readonly id: string;
    };

/**
 * Split a pack path into its resource parts, or `null` when it is not a
 * recognised resource file (metadata or an unknown directory).
 *
 * Used for namespace discovery and namespace-scoped enumeration; it must never
 * throw so a single odd file cannot break a listing.
 */
export function splitAssetPath(path: string): SplitAssetPath | null {
  const normalized = normalizePath(path);
  const segments = normalized.split('/');
  if (segments.length < 4) return null;

  const root = segments[0];
  const namespace = segments[1];
  if (root !== 'assets' && root !== 'data') return null;
  if (!namespace || !NAMESPACE_PATTERN.test(namespace)) return null;

  if (root === 'assets') {
    const kind = segments[2] as AssetKind;
    if (!(ASSET_KINDS as readonly string[]).includes(kind)) return null;
    const file = segments.slice(3).join('/');
    return buildSplit(root, namespace, kind, file);
  }

  const rest = segments.slice(2).join('/');
  // Longest match first: `tags/item` must win over a hypothetical `tags` entry.
  const sortedKinds = [...DATA_KINDS].sort((a, b) => b.length - a.length);
  for (const kind of sortedKinds) {
    if (rest === kind || rest.startsWith(`${kind}/`)) {
      const file = rest.slice(kind.length + 1);
      return buildSplit(root, namespace, kind, file);
    }
  }
  return null;
}

/** Build `assets/<namespace>/<kind>/<path>.<ext>` from a resource location. */
export function assetPath(kind: AssetKind, id: string, ext = ''): string {
  return buildPackPath('assets', kind, id, ext);
}

/** Build `data/<namespace>/<kind>/<path>.<ext>` from a resource location. */
export function dataPath(kind: DataKind, id: string, ext = ''): string {
  return buildPackPath('data', kind, id, ext);
}

function buildPackPath(root: 'assets' | 'data', kind: string, id: string, ext: string): string {
  assertKindSegment(kind);
  const canonical = normalizeId(id);
  const { namespace, path } = splitId(canonical);
  return `${root}/${namespace}/${kind}/${path}${extensionSuffix(ext)}`;
}

function buildSplit(
  root: 'assets',
  namespace: string,
  kind: AssetKind,
  file: string,
): SplitAssetPath | null;
function buildSplit(
  root: 'data',
  namespace: string,
  kind: DataKind,
  file: string,
): SplitAssetPath | null;
function buildSplit(
  root: 'assets' | 'data',
  namespace: string,
  kind: AssetKind | DataKind,
  file: string,
): SplitAssetPath | null {
  if (!file) return null;
  const dot = file.lastIndexOf('.');
  // A leading dot means a dot-file, not an extension; keep it in `path`.
  const hasExtension = dot > 0 && dot < file.length - 1;
  const path = hasExtension ? file.slice(0, dot) : file;
  const extension = hasExtension ? file.slice(dot + 1) : '';
  if (!path) return null;
  const id = `${namespace}:${path}`;
  return root === 'assets'
    ? { root, namespace, kind: kind as AssetKind, path, extension, id }
    : { root, namespace, kind: kind as DataKind, path, extension, id };
}

function assertKindSegment(kind: string): void {
  if (
    typeof kind !== 'string' ||
    kind.length === 0 ||
    kind.startsWith('/') ||
    kind.endsWith('/') ||
    kind.includes('\\') ||
    kind.includes('..')
  ) {
    throw new ItemFrameError('core/invalid-argument', `Invalid resource kind: "${String(kind)}"`, {
      resource: kind,
    });
  }
}

function extensionSuffix(ext: string): string {
  if (typeof ext !== 'string' || ext.length === 0) return '';
  const bare = ext.replace(/^\.+/, '');
  if (!bare) return '';
  if (bare.includes('/') || bare.includes('\\') || bare.includes('..')) {
    throw new ItemFrameError('core/invalid-argument', `Invalid file extension: "${ext}"`, {
      resource: ext,
    });
  }
  return `.${bare}`;
}
