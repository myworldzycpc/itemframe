/**
 * Layer 2 of the asset stack: one source plus its metadata.
 *
 * A `ResourcePack` is what a `PackReader` stacks. It reads `pack.mcmeta` (so a
 * plain Minecraft resource pack is usable) and `pack.json` (so a prebuilt
 * ItemFrame pack is validated once instead of re-scanned), and it owns
 * namespace discovery for one pack. Caching is intentionally lazy: constructing
 * a pack never touches the source beyond the two metadata files, which keeps a
 * cold start cheap when the caller only needs the top of the stack.
 */

import { ItemFrameError, isPlainObject } from '@itemframe/core';
import { decodeText, parseJson } from './json.ts';
import { parseManifest } from './manifest.ts';
import { splitAssetPath } from './paths.ts';
import type { PackMcmeta, PackManifest, PackSource, ResourcePack } from './types.ts';

/**
 * Build a {@link ResourcePack} from a source.
 *
 * Reads and validates `pack.mcmeta` and `pack.json` immediately:
 *
 * - missing files are fine (`null`), and both are optional in a synthetic pack;
 * - malformed `pack.mcmeta` rejects with `pack/invalid-manifest`;
 * - a present but invalid `pack.json` rejects with `pack/invalid-manifest` or
 *   `pack/unsupported-schema`, because a corrupt build artifact should fail
 *   loudly at assembly time rather than produce a half-usable pack.
 *
 * Namespaces are discovered on first {@link ResourcePack.namespaces} call by
 * listing `assets/` and `data/`, and the resulting promise is cached.
 */
export async function createResourcePack(source: PackSource): Promise<ResourcePack> {
  const mcmeta = await readMcmeta(source);
  const manifest = await readPackManifest(source);

  let namespacePromise: Promise<string[]> | null = null;
  const namespaces = (): Promise<string[]> => {
    namespacePromise ??= discoverNamespaces(source, manifest);
    return namespacePromise;
  };

  return {
    name: source.name,
    source,
    mcmeta,
    manifest,
    namespaces,
  };
}

async function readMcmeta(source: PackSource): Promise<PackMcmeta | null> {
  const bytes = await source.read('pack.mcmeta');
  if (!bytes) return null;

  const text = decodeText(bytes, 'pack.mcmeta', source.name);
  const value = parseJson<unknown>(text, 'pack.mcmeta', source.name);
  if (
    !isPlainObject(value) ||
    !isPlainObject(value.pack) ||
    typeof value.pack.pack_format !== 'number'
  ) {
    throw new ItemFrameError(
      'pack/invalid-manifest',
      `Invalid pack.mcmeta in pack "${source.name}": expected {"pack":{"pack_format":<number>}}`,
      { resource: 'pack.mcmeta', source: source.name },
    );
  }
  return value as PackMcmeta;
}

async function readPackManifest(source: PackSource): Promise<PackManifest | null> {
  // Sources that can produce `pack.json` without I/O (memory, directory opened
  // with `open`) hand it over pre-parsed; avoid a redundant round trip.
  if (source.manifest !== null) return source.manifest;
  const bytes = await source.read('pack.json');
  if (!bytes) return null;
  const text = decodeText(bytes, 'pack.json', source.name);
  return parseManifest(parseJson<unknown>(text, 'pack.json', source.name), 'pack.json');
}

async function discoverNamespaces(
  source: PackSource,
  manifest: PackManifest | null,
): Promise<string[]> {
  const found = new Set<string>(manifest?.namespaces ?? []);
  for (const root of ['assets', 'data'] as const) {
    const paths = await source.list(root);
    for (const path of paths) {
      const parts = splitAssetPath(path);
      if (parts) found.add(parts.namespace);
    }
  }
  return [...found].sort();
}
