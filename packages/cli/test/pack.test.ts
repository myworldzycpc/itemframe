import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildPack,
  globMatch,
  mergePacks,
  prepareFilters,
  resolveBuildSources,
  validatePack,
} from '../src/index.ts';
import { classifyCreativeTabs, normalizeCreativeTabs } from '../src/indexers.ts';
import { parseArgs, run } from '../src/bin.ts';
import { MemorySource, createHasherSource } from '@itemframe/assets';

const scratch: string[] = [];

/** Make a throwaway directory that is removed after the suite. */
async function makeScratch(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `itemframe-${prefix}-`));
  scratch.push(dir);
  return dir;
}

/** Write a file, creating its parent directories. */
async function write(path: string, content: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, content, 'utf8');
}

/** A minimal but realistic pack source tree. */
async function makeClientPack(): Promise<string> {
  const root = await makeScratch('client');

  await write(
    join(root, 'assets/minecraft/models/item/test_sword.json'),
    JSON.stringify({ parent: 'minecraft:item/handheld', textures: { layer0: 'minecraft:item/test_sword' } }),
  );
  await write(
    join(root, 'assets/minecraft/models/item/handheld.json'),
    JSON.stringify({ parent: 'minecraft:builtin/generated' }),
  );
  await write(
    join(root, 'assets/minecraft/items/test_pickaxe.json'),
    JSON.stringify({ model: { type: 'minecraft:model', model: 'minecraft:item/test_sword' } }),
  );
  await write(
    join(root, 'assets/minecraft/lang/en_us.json'),
    JSON.stringify({ 'item.minecraft.test_sword': 'Test Sword', 'item.minecraft.stick': 'Stick' }),
  );
  await write(
    join(root, 'assets/minecraft/textures/item/test_sword.png'),
    'not-a-real-png',
  );
  await write(
    join(root, 'data/minecraft/recipe/test_sword.json'),
    JSON.stringify({
      type: 'minecraft:crafting_shaped',
      pattern: ['X', 'X', '/'],
      key: { X: { item: 'minecraft:iron_ingot' }, '/': { item: 'minecraft:stick' } },
      result: { id: 'minecraft:test_sword', count: 1 },
    }),
  );
  await write(
    join(root, 'data/minecraft/tags/item/planks.json'),
    JSON.stringify({ values: ['minecraft:oak_planks', 'minecraft:spruce_planks'] }),
  );
  await write(
    join(root, 'pack.mcmeta'),
    JSON.stringify({ pack: { pack_format: 55, description: 'fixture' } }),
  );
  return root;
}

/** A mod-style resource pack in the `elements-plus` namespace. */
async function makeElementsPack(): Promise<string> {
  const root = await makeScratch('elements');
  await write(
    join(root, 'assets/elements-plus/models/item/steel_pipe.json'),
    JSON.stringify({ parent: 'minecraft:item/handheld' }),
  );
  await write(
    join(root, 'assets/elements-plus/items/steel_pipe.json'),
    JSON.stringify({ model: { type: 'minecraft:model', model: 'elements-plus:item/steel_pipe' } }),
  );
  await write(join(root, 'assets/elements-plus/textures/item/steel_pipe.png'), 'png');
  await write(
    join(root, 'data/elements-plus/recipe/steel_pipe.json'),
    JSON.stringify({
      type: 'minecraft:crafting_shaped',
      pattern: ['X'],
      key: { X: { item: 'minecraft:iron_ingot' } },
      result: { id: 'elements-plus:steel_pipe', count: 1 },
    }),
  );
  await write(
    join(root, 'data/elements-plus/tags/item/steel_pipes.json'),
    JSON.stringify({ values: ['elements-plus:steel_pipe'] }),
  );
  return root;
}

/** Content hash used by the fake `.minecraft/assets` store (sha1 shaped). */
const LANG_HASH = `de1ae4${'4'.repeat(34)}`;
const MODEL_HASH = `ab12cd${'5'.repeat(34)}`;

/** A fake content-addressed asset store: zh_cn lang plus one model. */
function makeHashedSource() {
  const objects = new MemorySource(
    {
      [`objects/de/${LANG_HASH}`]: JSON.stringify({
        'item.steel_pipe': 'Steel Pipe',
        'item.iron_ingot': 'Iron Ingot',
      }),
      [`objects/ab/${MODEL_HASH}`]: JSON.stringify({ parent: 'minecraft:item/generated' }),
    },
    { name: 'objects' },
  );
  return createHasherSource(
    objects,
    {
      objects: {
        'minecraft/lang/zh_cn.json': { hash: LANG_HASH, size: 64 },
        'minecraft/models/item/steel_pipe.json': { hash: MODEL_HASH, size: 40 },
      },
    },
    { name: 'assets-36' },
  );
}

/** Content hashes for the on-disk `.minecraft/assets` fixture (sha1 shaped). */
const ASSET_ZH_HASH = `0a1b2c${'6'.repeat(34)}`;
const ASSET_EN_HASH = `0d2e3f${'7'.repeat(34)}`;
const ASSET_SOUND_HASH = `0e4f5a${'8'.repeat(34)}`;

/**
 * An on-disk `.minecraft/assets` store: zh_cn language (which the client jar
 * fixture lacks), an en_us language file that *overlaps* the jar (to prove the
 * asset store wins), and a sound.
 */
async function makeMinecraftAssets(): Promise<string> {
  const root = await makeScratch('minecraft-assets');
  const objects: Record<string, string> = {
    [`objects/${ASSET_ZH_HASH.slice(0, 2)}/${ASSET_ZH_HASH}`]: JSON.stringify({
      'item.minecraft.test_sword': '测试剑',
      'item.minecraft.stick': '木棍',
    }),
    [`objects/${ASSET_EN_HASH.slice(0, 2)}/${ASSET_EN_HASH}`]: JSON.stringify({
      'item.minecraft.test_sword': 'Asset Store Sword',
    }),
    [`objects/${ASSET_SOUND_HASH.slice(0, 2)}/${ASSET_SOUND_HASH}`]: 'OggS-fake-sound-bytes',
  };
  for (const [path, data] of Object.entries(objects)) await write(join(root, path), data);
  await write(
    join(root, 'indexes/36.json'),
    JSON.stringify({
      objects: {
        'minecraft/lang/zh_cn.json': { hash: ASSET_ZH_HASH, size: 72 },
        'minecraft/lang/en_us.json': { hash: ASSET_EN_HASH, size: 44 },
        'minecraft/sounds/random/click.ogg': { hash: ASSET_SOUND_HASH, size: 22 },
      },
    }),
  );
  return root;
}

/**
 * A mod-jar-shaped tree for `elements-plus`, mirroring the real jar's layout:
 * `steel_pipe` plus `steel_pipe_i` / `rust_steel_pipe` / `waxed_steel_pipe`
 * neighbours, recipes under `recipe/crafting/`, and per-namespace lang files.
 *
 * The `steel_pipe_i` / `steel_pipe_from_rust` names are the prefix-glob trap:
 * `--include-id elements-plus:steel_pipe` must not pull them in.
 */
async function makeElementsMod(): Promise<string> {
  const root = await makeScratch('elements-mod');
  const files: Record<string, string> = {
    'assets/elements-plus/blockstates/steel_pipe.json': JSON.stringify({
      variants: { '': { model: 'elements-plus:item/steel_pipe' } },
    }),
    'assets/elements-plus/blockstates/steel_pipe_i.json': JSON.stringify({
      variants: { '': { model: 'elements-plus:item/steel_pipe_i' } },
    }),
    'assets/elements-plus/models/item/steel_pipe.json': JSON.stringify({
      parent: 'minecraft:item/handheld',
    }),
    'assets/elements-plus/models/block/steel_pipe.json': JSON.stringify({
      parent: 'minecraft:block/cube_all',
      textures: { all: 'elements-plus:block/steel_pipe' },
    }),
    'assets/elements-plus/models/item/steel_pipe_i.json': JSON.stringify({
      parent: 'minecraft:item/handheld',
    }),
    'assets/elements-plus/models/item/rust_steel_pipe.json': JSON.stringify({
      parent: 'minecraft:item/handheld',
    }),
    'assets/elements-plus/models/item/waxed_steel_pipe.json': JSON.stringify({
      parent: 'minecraft:item/handheld',
    }),
    'assets/elements-plus/textures/item/steel_pipe.png': 'png-steel',
    'assets/elements-plus/textures/block/steel_pipe.png': 'png-steel-block',
    'assets/elements-plus/textures/item/steel_pipe_i.png': 'png-steel-i',
    'assets/elements-plus/textures/item/rust_steel_pipe.png': 'png-rust',
    'assets/elements-plus/textures/item/waxed_steel_pipe.png': 'png-waxed',
    'assets/elements-plus/lang/en_us.json': JSON.stringify({
      'item.elements-plus.steel_pipe': 'Steel Pipe',
    }),
    'assets/elements-plus/lang/zh_cn.json': JSON.stringify({
      'item.elements-plus.steel_pipe': '钢管',
    }),
    'data/elements-plus/recipe/crafting/steel_pipe.json': JSON.stringify({
      type: 'minecraft:crafting_shaped',
      pattern: ['X'],
      key: { X: { item: 'minecraft:iron_ingot' } },
      result: { id: 'elements-plus:steel_pipe', count: 1 },
    }),
    'data/elements-plus/recipe/crafting/steel_pipe_i.json': JSON.stringify({
      type: 'minecraft:crafting_shaped',
      pattern: ['X'],
      key: { X: { item: 'minecraft:iron_ingot' } },
      result: { id: 'elements-plus:steel_pipe_i', count: 1 },
    }),
    'data/elements-plus/recipe/crafting/steel_pipe_from_rust.json': JSON.stringify({
      type: 'minecraft:crafting_shapeless',
      ingredients: [{ item: 'elements-plus:rust_steel_pipe' }],
      result: { id: 'elements-plus:steel_pipe', count: 1 },
    }),
    'data/elements-plus/recipe/crafting/rust_steel_pipe.json': JSON.stringify({
      type: 'minecraft:crafting_shaped',
      pattern: ['X'],
      key: { X: { item: 'minecraft:iron_ingot' } },
      result: { id: 'elements-plus:rust_steel_pipe', count: 1 },
    }),
  };
  for (const [path, data] of Object.entries(files)) await write(join(root, path), data);
  return root;
}

after(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});describe('argument parsing', () => {
  it('collects the command path', () => {
    const parsed = parseArgs(['pack', 'build', '--client', 'a.jar']);
    assert.deepEqual(parsed.command, ['pack', 'build']);
    assert.equal(parsed.flags.client, 'a.jar');
  });

  it('supports repeated flags as a list', () => {
    const parsed = parseArgs(['pack', 'build', '--mods', 'a.jar', '--mods', 'b.jar']);
    assert.deepEqual(parsed.flags.mods, ['a.jar', 'b.jar']);
  });

  it('supports --key=value and booleans', () => {
    const parsed = parseArgs(['pack', 'build', '--out=dist', '--clean']);
    assert.equal(parsed.flags.out, 'dist');
    assert.equal(parsed.flags.clean, true);
  });

  it('collects positionals after the command', () => {
    const parsed = parseArgs(['pack', 'merge', './a', './b', '--out', 'x']);
    assert.deepEqual(parsed.positionals, ['./a', './b']);
  });

  it('collects repeated build filter flags', () => {
    const parsed = parseArgs([
      'pack',
      'build',
      '--include-namespace',
      'a',
      '--include-namespace',
      'b',
      '--include-path',
      'assets/**',
      '--exclude-path',
      '**/*.ogg',
      '--include-id',
      'minecraft:stone',
      '--out',
      'dist',
    ]);
    assert.deepEqual(parsed.flags['include-namespace'], ['a', 'b']);
    assert.equal(parsed.flags['include-path'], 'assets/**');
    assert.equal(parsed.flags['exclude-path'], '**/*.ogg');
    assert.equal(parsed.flags['include-id'], 'minecraft:stone');
  });

  it('parses the asset-store flags', () => {
    const parsed = parseArgs(['pack', 'build', '--assets-root', './assets', '--asset-index', '36']);
    assert.equal(parsed.flags['assets-root'], './assets');
    assert.equal(parsed.flags['asset-index'], '36');
  });
});

describe('pack build', () => {
  it('copies assets and data and writes indexes', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    const report = await buildPack({ client, out, locale: 'en_us' });

    assert.equal(report.indexes.items.includes('minecraft:test_sword'), true);
    assert.equal(report.indexes.items.includes('minecraft:test_pickaxe'), true);
    assert.equal(report.indexes.names['item.minecraft.test_sword'], 'Test Sword');
    assert.deepEqual(report.indexes.tags['minecraft:planks'], [
      'minecraft:oak_planks',
      'minecraft:spruce_planks',
    ]);
    assert.equal(report.manifest.minecraft, undefined);
    assert.equal(report.manifest.packFormat, 55);
    assert.equal(report.manifest.schema, 1);
    assert.ok(report.files >= 4);

    assert.ok(existsSync(join(out, 'assets/minecraft/models/item/test_sword.json')));
    assert.ok(existsSync(join(out, 'data/minecraft/recipe/test_sword.json')));
    assert.ok(existsSync(join(out, 'pack.json')));
    assert.ok(existsSync(join(out, 'pack.mcmeta')));

    const manifest = JSON.parse(await readFile(join(out, 'pack.json'), 'utf8')) as {
      schema: number;
      indexes: Record<string, string>;
      features: string[];
    };
    assert.equal(manifest.schema, 1);
    assert.ok(manifest.indexes.items);
    assert.ok(manifest.features.includes('models'));

    const items = JSON.parse(await readFile(join(out, 'index/items.json'), 'utf8')) as string[];
    assert.ok(items.includes('minecraft:test_sword'));
  });

  it('builds a recipe index from data/recipe', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    const report = await buildPack({ client, out, skipRecipes: false });
    assert.ok(report.indexes.recipes, 'expected a recipe index');
    assert.equal(report.indexes.recipes.recipes.length, 1);
    const recipe = report.indexes.recipes.recipes[0];
    assert.equal(recipe.kind, 'shaped');
    assert.equal(recipe.outputs[0].id, 'minecraft:test_sword');
  });

  it('merges a host stack-size table into the index with namespaced keys', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    const limitsPath = join(await makeScratch('limits'), 'stack-limits.json');
    await write(limitsPath, JSON.stringify({ diamond_sword: 1, snowball: 16, 'mod:thing': 4, bad: 0 }));

    await buildPack({ client, out, stackLimits: limitsPath });
    const limits = JSON.parse(await readFile(join(out, 'index/stack-limits.json'), 'utf8')) as Record<string, number>;

    assert.equal(limits['minecraft:diamond_sword'], 1);
    assert.equal(limits['minecraft:snowball'], 16);
    assert.equal(limits['mod:thing'], 4);
    // A non-positive value is dropped rather than written as a zero limit.
    assert.equal(limits['minecraft:bad'], undefined);
  });

  it('rejects a stack-limit file that is not a JSON object', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    const limitsPath = join(await makeScratch('limits'), 'bad.json');
    await write(limitsPath, '[]');
    await assert.rejects(() => buildPack({ client, out, stackLimits: limitsPath }), /not a JSON object/);
  });
  it('lets a later source override a file from an earlier one', async () => {
    const client = await makeClientPack();
    const overlay = await makeScratch('overlay');
    await write(
      join(overlay, 'assets/minecraft/lang/en_us.json'),
      JSON.stringify({ 'item.minecraft.test_sword': 'Overridden Sword' }),
    );

    const out = await makeScratch('out');
    const report = await buildPack({ client, resourcePacks: [overlay], out });
    assert.equal(report.indexes.names['item.minecraft.test_sword'], 'Overridden Sword');
    // Files that only the base pack had are still present.
    assert.ok(existsSync(join(out, 'assets/minecraft/models/item/test_sword.json')));
  });

  it('records the version when given', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    const report = await buildPack({ client, out, version: '1.21.5' });
    assert.equal(report.manifest.minecraft, '1.21.5');
  });

  it('fails clearly with no inputs', async () => {
    const out = await makeScratch('out');
    await assert.rejects(() => buildPack({ out }), /no inputs/);
  });
});

describe('pack build asset store', () => {
  it('includes language and sounds from .minecraft/assets', async () => {
    const client = await makeClientPack();
    const assetsRoot = await makeMinecraftAssets();
    const out = await makeScratch('out');
    const report = await buildPack({ client, assetsRoot, assetIndex: '36', out, locale: 'en_us' });

    // zh_cn exists only in the asset store.
    const zh = JSON.parse(await readFile(join(out, 'assets/minecraft/lang/zh_cn.json'), 'utf8')) as Record<
      string,
      string
    >;
    assert.equal(zh['item.minecraft.test_sword'], '测试剑');
    assert.equal(existsSync(join(out, 'assets/minecraft/sounds/random/click.ogg')), true);

    // The asset store is the other half of vanilla, so it wins over the jar for
    // the en_us file both contain.
    assert.equal(report.indexes.names['item.minecraft.test_sword'], 'Asset Store Sword');

    const manifest = JSON.parse(await readFile(join(out, 'pack.json'), 'utf8')) as {
      sources: { name: string; kind?: string }[];
    };
    assert.ok(
      manifest.sources.some((source) => source.name === 'assets-36' && source.kind === 'asset-index'),
      'pack.json must record the asset-index source',
    );

    const validation = await validatePack(out);
    assert.equal(validation.ok, true, validation.errors.join('; '));
    assert.equal(validation.warnings.some((warning) => warning.includes('kind')), false);
  });

  it('stacks the asset store after the jar and before mods', async () => {
    const client = await makeClientPack();
    const assetsRoot = await makeMinecraftAssets();
    const out = await makeScratch('out');
    const sources = await resolveBuildSources({ client, assetsRoot, assetIndex: '36', out });
    assert.deepEqual(
      sources.map((source) => source.kind),
      ['directory', 'asset-index'],
    );
  });

  it('combines the asset store with namespace and path filters', async () => {
    const client = await makeClientPack();
    const assetsRoot = await makeMinecraftAssets();
    const out = await makeScratch('out');
    const report = await buildPack({
      client,
      assetsRoot,
      assetIndex: '36',
      out,
      locale: 'zh_cn',
      filters: {
        includeNamespaces: ['minecraft'],
        includePaths: ['assets/minecraft/lang/*'],
      },
    });

    assert.equal(existsSync(join(out, 'assets/minecraft/lang/zh_cn.json')), true);
    assert.equal(existsSync(join(out, 'assets/minecraft/lang/en_us.json')), true);
    // Only the language glob matched, so sounds, models and data are gone...
    assert.equal(existsSync(join(out, 'assets/minecraft/sounds/random/click.ogg')), false);
    assert.equal(existsSync(join(out, 'assets/minecraft/models/item/test_sword.json')), false);
    assert.deepEqual(report.indexes.models, []);
    // ...and the name index was built from the filtered view.
    assert.equal(report.indexes.names['item.minecraft.test_sword'], '测试剑');
  });

  it('requires --assets-root and --asset-index together', async () => {
    const client = await makeClientPack();
    const assetsRoot = await makeMinecraftAssets();
    const out = await makeScratch('out');

    await assert.rejects(
      () => buildPack({ client, assetsRoot, out }),
      /--assets-root and --asset-index must be given together/,
    );
    await assert.rejects(
      () => buildPack({ client, assetIndex: '36', out }),
      /--assets-root and --asset-index must be given together/,
    );
  });

  it('is reachable through the CLI flags', async () => {
    const client = await makeClientPack();
    const assetsRoot = await makeMinecraftAssets();
    const out = await makeScratch('out');

    const code = await run([
      'pack',
      'build',
      '--client',
      client,
      '--assets-root',
      assetsRoot,
      '--asset-index',
      '36',
      '--out',
      out,
    ]);
    assert.equal(code, 0);
    assert.equal(existsSync(join(out, 'assets/minecraft/lang/zh_cn.json')), true);
    assert.equal(existsSync(join(out, 'assets/minecraft/sounds/random/click.ogg')), true);
  });

  it('exits non-zero when only one asset flag is given', async () => {
    const client = await makeClientPack();
    const assetsRoot = await makeMinecraftAssets();
    const out = await makeScratch('out');

    const code = await run([
      'pack',
      'build',
      '--client',
      client,
      '--assets-root',
      assetsRoot,
      '--out',
      out,
    ]);
    assert.equal(code, 1);
  });
});

describe('pack validate', () => {
  it('accepts a freshly built pack', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    await buildPack({ client, out });
    const report = await validatePack(out);
    assert.equal(report.ok, true, report.errors.join('; '));
    assert.equal(report.manifest?.schema, 1);
    assert.ok(Object.keys(report.counts).length >= 4);
  });

  it('reports a missing manifest', async () => {
    const dir = await makeScratch('empty');
    const report = await validatePack(dir);
    assert.equal(report.ok, false);
    assert.match(report.errors[0], /pack\.json/);
  });

  it('reports a missing index file', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    await buildPack({ client, out });
    await rm(join(out, 'index/items.json'));
    const report = await validatePack(out);
    assert.equal(report.ok, false);
    assert.ok(report.errors.some((error) => error.includes('index/items.json')));
  });
});

describe('pack merge', () => {
  it('resolves overrides across packs', async () => {
    const base = await makeClientPack();
    const overlay = await makeScratch('overlay');
    await write(join(overlay, 'assets/minecraft/extra.json'), JSON.stringify({ added: true }));

    const out = await makeScratch('merged');
    const result = await mergePacks([base, overlay], out);
    assert.ok(result.files >= 4);
    assert.ok(existsSync(join(out, 'assets/minecraft/models/item/test_sword.json')));
    assert.ok(existsSync(join(out, 'assets/minecraft/extra.json')));
    assert.ok(existsSync(join(out, 'pack.json')));

    // Merge reindexes the merged tree, so the output is a usable prebuilt pack.
    const items = JSON.parse(await readFile(join(out, 'index/items.json'), 'utf8')) as string[];
    assert.ok(items.includes('minecraft:test_sword'));
    const validation = await validatePack(out);
    assert.equal(validation.ok, true, validation.errors.join('; '));
    assert.ok(validation.manifest?.indexes?.items);
  });

  it('keeps all vanilla items when merging filtered extras into an unfiltered base', async () => {
    const client = await makeClientPack();
    const assetsRoot = await makeMinecraftAssets();
    const mod = await makeElementsMod();

    // 1. Base: all of vanilla, plus language/sounds from the asset store.
    const base = await makeScratch('base');
    await buildPack({ client, assetsRoot, assetIndex: '36', out: base, locale: 'en_us' });

    // 2. Extras: only steel_pipe files (path heuristic) plus the mod's lang files,
    // which the id heuristic deliberately does not cover. The fixture is the
    // mod's extracted jar, so it enters as a pack directory (a real jar would be
    // passed to --mods the same way).
    const extras = await makeScratch('extras');
    const extrasReport = await buildPack({
      resourcePacks: [mod],
      out: extras,
      locale: 'en_us',
      filters: {
        includeIds: ['elements-plus:steel_pipe'],
        includePaths: ['assets/elements-plus/lang/*'],
      },
    });
    assert.deepEqual(extrasReport.indexes.items, ['elements-plus:steel_pipe']);
    assert.equal(existsSync(join(extras, 'assets/elements-plus/models/item/steel_pipe.json')), true);
    assert.equal(existsSync(join(extras, 'assets/elements-plus/lang/en_us.json')), true);
    // Only the basename `steel_pipe.*` matches; `steel_pipe_i`, `rust_` and
    // `waxed_` siblings are dropped, as is `steel_pipe_from_rust`.
    assert.equal(existsSync(join(extras, 'assets/elements-plus/models/item/steel_pipe_i.json')), false);
    assert.equal(existsSync(join(extras, 'assets/elements-plus/models/item/rust_steel_pipe.json')), false);
    assert.equal(existsSync(join(extras, 'assets/elements-plus/models/item/waxed_steel_pipe.json')), false);
    assert.equal(existsSync(join(extras, 'data/elements-plus/recipe/crafting/steel_pipe_from_rust.json')), false);

    // 3. Merge: the supported way to combine a filtered extras pack with a full base.
    const site = await makeScratch('site');
    await mergePacks([base, extras], site);

    // Vanilla is complete...
    assert.equal(existsSync(join(site, 'assets/minecraft/models/item/test_sword.json')), true);
    assert.equal(existsSync(join(site, 'assets/minecraft/lang/zh_cn.json')), true);
    assert.equal(existsSync(join(site, 'assets/minecraft/sounds/random/click.ogg')), true);
    // ...the selected mod item is there with its recipe and lang files...
    assert.equal(existsSync(join(site, 'assets/elements-plus/models/item/steel_pipe.json')), true);
    assert.equal(existsSync(join(site, 'assets/elements-plus/textures/item/steel_pipe.png')), true);
    assert.equal(existsSync(join(site, 'assets/elements-plus/lang/en_us.json')), true);
    assert.equal(existsSync(join(site, 'data/elements-plus/recipe/crafting/steel_pipe.json')), true);
    // ...and its steel_pipe_i / rust_ / waxed_ neighbours are not.
    assert.equal(existsSync(join(site, 'assets/elements-plus/models/item/steel_pipe_i.json')), false);
    assert.equal(existsSync(join(site, 'assets/elements-plus/models/item/rust_steel_pipe.json')), false);
    assert.equal(existsSync(join(site, 'assets/elements-plus/models/item/waxed_steel_pipe.json')), false);
    assert.equal(existsSync(join(site, 'data/elements-plus/recipe/crafting/rust_steel_pipe.json')), false);

    const items = JSON.parse(await readFile(join(site, 'index/items.json'), 'utf8')) as string[];
    assert.ok(items.includes('minecraft:test_sword'), 'vanilla item survived the merge');
    assert.ok(items.includes('minecraft:test_pickaxe'));
    assert.deepEqual(
      items.filter((id) => id.startsWith('elements-plus:')),
      ['elements-plus:steel_pipe'],
    );

    const models = JSON.parse(await readFile(join(site, 'index/models.json'), 'utf8')) as string[];
    assert.ok(models.includes('minecraft:item/test_sword'));
    assert.ok(models.includes('elements-plus:item/steel_pipe'));
    assert.ok(models.includes('elements-plus:block/steel_pipe'));
    assert.equal(models.includes('elements-plus:item/steel_pipe_i'), false);
    assert.equal(models.some((id) => /(rust_|waxed_)steel_pipe/.test(id)), false);

    const recipes = JSON.parse(await readFile(join(site, 'index/recipes.json'), 'utf8')) as {
      recipes: Record<string, unknown>;
    };
    assert.ok('minecraft:test_sword' in recipes.recipes);
    assert.ok('elements-plus:crafting/steel_pipe' in recipes.recipes);
    assert.equal('elements-plus:crafting/steel_pipe_i' in recipes.recipes, false);
    assert.equal('elements-plus:crafting/steel_pipe_from_rust' in recipes.recipes, false);

    // Name and stack-limit indexes were rebuilt from the merged tree as well.
    const names = JSON.parse(await readFile(join(site, 'index/names.en_us.json'), 'utf8')) as Record<
      string,
      string
    >;
    assert.equal(names['item.minecraft.test_sword'], 'Asset Store Sword');

    const validation = await validatePack(site);
    assert.equal(validation.ok, true, validation.errors.join('; '));
    assert.ok(validation.manifest?.indexes?.items);
    assert.ok(validation.manifest?.indexes?.recipes);
  });
});

describe('glob filters', () => {
  it('matches * and ? within a segment and ** across segments', () => {
    assert.equal(globMatch('assets/minecraft/models/*', 'assets/minecraft/models/item/x.json'), false);
    assert.equal(globMatch('assets/minecraft/models/*', 'assets/minecraft/models/x.json'), true);
    assert.equal(globMatch('assets/minecraft/models/**', 'assets/minecraft/models/item/x.json'), true);
    assert.equal(globMatch('**/*.ogg', 'assets/minecraft/sounds/random/click.ogg'), true);
    assert.equal(globMatch('**/*.ogg', 'click.ogg'), true);
    assert.equal(
      globMatch('assets/minecraft/**/steel_pipe*', 'assets/minecraft/models/item/steel_pipe.json'),
      true,
    );
    // `**` before `/` also matches zero directories.
    assert.equal(globMatch('assets/minecraft/**/steel_pipe*', 'assets/minecraft/steel_pipe.json'), true);
    assert.equal(
      globMatch('assets/minecraft/textures/item/?.png', 'assets/minecraft/textures/item/a.png'),
      true,
    );
    assert.equal(
      globMatch('assets/minecraft/textures/item/?.png', 'assets/minecraft/textures/item/ab.png'),
      false,
    );
    // The dot after `<path>` is what makes an include-id pattern exact.
    assert.equal(globMatch('assets/x/**/steel_pipe.*', 'assets/x/models/item/steel_pipe.json'), true);
    assert.equal(globMatch('assets/x/**/steel_pipe.*', 'assets/x/models/item/steel_pipe_i.json'), false);
  });

  it('compiles a filter set into one keep predicate', () => {
    const prepared = prepareFilters({
      includeNamespaces: ['Minecraft'],
      includePaths: ['assets/minecraft/lang/**'],
      excludePaths: ['**/en_us.json'],
    });
    assert.equal(prepared.active, true);
    assert.deepEqual(prepared.filters, {
      includeNamespaces: ['minecraft'],
      includePaths: ['assets/minecraft/lang/**'],
      excludePaths: ['**/en_us.json'],
    });

    assert.equal(prepared.keep('assets/minecraft/lang/zh_cn.json'), true);
    assert.equal(prepared.keep('assets/minecraft/lang/en_us.json'), false);
    // The namespace filter applies even when the glob would match.
    assert.equal(prepared.keep('assets/other/lang/zh_cn.json'), false);
    // Include filters exclude paths no glob matched...
    assert.equal(prepared.keep('data/minecraft/recipe/x.json'), false);
    // ...but pack metadata always passes, or the build could not read pack.mcmeta.
    assert.equal(prepared.keep('pack.mcmeta'), true);
    assert.equal(prepared.keep('pack.json'), true);

    const none = prepareFilters();
    assert.equal(none.active, false);
    assert.deepEqual(none.filters, {});
    assert.equal(none.keep('data/minecraft/recipe/x.json'), true);
  });

  it('derives include-id patterns that match the exact file name, not a prefix', () => {
    const prepared = prepareFilters({ includeIds: ['elements-plus:steel_pipe'] });
    assert.deepEqual(prepared.filters, { includeIds: ['elements-plus:steel_pipe'] });
    // Every kind of file named exactly after the id, at any depth.
    assert.equal(prepared.keep('assets/elements-plus/models/item/steel_pipe.json'), true);
    assert.equal(prepared.keep('assets/elements-plus/models/block/steel_pipe.json'), true);
    assert.equal(prepared.keep('assets/elements-plus/blockstates/steel_pipe.json'), true);
    assert.equal(prepared.keep('assets/elements-plus/textures/item/steel_pipe.png'), true);
    assert.equal(prepared.keep('assets/elements-plus/textures/block/steel_pipe.png'), true);
    assert.equal(prepared.keep('data/elements-plus/recipe/crafting/steel_pipe.json'), true);
    // A file named exactly after the id (no extension) is kept too.
    assert.equal(prepared.keep('assets/elements-plus/textures/item/steel_pipe'), true);
    // The `steel_pipe_*` / `*_steel_pipe` family is NOT: the dot after the path
    // is what makes the match exact, so `steel_pipe_i` never matches.
    assert.equal(prepared.keep('assets/elements-plus/models/item/steel_pipe_i.json'), false);
    assert.equal(prepared.keep('assets/elements-plus/models/item/steel_pipe_l.json'), false);
    assert.equal(prepared.keep('assets/elements-plus/models/item/steel_pipe_foo.json'), false);
    assert.equal(prepared.keep('assets/elements-plus/models/item/rust_steel_pipe.json'), false);
    assert.equal(prepared.keep('assets/elements-plus/models/item/waxed_steel_pipe.json'), false);
    assert.equal(prepared.keep('data/elements-plus/recipe/crafting/steel_pipe_from_rust.json'), false);
    assert.equal(prepared.keep('data/elements-plus/tags/item/steel_pipes.json'), false);
    assert.equal(prepared.keep('assets/elements-plus/models/item/steel_gear.json'), false);
    // Wrong namespace.
    assert.equal(prepared.keep('assets/minecraft/models/item/steel_pipe.json'), false);
  });

  it('derives an include-id pattern for a nested path', () => {
    const prepared = prepareFilters({ includeIds: ['minecraft:block/stone'] });
    assert.equal(prepared.keep('assets/minecraft/models/block/stone.json'), true);
    assert.equal(prepared.keep('assets/minecraft/textures/block/stone.png'), true);
    assert.equal(prepared.keep('data/minecraft/recipe/block/stone.json'), true);
    // The id's path includes the `block/` segment, so a file with the same
    // basename under another folder does not match.
    assert.equal(prepared.keep('assets/minecraft/blockstates/stone.json'), false);
    // Only the nested `block/stone` path matches, not a bare `stone` file...
    assert.equal(prepared.keep('assets/minecraft/models/item/stone.json'), false);
    // ...and not longer basenames in the same folder.
    assert.equal(prepared.keep('assets/minecraft/models/block/stone_bricks.json'), false);
    assert.equal(prepared.keep('assets/minecraft/models/block/smooth_stone.json'), false);
    assert.equal(prepared.keep('assets/other/models/block/stone.json'), false);
  });

  it('normalizes a bare id to the minecraft namespace', () => {
    const prepared = prepareFilters({ includeIds: ['steel_pipe'] });
    assert.deepEqual(prepared.filters.includeIds, ['minecraft:steel_pipe']);
    assert.equal(prepared.keep('assets/minecraft/models/item/steel_pipe.json'), true);
  });

  it('rejects invalid filter values', () => {
    assert.throws(() => prepareFilters({ includeNamespaces: ['Not A Namespace'] }), /Invalid namespace/);
    assert.throws(() => prepareFilters({ includePaths: [''] }), /non-empty glob/);
    assert.throws(() => prepareFilters({ includeIds: ['minecraft:Not A Path'] }), /Invalid path/);
  });
});

describe('pack build filters', () => {
  it('--include-namespace drops every other namespace', async () => {
    const client = await makeClientPack();
    const elements = await makeElementsPack();
    const out = await makeScratch('out');
    const report = await buildPack({
      client,
      resourcePacks: [elements],
      out,
      filters: { includeNamespaces: ['elements-plus'] },
    });

    assert.deepEqual(report.indexes.models, ['elements-plus:item/steel_pipe']);
    assert.deepEqual(report.indexes.items, ['elements-plus:steel_pipe']);
    assert.deepEqual(report.indexes.names, {});
    assert.equal(existsSync(join(out, 'assets/elements-plus/models/item/steel_pipe.json')), true);
    assert.equal(existsSync(join(out, 'assets/minecraft/models/item/test_sword.json')), false);
    assert.equal(existsSync(join(out, 'data/elements-plus/recipe/steel_pipe.json')), true);
    assert.equal(existsSync(join(out, 'data/minecraft/recipe/test_sword.json')), false);

    const manifest = JSON.parse(await readFile(join(out, 'pack.json'), 'utf8')) as {
      filters?: unknown;
      namespaces?: string[];
    };
    assert.deepEqual(manifest.filters, { includeNamespaces: ['elements-plus'] });
    assert.deepEqual(manifest.namespaces, ['elements-plus']);

    const validation = await validatePack(out);
    assert.equal(validation.ok, true, validation.errors.join('; '));
    assert.equal(validation.warnings.some((warning) => warning.includes('filters')), false);
  });

  it('--include-path keeps only matching files, and indexes see the same view', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    const report = await buildPack({
      client,
      out,
      filters: { includePaths: ['assets/minecraft/models/**'] },
    });

    assert.deepEqual(report.indexes.models, ['minecraft:item/handheld', 'minecraft:item/test_sword']);
    assert.ok(report.indexes.items.includes('minecraft:test_sword'));
    assert.equal(report.indexes.items.includes('minecraft:test_pickaxe'), false);
    assert.deepEqual(report.indexes.names, {});
    assert.deepEqual(report.indexes.tags, {});

    assert.equal(existsSync(join(out, 'assets/minecraft/models/item/test_sword.json')), true);
    assert.equal(existsSync(join(out, 'assets/minecraft/textures/item/test_sword.png')), false);
    assert.equal(existsSync(join(out, 'assets/minecraft/lang/en_us.json')), false);
    assert.equal(existsSync(join(out, 'data/minecraft/recipe/test_sword.json')), false);

    const manifest = JSON.parse(await readFile(join(out, 'pack.json'), 'utf8')) as {
      filters?: unknown;
      packFormat?: number;
    };
    assert.deepEqual(manifest.filters, { includePaths: ['assets/minecraft/models/**'] });
    // Metadata still passes the filter, so the manifest keeps its packFormat.
    assert.equal(manifest.packFormat, 55);
  });

  it('--exclude-path wins over include-path', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    await buildPack({
      client,
      out,
      filters: {
        includePaths: ['assets/minecraft/**'],
        excludePaths: ['assets/minecraft/textures/**'],
      },
    });

    assert.equal(existsSync(join(out, 'assets/minecraft/models/item/test_sword.json')), true);
    assert.equal(existsSync(join(out, 'assets/minecraft/textures/item/test_sword.png')), false);
  });

  it('--include-id keeps the exact-name files and drops unrelated ones', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    const report = await buildPack({
      client,
      out,
      filters: { includeIds: ['minecraft:test_sword'] },
    });

    assert.deepEqual(report.indexes.models, ['minecraft:item/test_sword']);
    assert.deepEqual(report.indexes.items, ['minecraft:test_sword']);
    assert.deepEqual(report.indexes.names, {});
    assert.deepEqual(report.indexes.tags, {});
    assert.equal(report.indexes.recipes?.recipes.length, 1);

    assert.equal(existsSync(join(out, 'assets/minecraft/models/item/test_sword.json')), true);
    assert.equal(existsSync(join(out, 'assets/minecraft/textures/item/test_sword.png')), true);
    assert.equal(existsSync(join(out, 'data/minecraft/recipe/test_sword.json')), true);
    // Files whose path is not tied to the id are dropped: the documented
    // limitation of a path heuristic rather than a dependency walk.
    assert.equal(existsSync(join(out, 'assets/minecraft/models/item/handheld.json')), false);
    assert.equal(existsSync(join(out, 'assets/minecraft/items/test_pickaxe.json')), false);
    assert.equal(existsSync(join(out, 'assets/minecraft/lang/en_us.json')), false);
    assert.equal(existsSync(join(out, 'data/minecraft/tags/item/planks.json')), false);

    const manifest = JSON.parse(await readFile(join(out, 'pack.json'), 'utf8')) as { filters?: unknown };
    assert.deepEqual(manifest.filters, { includeIds: ['minecraft:test_sword'] });
  });

  it('--include-id keeps only the exact file, not the prefix family', async () => {
    const mod = await makeElementsMod();
    const out = await makeScratch('out');
    const report = await buildPack({
      resourcePacks: [mod],
      out,
      filters: { includeIds: ['elements-plus:steel_pipe'] },
    });

    // The item's own files, across assets and data.
    for (const path of [
      'assets/elements-plus/blockstates/steel_pipe.json',
      'assets/elements-plus/models/item/steel_pipe.json',
      'assets/elements-plus/models/block/steel_pipe.json',
      'assets/elements-plus/textures/item/steel_pipe.png',
      'assets/elements-plus/textures/block/steel_pipe.png',
      'data/elements-plus/recipe/crafting/steel_pipe.json',
    ]) {
      assert.equal(existsSync(join(out, path)), true, `${path} should be kept`);
    }
    // The `steel_pipe_*` / `*_steel_pipe` family is not: a prefix glob would
    // have pulled all of these in.
    for (const path of [
      'assets/elements-plus/blockstates/steel_pipe_i.json',
      'assets/elements-plus/models/item/steel_pipe_i.json',
      'assets/elements-plus/textures/item/steel_pipe_i.png',
      'assets/elements-plus/models/item/rust_steel_pipe.json',
      'assets/elements-plus/models/item/waxed_steel_pipe.json',
      'assets/elements-plus/textures/item/rust_steel_pipe.png',
      'assets/elements-plus/textures/item/waxed_steel_pipe.png',
      'data/elements-plus/recipe/crafting/steel_pipe_i.json',
      'data/elements-plus/recipe/crafting/steel_pipe_from_rust.json',
      'data/elements-plus/recipe/crafting/rust_steel_pipe.json',
      'assets/elements-plus/lang/en_us.json',
    ]) {
      assert.equal(existsSync(join(out, path)), false, `${path} should be dropped`);
    }

    // Indexes are built from the same filtered view, so they only advertise the
    // exact item.
    assert.deepEqual(report.indexes.items, ['elements-plus:steel_pipe']);
    assert.deepEqual(report.indexes.models, [
      'elements-plus:block/steel_pipe',
      'elements-plus:item/steel_pipe',
    ]);
    assert.deepEqual(report.indexes.names, {});
    assert.equal(report.indexes.recipes?.recipes.length, 1);
    assert.deepEqual(Object.keys(report.indexes.rawRecipes), ['elements-plus:crafting/steel_pipe']);
  });

  it('applies filters to a hashed asset source as well', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    const report = await buildPack({
      client,
      sources: [makeHashedSource()],
      out,
      locale: 'zh_cn',
      filters: { includePaths: ['assets/minecraft/lang/**'] },
    });

    assert.deepEqual(report.indexes.names, {
      'item.steel_pipe': 'Steel Pipe',
      'item.iron_ingot': 'Iron Ingot',
    });
    assert.deepEqual(report.indexes.models, []);
    assert.equal(existsSync(join(out, 'assets/minecraft/lang/zh_cn.json')), true);
    // The client jar's lang file matches the include too, so both survive.
    assert.equal(existsSync(join(out, 'assets/minecraft/lang/en_us.json')), true);
    assert.equal(existsSync(join(out, 'assets/minecraft/models/item/steel_pipe.json')), false);
    assert.equal(existsSync(join(out, 'assets/minecraft/models/item/test_sword.json')), false);

    const manifest = JSON.parse(await readFile(join(out, 'pack.json'), 'utf8')) as {
      filters?: unknown;
      sources: { name: string; kind?: string }[];
    };
    assert.deepEqual(manifest.filters, { includePaths: ['assets/minecraft/lang/**'] });
    assert.ok(manifest.sources.some((source) => source.kind === 'asset-index'));

    const validation = await validatePack(out);
    assert.equal(validation.ok, true, validation.errors.join('; '));
    assert.equal(validation.warnings.some((warning) => warning.includes('kind')), false);
  });

  it('omits the filters field when no filter is given', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    const report = await buildPack({ client, out });
    assert.equal(report.manifest.filters, undefined);
    const manifest = JSON.parse(await readFile(join(out, 'pack.json'), 'utf8')) as Record<string, unknown>;
    assert.equal('filters' in manifest, false);
  });

  it('rejects invalid filters before cleaning the output', async () => {
    const client = await makeClientPack();
    const out = await makeScratch('out');
    await buildPack({ client, out });
    const before = JSON.parse(await readFile(join(out, 'pack.json'), 'utf8')) as { schema: number };

    await assert.rejects(
      () => buildPack({ client, out, clean: true, filters: { includeIds: ['minecraft:Not A Path'] } }),
      /Invalid path/,
    );
    // `--clean` must not have run: the previous good build is still there.
    const after = JSON.parse(await readFile(join(out, 'pack.json'), 'utf8')) as { schema: number };
    assert.equal(after.schema, before.schema);
  });
});

describe('canonical creative tabs', () => {
  const universe = [
    'minecraft:stone',
    'minecraft:oak_planks',
    'minecraft:barrier',
    'minecraft:command_block',
    'minecraft:steel_pipe',
  ];

  it('fills defaults and keeps array order', () => {
    const tabs = normalizeCreativeTabs(
      [
        {
          id: 'building_blocks',
          title: 'itemGroup.buildingBlocks',
          icon: 'minecraft:stone',
          items: ['minecraft:stone'],
        },
        { id: 'elements-plus.steel_pipe', items: ['minecraft:steel_pipe'] },
      ],
      universe,
    );
    assert.deepEqual(
      tabs.map((tab) => [tab.id, tab.title, tab.icon, tab.items]),
      [
        ['building_blocks', 'itemGroup.buildingBlocks', 'minecraft:stone', ['minecraft:stone']],
        // Default title rule: `itemGroup.<id>`; an omitted icon means "first item".
        [
          'elements-plus.steel_pipe',
          'itemGroup.elements-plus.steel_pipe',
          undefined,
          ['minecraft:steel_pipe'],
        ],
        // Op items always end up in their own tab, appended last.
        ['op', 'itemGroup.op', undefined, ['minecraft:barrier', 'minecraft:command_block']],
      ],
    );
  });

  it('never lets op items appear in a player tab', () => {
    const tabs = normalizeCreativeTabs(
      [{ id: 'building_blocks', items: ['minecraft:stone', 'minecraft:barrier'] }],
      universe,
    );
    const building = tabs.find((tab) => tab.id === 'building_blocks');
    assert.deepEqual(building?.items, ['minecraft:stone']);
    const op = tabs.find((tab) => tab.id === 'op');
    assert.ok(op && op.items.includes('minecraft:barrier'));
  });

  it('drops unknown items and empty tabs', () => {
    const tabs = normalizeCreativeTabs(
      [
        { id: 'empty', items: ['minecraft:not_an_item'] },
        { id: 'real', items: ['minecraft:stone'] },
      ],
      universe,
    );
    // The op tab is always present when the universe has operator items.
    assert.deepEqual(tabs.map((tab) => tab.id), ['real', 'op']);
  });

  it('the heuristic classifier emits the same shape', () => {
    const tabs = classifyCreativeTabs(['minecraft:stone', 'minecraft:barrier'], {});
    assert.ok(tabs.length > 0);
    for (const tab of tabs) {
      assert.equal(typeof tab.id, 'string');
      assert.equal(typeof tab.title, 'string');
      assert.ok(Array.isArray(tab.items));
    }
    assert.ok(tabs.some((tab) => tab.id === 'op'));
  });
});
