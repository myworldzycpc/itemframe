import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildPack, mergePacks, validatePack } from '../src/index.ts';
import { parseArgs } from '../src/bin.ts';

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

after(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

describe('argument parsing', () => {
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
  });
});
