/**
 * `pack` commands: build, merge, validate.
 *
 * The pipeline is intentionally boring:
 *
 * 1. stack every input source in priority order (client jar 鈫?mods 鈫?packs);
 * 2. resolve each path once through the stack and write the winner to disk;
 * 3. precompute the indexes the runtime reads;
 * 4. write a manifest that records exactly what went in.
 *
 * Step 2 is what makes merging correct: a resource pack that overrides one
 * texture wins for that texture, while every other file still comes from the
 * base client. Copying trees side by side (the obvious implementation) produces
 * a pack where two versions of every file exist and load order decides the
 * result —the class of bug this command exists to prevent.
 */

import { join } from 'node:path';

import { normalizeId } from '@itemframe/core';
import {
  MANIFEST_SCHEMA,
  createAssetIndexSource,
  createPackReader,
  createResourcePack,
  parseManifest,
  validateManifest,
  type PackFilters,
  type PackManifest,
  type PackReader,
  type PackSource,
} from '@itemframe/assets/node';

import { filterSources, prepareFilters } from '../filters.ts';
import {
  copySubtree,
  ensureDir,
  formatBytes,
  isDirectory,
  jarsInDirectory,
  readJsonFile,
  readerFrom,
  removeDir,
  sourceFromPath,
  writeJson,
  writeText,
} from '../fs-utils.ts';
import { buildIndexes, type BuiltIndexes, type CreativeTabInput } from '../indexers.ts';

/** Options accepted by `pack build`. */
export interface PackBuildOptions {
  /** Client jar or an already-extracted `.minecraft` version directory. */
  readonly client?: string;
  /**
   * The `.minecraft/assets` directory (contains `indexes/` and `objects/`).
   *
   * Language files, sounds and fonts are not in the client jar, so a pack that
   * needs them has to read the asset store. Must be given together with
   * {@link assetIndex}.
   */
  readonly assetsRoot?: string;
  /**
   * Asset index id to read: `<assetsRoot>/indexes/<id>.json` (e.g. `36`, `17`).
   * Must be given together with {@link assetsRoot}.
   */
  readonly assetIndex?: string;
  /** Directory of mod jars, or individual jar paths. */
  readonly mods?: readonly string[];
  readonly resourcePacks?: readonly string[];
  readonly dataPacks?: readonly string[];
  /**
   * Extra programmatic sources, appended after every path input (so they have
   * the highest priority). This is how a host adds a source the CLI cannot infer
   * from a path, e.g. a generated overlay. `.minecraft/assets` is supported
   * directly through {@link assetsRoot} / {@link assetIndex}.
   */
  readonly sources?: readonly PackSource[];
  /**
   * Build-time path filters, applied to every source.
   *
   * The filtered view is what both the copy step and the index builders see, so
   * an index never advertises a file the filter removed. Filters are recorded in
   * `pack.json` for provenance.
   */
  readonly filters?: PackFilters;
  /** Minecraft version string recorded in the manifest. */
  readonly version?: string;
  readonly out: string;
  /** Locale for the name index. Defaults to `en_us`. */
  readonly locale?: string;
  /**
   * Path to a JSON stack-limit table, merged into `index/stack-limits.json`.
   *
   * Minecraft does not ship stack sizes as data — they live in item components,
   * which are code — so a pack built from a client jar has none. A host that
   * knows the values can pass them here. Keys may be bare ids
   * (`diamond_sword`) and are normalised to `minecraft:diamond_sword`.
   */
  readonly stackLimits?: string;
  /**
   * Path to a curated creative-tab list.
   *
   * The file is a JSON array (or `{ tabs: [...] }`) of `{ id, title?, icon?, items }`
   * entries; it replaces the heuristic classifier and is normalised to the canonical
   * form (title defaults to `itemGroup.<id>`, icon to the first item, `op` items go to
   * the `op` tab only).
   */
  readonly creativeTabs?: string;
  /** Skip recipe index generation. */
  readonly skipRecipes?: boolean;
  /** Delete `out` first. */
  readonly clean?: boolean;
  readonly verbose?: boolean;
  readonly log?: (message: string) => void;
}

/** What `pack build` produced. */
export interface PackBuildReport {
  readonly out: string;
  readonly manifest: PackManifest;
  readonly indexes: BuiltIndexes;
  readonly files: number;
  readonly bytes: number;
  readonly sources: readonly string[];
}

/**
 * Resolve the source list for a build.
 * Order is the same one the vanilla client uses: base game first, then mods
 * (alphabetically, so builds are reproducible), then resource packs, then any
 * server-side data pack.
 *
 * The `.minecraft/assets` store (`assetsRoot` + `assetIndex`) is the *other half
 * of vanilla*, so it sits directly after the client jar: it wins over the jar for
 * paths both contain, while mods and resource packs still override vanilla.
 */
export async function resolveBuildSources(options: PackBuildOptions): Promise<PackSource[]> {
  const assetStore = await openAssetIndexSource(options);
  const sources: PackSource[] = [];

  if (options.client) {
    sources.push(await sourceFromPath(options.client));
  }
  if (assetStore) sources.push(assetStore);

  for (const modPath of options.mods ?? []) {
    if (await isDirectory(modPath)) {
      for (const jar of await jarsInDirectory(modPath)) sources.push(await sourceFromPath(jar));
    } else {
      sources.push(await sourceFromPath(modPath));
    }
  }

  for (const pack of options.resourcePacks ?? []) sources.push(await sourceFromPath(pack));
  for (const pack of options.dataPacks ?? []) sources.push(await sourceFromPath(pack));

  return sources;
}

/**
 * Open `--assets-root` / `--asset-index` as a single source, or `null` when the
 * pair was not requested.
 *
 * The pair is validated before any other file is touched so a missing flag fails
 * fast instead of after minutes of jar extraction. An explicit index id is
 * required: asset store indexes are versioned by the launcher's asset version
 * (`36`, `17`, `pre-1.6`), which must match the client jar, and guessing the
 * newest file would silently mix game versions.
 */
async function openAssetIndexSource(options: PackBuildOptions): Promise<PackSource | null> {
  const assetsRoot = options.assetsRoot;
  const assetIndex = options.assetIndex;
  if (assetsRoot === undefined && assetIndex === undefined) return null;
  if (assetsRoot === undefined || assetIndex === undefined || !assetsRoot || !assetIndex) {
    throw new Error(
      'pack build: --assets-root and --asset-index must be given together ' +
        '(--assets-root <dir> is the .minecraft/assets directory, ' +
        '--asset-index <id> selects indexes/<id>.json)',
    );
  }
  return createAssetIndexSource({ assetsRoot, indexId: assetIndex });
}

/** Read `pack.mcmeta` from the highest-priority pack that has one. */
async function findPackFormat(reader: PackReader): Promise<number | undefined> {
  for (const pack of [...reader.packs].reverse()) {
    const format = pack.mcmeta?.pack?.pack_format;
    if (typeof format === 'number') return format;
  }
  return undefined;
}

/**
 * Locale recorded by a pack's `names` index, or `en_us`.
 *
 * Used by `pack merge` to rebuild the same name table a build would have
 * written, without adding a flag that could disagree with the input packs.
 */
function manifestLocale(manifest: PackManifest | null): string {
  const indexPath = manifest?.indexes?.names;
  const match = indexPath ? /(?:^|\/)names\.([^/]+)\.json$/.exec(indexPath) : null;
  return match?.[1] ?? 'en_us';
}

/**
 * Feature list for a manifest.
 *
 * Names must come from `MANIFEST_FEATURES`; anything else makes `pack validate`
 * warn about the CLI's own output.
 */
function manifestFeatures(indexes: BuiltIndexes): string[] {
  return ['models', 'items', 'textures', 'lang', 'tags', ...(indexes.recipes ? ['recipes'] : [])];
}

/** Index path table written into `pack.json` for a build's indexes. */
function manifestIndexes(indexes: BuiltIndexes, locale: string): Record<string, string> {
  return {
    items: 'index/items.json',
    models: 'index/models.json',
    names: `index/names.${locale}.json`,
    tags: 'index/tags.json',
    stackLimits: 'index/stack-limits.json',
    creativeTabs: 'index/creative-tabs.json',
    ...(indexes.recipes ? { recipes: 'index/recipes.json' } : {}),
  };
}

/**
 * Write the precomputed index files into `<out>/index`.
 *
 * Shared by `pack build` and `pack merge` so a merged pack is reindexed with
 * exactly the layout the builder would have produced.
 */
async function writeIndexFiles(
  out: string,
  indexes: BuiltIndexes,
  locale: string,
  stackLimits: BuiltIndexes['stackLimits'],
): Promise<void> {
  const indexDir = join(out, 'index');
  await ensureDir(indexDir);
  await writeJson(join(indexDir, 'items.json'), indexes.items);
  await writeJson(join(indexDir, 'models.json'), indexes.models);
  await writeJson(join(indexDir, `names.${locale}.json`), indexes.names);
  await writeJson(join(indexDir, 'tags.json'), indexes.tags);
  await writeJson(join(indexDir, 'stack-limits.json'), stackLimits);
  await writeJson(join(indexDir, 'creative-tabs.json'), indexes.creativeTabs);
  if (indexes.recipes) {
    await writeJson(join(indexDir, 'recipes.json'), {
      schema: indexes.recipes.schema,
      recipes: indexes.rawRecipes,
      tags: indexes.tags,
    });
  }
}

/** Build a prebuilt pack directory. */
export async function buildPack(options: PackBuildOptions): Promise<PackBuildReport> {
  const log = options.log ?? (() => {});
  const out = options.out;

  const sources = [...(await resolveBuildSources(options)), ...(options.sources ?? [])];
  if (sources.length === 0) {
    throw new Error('pack build: no inputs. Pass at least --client, --mods or --resource-packs');
  }

  // Validate filters before `--clean` deletes a previous good build.
  const filters = prepareFilters(options.filters);

  if (options.clean) await removeDir(out);
  await ensureDir(out);

  const reader = await readerFrom(filterSources(sources, filters));
  log(`Resolved ${sources.length} source(s): ${sources.map((source) => source.name).join(', ')}`);
  if (filters.active) log(`Filters: ${JSON.stringify(filters.filters)}`);

  const assets = await copySubtree(reader, 'assets/', out);
  log(`  assets: ${assets.files} files (${formatBytes(assets.bytes)})`);
  const data = await copySubtree(reader, 'data/', out);
  log(`  data: ${data.files} files (${formatBytes(data.bytes)})`);

  log('Building indexes...');
  const curatedTabs = options.creativeTabs
    ? await readJsonFile<unknown>(options.creativeTabs)
    : undefined;
  const creativeTabs = Array.isArray(curatedTabs)
    ? (curatedTabs as CreativeTabInput[])
    : (curatedTabs as { tabs?: CreativeTabInput[] } | null)?.tabs;
  const indexes = await buildIndexes(reader, {
    locale: options.locale,
    ...(Array.isArray(creativeTabs) ? { creativeTabs } : {}),
    recipes: !options.skipRecipes,
    verbose: options.verbose,
    log,
  });

  // Stack limits: whatever the pack declared, plus the host's table on top.
  // Keys are normalised because tables in the wild use bare ids.
  let stackLimits = indexes.stackLimits;
  if (options.stackLimits) {
    const extra = await readJsonFile<Record<string, number>>(options.stackLimits);
    if (!extra || typeof extra !== 'object' || Array.isArray(extra)) {
      throw new Error(`pack build: --stack-limits "${options.stackLimits}" is not a JSON object`);
    }
    const merged: Record<string, number> = { ...stackLimits };
    for (const [id, value] of Object.entries(extra)) {
      if (!Number.isFinite(value) || (value as number) <= 0) continue;
      try {
        merged[normalizeId(id)] = Math.floor(value as number);
      } catch {
        // Ignore a malformed id rather than failing the whole build.
      }
    }
    stackLimits = merged;
    log(`  stack limits: ${Object.keys(merged).length} (with host table)`);
  }

  const locale = options.locale ?? 'en_us';
  await writeIndexFiles(out, indexes, locale, stackLimits);

  const packFormat = await findPackFormat(reader);
  const manifest: PackManifest = {
    schema: MANIFEST_SCHEMA,
    name: `ItemFrame pack${options.version ? ` ${options.version}` : ''}`,
    ...(options.version ? { minecraft: options.version } : {}),
    ...(packFormat !== undefined ? { packFormat } : {}),
    generatedAt: new Date().toISOString(),
    generator: 'itemframe-cli',
    sources: sources.map((source) => ({ name: source.name, kind: source.kind })),
    namespaces: [...new Set(indexes.models.map((id) => id.split(':')[0]))].sort(),
    features: manifestFeatures(indexes),
    indexes: manifestIndexes(indexes, locale),
    // Only recorded when filters were used, so unfiltered builds stay identical
    // to the pre-filter format.
    ...(filters.active ? { filters: filters.filters } : {}),
  };

  await writeJson(join(out, 'pack.json'), manifest, true);

  // A prebuilt directory should also be usable as a real Minecraft pack when the
  // source declared a format; without one, inventing a number would be a lie.
  if (packFormat !== undefined) {
    await writeText(
      join(out, 'pack.mcmeta'),
      `${JSON.stringify({ pack: { pack_format: packFormat, description: 'ItemFrame prebuilt pack' } }, null, 2)}\n`,
    );
  }

  const totalBytes = assets.bytes + data.bytes;
  log(`Done: ${out}`);
  log(`  ${assets.files + data.files} files, ${formatBytes(totalBytes)}`);

  return {
    out,
    manifest,
    indexes,
    files: assets.files + data.files,
    bytes: totalBytes,
    sources: sources.map((source) => source.name),
  };
}

/** Options accepted by `pack merge`. */
export interface PackMergeOptions {
  /** Delete `out` first. */
  readonly clean?: boolean;
  /** Do not rebuild the recipe index (the only index that parses every recipe). */
  readonly skipRecipes?: boolean;
  readonly verbose?: boolean;
  readonly log?: (message: string) => void;
}

/**
 * Merge already-built packs (or plain directories) into one.
 *
 * The resolved `assets/` + `data/` trees are copied like before, but the merged
 * output is then *reindexed over the merged tree* instead of inheriting one
 * input's `index/`. That is what makes the documented "unfiltered base +
 * filtered extras" workflow correct: the result advertises every item present in
 * the merged tree, not just the items of whichever manifest won priority.
 */
export async function mergePacks(
  inputs: readonly string[],
  out: string,
  options: PackMergeOptions = {},
): Promise<{ files: number; bytes: number }> {
  if (inputs.length === 0) throw new Error('pack merge: no inputs');
  const log = options.log ?? (() => {});

  const packs = [];
  for (const input of inputs) {
    packs.push(await createResourcePack(await sourceFromPath(input)));
  }
  if (options.clean) await removeDir(out);
  await ensureDir(out);
  const reader = createPackReader({ packs });
  const assets = await copySubtree(reader, 'assets/', out);
  const data = await copySubtree(reader, 'data/', out);
  log(`Merged ${inputs.length} pack(s): ${assets.files + data.files} files`);

  // Keep the highest-priority manifest's identity fields (name, version) but
  // rebuild everything derived from content.
  let manifest: PackManifest | null = null;
  for (const pack of [...reader.packs].reverse()) {
    if (pack.manifest) {
      manifest = pack.manifest;
      break;
    }
  }
  const packFormat = manifest?.packFormat ?? (await findPackFormat(reader));
  const locale = manifestLocale(manifest);

  log('Reindexing merged pack...');
  // Drop stale indexes first: a previous merge into the same directory could
  // otherwise leave a recipes.json that the new merged tree does not have.
  await removeDir(join(out, 'index'));
  const mergedReader = await readerFrom([await sourceFromPath(out)]);
  const indexes = await buildIndexes(mergedReader, {
    locale,
    recipes: options.skipRecipes !== true,
    verbose: options.verbose ?? false,
    log,
  });
  await writeIndexFiles(out, indexes, locale, indexes.stackLimits);

  const merged: PackManifest = {
    schema: MANIFEST_SCHEMA,
    name: manifest?.name ?? 'ItemFrame merged pack',
    ...(manifest?.minecraft ? { minecraft: manifest.minecraft } : {}),
    ...(packFormat !== undefined ? { packFormat } : {}),
    generatedAt: new Date().toISOString(),
    generator: 'itemframe-cli',
    sources: inputs.map((input) => ({ name: input })),
    namespaces: [...new Set(indexes.models.map((id) => id.split(':')[0]))].sort(),
    features: manifestFeatures(indexes),
    indexes: manifestIndexes(indexes, locale),
  };
  await writeJson(join(out, 'pack.json'), merged, true);
  if (packFormat !== undefined) {
    await writeText(
      join(out, 'pack.mcmeta'),
      `${JSON.stringify({ pack: { pack_format: packFormat, description: 'ItemFrame merged pack' } }, null, 2)}\n`,
    );
  }
  log(`  reindexed: ${indexes.items.length} items, ${indexes.models.length} models`);
  log(`Done: ${out}`);
  return { files: assets.files + data.files, bytes: assets.bytes + data.bytes };
}

/** Result of validating a pack directory. */
export interface PackValidationReport {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly manifest: PackManifest | null;
  /** Per-index entry counts, when the index could be read. */
  readonly counts: Readonly<Record<string, number>>;
}

/** Validate a prebuilt pack: manifest, indexes, and index contents. */
export async function validatePack(root: string): Promise<PackValidationReport> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const counts: Record<string, number> = {};

  const rawManifest = await readJsonFile<unknown>(join(root, 'pack.json'));
  if (!rawManifest) {
    return {
      ok: false,
      errors: ['pack.json is missing or is not valid JSON'],
      warnings,
      manifest: null,
      counts,
    };
  }

  const validation = validateManifest(rawManifest);
  errors.push(...validation.errors);
  warnings.push(...validation.warnings);

  let manifest: PackManifest | null = null;
  try {
    manifest = parseManifest(rawManifest);
  } catch (error) {
    errors.push(`pack.json: ${String(error)}`);
  }

  for (const [name, indexPath] of Object.entries(manifest?.indexes ?? {})) {
    const data = await readJsonFile<unknown>(join(root, indexPath));
    if (data === null) {
      errors.push(`index "${name}" is missing: ${indexPath}`);
      continue;
    }
    if (Array.isArray(data)) {
      counts[name] = data.length;
    } else if (data && typeof data === 'object') {
      const record = data as Record<string, unknown>;
      if (Array.isArray(record.recipes)) counts[name] = record.recipes.length;
      else counts[name] = Object.keys(record).length;
    }
  }

  if (!manifest?.indexes) warnings.push('manifest declares no indexes; runtime will scan the pack');
  if (!manifest?.minecraft) warnings.push('manifest does not record a Minecraft version');

  return { ok: errors.length === 0, errors, warnings, manifest, counts };
}
