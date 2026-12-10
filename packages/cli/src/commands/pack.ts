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

import {
  MANIFEST_SCHEMA,
  createPackReader,
  createResourcePack,
  parseManifest,
  validateManifest,
  type PackManifest,
  type PackReader,
  type PackSource,
} from '@itemframe/assets/node';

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
import { buildIndexes, type BuiltIndexes } from '../indexers.ts';

/** Options accepted by `pack build`. */
export interface PackBuildOptions {
  /** Client jar or an already-extracted `.minecraft` version directory. */
  readonly client?: string;
  /** Directory of mod jars, or individual jar paths. */
  readonly mods?: readonly string[];
  readonly resourcePacks?: readonly string[];
  readonly dataPacks?: readonly string[];
  /** Minecraft version string recorded in the manifest. */
  readonly version?: string;
  readonly out: string;
  /** Locale for the name index. Defaults to `en_us`. */
  readonly locale?: string;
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
 */
export async function resolveBuildSources(options: PackBuildOptions): Promise<PackSource[]> {
  const sources: PackSource[] = [];

  if (options.client) {
    sources.push(await sourceFromPath(options.client));
  }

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

/** Read `pack.mcmeta` from the highest-priority pack that has one. */
async function findPackFormat(reader: PackReader): Promise<number | undefined> {
  for (const pack of [...reader.packs].reverse()) {
    const format = pack.mcmeta?.pack?.pack_format;
    if (typeof format === 'number') return format;
  }
  return undefined;
}

/** Build a prebuilt pack directory. */
export async function buildPack(options: PackBuildOptions): Promise<PackBuildReport> {
  const log = options.log ?? (() => {});
  const out = options.out;

  const sources = await resolveBuildSources(options);
  if (sources.length === 0) {
    throw new Error('pack build: no inputs. Pass at least --client, --mods or --resource-packs');
  }

  if (options.clean) await removeDir(out);
  await ensureDir(out);

  const reader = await readerFrom(sources);
  log(`Resolved ${sources.length} source(s): ${sources.map((source) => source.name).join(', ')}`);

  const assets = await copySubtree(reader, 'assets/', out);
  log(`  assets: ${assets.files} files (${formatBytes(assets.bytes)})`);
  const data = await copySubtree(reader, 'data/', out);
  log(`  data: ${data.files} files (${formatBytes(data.bytes)})`);

  log('Building indexes...');
  const indexes = await buildIndexes(reader, {
    locale: options.locale,
    recipes: !options.skipRecipes,
    verbose: options.verbose,
    log,
  });

  const indexDir = join(out, 'index');
  await ensureDir(indexDir);
  await writeJson(join(indexDir, 'items.json'), indexes.items);
  await writeJson(join(indexDir, 'models.json'), indexes.models);
  await writeJson(join(indexDir, `names.${options.locale ?? 'en_us'}.json`), indexes.names);
  await writeJson(join(indexDir, 'tags.json'), indexes.tags);
  await writeJson(join(indexDir, 'stack-limits.json'), indexes.stackLimits);
  await writeJson(join(indexDir, 'creative-tabs.json'), indexes.creativeTabs);
  if (indexes.recipes) {
    await writeJson(join(indexDir, 'recipes.json'), {
      schema: indexes.recipes.schema,
      recipes: indexes.rawRecipes,
      tags: indexes.tags,
    });
  }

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
    // Feature names must come from `MANIFEST_FEATURES`; anything else makes
    // `pack validate` warn about the CLI's own output.
    features: [
      'models',
      'items',
      'textures',
      'lang',
      'tags',
      ...(indexes.recipes ? ['recipes'] : []),
    ],
    indexes: {
      items: 'index/items.json',
      models: 'index/models.json',
      names: `index/names.${options.locale ?? 'en_us'}.json`,
      tags: 'index/tags.json',
      stackLimits: 'index/stack-limits.json',
      creativeTabs: 'index/creative-tabs.json',
      ...(indexes.recipes ? { recipes: 'index/recipes.json' } : {}),
    },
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

/** Merge already-built packs (or directories) into one. */
export async function mergePacks(
  inputs: readonly string[],
  out: string,
  options: { readonly clean?: boolean; readonly log?: (message: string) => void } = {},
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

  // Keep the highest-priority manifest, but record every contributor.
  let manifest: PackManifest | null = null;
  for (const pack of [...reader.packs].reverse()) {
    if (pack.manifest) {
      manifest = pack.manifest;
      break;
    }
  }
  const merged: PackManifest = {
    schema: MANIFEST_SCHEMA,
    name: manifest?.name ?? 'ItemFrame merged pack',
    ...(manifest?.minecraft ? { minecraft: manifest.minecraft } : {}),
    ...(manifest?.packFormat !== undefined ? { packFormat: manifest.packFormat } : {}),
    generatedAt: new Date().toISOString(),
    generator: 'itemframe-cli',
    sources: inputs.map((input) => ({ name: input })),
    ...(manifest?.namespaces ? { namespaces: manifest.namespaces } : {}),
    ...(manifest?.features ? { features: manifest.features } : {}),
    ...(manifest?.indexes ? { indexes: manifest.indexes } : {}),
  };
  await writeJson(join(out, 'pack.json'), merged, true);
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
