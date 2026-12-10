import assert from 'node:assert/strict';
import test from 'node:test';
import { ItemFrameError } from '@itemframe/core';
import {
  assetPath,
  dataPath,
  hasPathPrefix,
  normalizeNamespace,
  normalizePath,
  splitAssetPath,
} from '../src/paths.ts';

test('assetPath builds canonical assets paths', () => {
  assert.equal(assetPath('models', 'diamond', 'json'), 'assets/minecraft/models/diamond.json');
  assert.equal(
    assetPath('models', 'minecraft:item/diamond_sword', '.json'),
    'assets/minecraft/models/item/diamond_sword.json',
  );
  assert.equal(
    assetPath('textures', 'myserver:item/coin', 'png'),
    'assets/myserver/textures/item/coin.png',
  );
  assert.equal(
    assetPath('blockstates', 'oak_stairs', 'json'),
    'assets/minecraft/blockstates/oak_stairs.json',
  );
});

test('assetPath normalizes namespace-less and uppercase ids', () => {
  assert.equal(assetPath('items', 'Diamond', 'json'), 'assets/minecraft/items/diamond.json');
  assert.equal(assetPath('items', 'MyPack:Diamond', 'json'), 'assets/mypack/items/diamond.json');
});

test('assetPath rejects invalid ids, kinds and extensions', () => {
  const invalid = (operation: () => unknown) =>
    assert.throws(
      operation,
      (error: unknown) =>
        error instanceof ItemFrameError && error.code === 'core/invalid-argument',
    );
  invalid(() => assetPath('models', '', 'json'));
  invalid(() => assetPath('models', 'minecraft:item/UPPER CASE', 'json'));
  invalid(() => assetPath('../models' as 'models', 'x', 'json'));
  invalid(() => assetPath('models', 'x', 'png/json'));
});

test('dataPath builds recipe and tag paths', () => {
  assert.equal(
    dataPath('recipe', 'minecraft:stick', 'json'),
    'data/minecraft/recipe/stick.json',
  );
  assert.equal(
    dataPath('tags/item', 'minecraft:planks', 'json'),
    'data/minecraft/tags/item/planks.json',
  );
  assert.equal(
    dataPath('loot_table', 'mymod:blocks/ruby', 'json'),
    'data/mymod/loot_table/blocks/ruby.json',
  );
});

test('normalizePath makes sources agree on separators and dot segments', () => {
  assert.equal(normalizePath('\\assets//minecraft/./models/../models/x.json'), 'assets/minecraft/models/x.json');
  assert.equal(normalizePath('/assets/minecraft/models/x.json'), 'assets/minecraft/models/x.json');
  assert.equal(normalizePath('assets/minecraft/models/'), 'assets/minecraft/models');
  assert.equal(normalizePath('./pack.mcmeta'), 'pack.mcmeta');
});

test('normalizePath never escapes the pack root', () => {
  assert.equal(normalizePath('../../etc/passwd'), 'etc/passwd');
  assert.equal(normalizePath('/'), '');
  assert.equal(normalizePath(''), '');
  assert.equal(normalizePath('.'), '');
});

test('hasPathPrefix matches on segment boundaries only', () => {
  assert.equal(hasPathPrefix('assets/minecraft/models/a.json', 'assets/minecraft/models'), true);
  assert.equal(hasPathPrefix('assets/minecraft/models', 'assets/minecraft/models'), true);
  assert.equal(hasPathPrefix('assets/minecraft/models/a.json', 'assets/minecraft/model'), false);
  assert.equal(hasPathPrefix('assets/minecraft/models/a.json', 'assets/'), true);
  assert.equal(hasPathPrefix('pack.mcmeta', ''), true);
});

test('splitAssetPath parses asset files', () => {
  assert.deepEqual(splitAssetPath('assets/minecraft/models/item/diamond.json'), {
    root: 'assets',
    namespace: 'minecraft',
    kind: 'models',
    path: 'item/diamond',
    extension: 'json',
    id: 'minecraft:item/diamond',
  });
  assert.deepEqual(splitAssetPath('assets/minecraft/textures/item/diamond.png'), {
    root: 'assets',
    namespace: 'minecraft',
    kind: 'textures',
    path: 'item/diamond',
    extension: 'png',
    id: 'minecraft:item/diamond',
  });
  assert.equal(
    splitAssetPath('assets/minecraft/textures/item/diamond.png.mcmeta')?.extension,
    'mcmeta',
  );
});

test('splitAssetPath parses slashed data kinds longest-first', () => {
  assert.equal(splitAssetPath('data/minecraft/tags/item/planks.json')?.kind, 'tags/item');
  assert.equal(splitAssetPath('data/minecraft/tags/item/planks.json')?.path, 'planks');
  assert.equal(splitAssetPath('data/minecraft/tags/block/stone.json')?.kind, 'tags/block');
  assert.equal(splitAssetPath('data/minecraft/tags/entity_type/zombie.json')?.kind, 'tags/entity_type');
  assert.equal(splitAssetPath('data/minecraft/recipe/stick.json')?.kind, 'recipe');
});

test('splitAssetPath rejects non-resource files', () => {
  assert.equal(splitAssetPath('pack.mcmeta'), null);
  assert.equal(splitAssetPath('pack.json'), null);
  assert.equal(splitAssetPath('assets/minecraft/unknown/x.json'), null);
  assert.equal(splitAssetPath('src/assets/minecraft/models/x.json'), null);
  // Extensionless files still belong to a known kind; enumeration filters by
  // extension separately.
  assert.equal(splitAssetPath('assets/minecraft/models/no-extension')?.extension, '');
});

test('normalizeNamespace canonicalizes and validates', () => {
  assert.equal(normalizeNamespace(' MineCraft '), 'minecraft');
  assert.equal(normalizeNamespace('my_pack-2'), 'my_pack-2');
  assert.throws(
    () => normalizeNamespace('bad namespace'),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'core/invalid-argument',
  );
  assert.throws(
    () => normalizeNamespace('bad/ns'),
    (error: unknown) => error instanceof ItemFrameError,
  );
});
