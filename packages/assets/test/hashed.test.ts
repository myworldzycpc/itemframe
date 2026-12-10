import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ItemFrameError } from '@itemframe/core';
import {
  MemorySource,
  assetIndexPath,
  assetObjectPath,
  createHasherSource,
  createPackReader,
  createResourcePack,
  type PackDiagnostic,
} from '../src/index.ts';
import * as browserEntry from '../src/index.ts';
import { createAssetIndexSource } from '../src/node.ts';

/** Realistic sha1 length, so the path split is exercised the way a launcher store does it. */
const HASH_LANG = `de1ae4${'0'.repeat(34)}`;
const HASH_EN = `ab12cd${'1'.repeat(34)}`;
const HASH_SOUND = `ff00ff${'2'.repeat(34)}`;
const HASH_MISSING = `deadbeef${'3'.repeat(32)}`;

const LANG_KEY = 'minecraft/lang/zh_cn.json';
const EN_KEY = 'minecraft/lang/en_us.json';
const SOUND_KEY = 'minecraft/sounds/random/click.ogg';
const REALMS_KEY = 'realms/lang/en_us.json';

function storeWith(files: Record<string, string | Uint8Array>): MemorySource {
  return new MemorySource(files, { name: 'objects' });
}

function assertCode(code: string): (error: unknown) => boolean {
  return (error) => error instanceof ItemFrameError && error.code === code;
}

async function writeFixtureFile(root: string, path: string, data: string): Promise<void> {
  const full = join(root, ...path.split('/'));
  await mkdir(join(full, '..'), { recursive: true });
  await writeFile(full, data);
}

/** A minimal `.minecraft/assets` tree on disk. */
async function makeAssetsRoot(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'itemframe-assets-index-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await writeFixtureFile(
    root,
    'indexes/36.json',
    JSON.stringify({
      objects: {
        [LANG_KEY]: { hash: HASH_LANG, size: 11 },
        [EN_KEY]: { hash: HASH_EN, size: 9 },
        'minecraft/lang/missing.json': { hash: HASH_MISSING, size: 1 },
      },
    }),
  );
  await writeFixtureFile(root, assetObjectPath(HASH_LANG), '{"item.x":"X"}');
  await writeFixtureFile(root, assetObjectPath(HASH_EN), '{"item.x":"Y"}');
  return root;
}

test('asset index paths map keys into assets/<namespace>/', () => {
  assert.equal(assetIndexPath(LANG_KEY), 'assets/minecraft/lang/zh_cn.json');
  assert.equal(assetIndexPath(SOUND_KEY), 'assets/minecraft/sounds/random/click.ogg');
  // Old launcher stores ship namespaces that are not the pack's game namespace.
  assert.equal(assetIndexPath(REALMS_KEY), 'assets/realms/lang/en_us.json');
  // A bare key mirrors `splitId`, which defaults to the minecraft namespace.
  assert.equal(assetIndexPath('foo.json'), 'assets/minecraft/foo.json');
  assert.equal(assetIndexPath(''), '');
  // Windows separators in a hand-edited index must not produce a non-pack path.
  assert.equal(assetIndexPath('minecraft\\lang\\zh_cn.json'), 'assets/minecraft/lang/zh_cn.json');
});

test('asset object paths use the hash split', () => {
  assert.equal(assetObjectPath(HASH_LANG), `objects/de/${HASH_LANG}`);
});

test('hashed source reads bytes through the index', async () => {
  const source = createHasherSource(
    storeWith({
      [assetObjectPath(HASH_LANG)]: '{"a":"b"}',
      [assetObjectPath(HASH_SOUND)]: new Uint8Array([1, 2, 3]),
    }),
    { objects: { [LANG_KEY]: { hash: HASH_LANG }, [SOUND_KEY]: { hash: HASH_SOUND } } },
    { name: '36' },
  );

  assert.equal(source.kind, 'asset-index');
  assert.equal(source.name, '36');
  assert.equal(source.manifest, null);

  assert.equal(await source.has('assets/minecraft/lang/zh_cn.json'), true);
  assert.equal(await source.has('assets/minecraft/lang/en_us.json'), false);

  const lang = await source.read('assets/minecraft/lang/zh_cn.json');
  assert.equal(new TextDecoder().decode(lang ?? new Uint8Array()), '{"a":"b"}');
  assert.deepEqual([...(await source.read('assets/minecraft/sounds/random/click.ogg')) ?? []], [1, 2, 3]);

  // Paths that are not in the index are simply absent: the store is never listed.
  assert.equal(await source.read('assets/minecraft/models/item/stone.json'), null);
});

test('hashed source lists index keys under a prefix, sorted', async () => {
  const source = createHasherSource(storeWith({}), {
    objects: {
      [SOUND_KEY]: { hash: HASH_SOUND },
      [LANG_KEY]: { hash: HASH_LANG },
      [REALMS_KEY]: { hash: HASH_MISSING },
      [EN_KEY]: { hash: HASH_EN },
    },
  });

  assert.deepEqual(await source.list('assets/minecraft/lang'), [
    'assets/minecraft/lang/en_us.json',
    'assets/minecraft/lang/zh_cn.json',
  ]);
  assert.deepEqual(await source.list('assets/realms'), ['assets/realms/lang/en_us.json']);
  assert.deepEqual(await source.list('assets'), [
    'assets/minecraft/lang/en_us.json',
    'assets/minecraft/lang/zh_cn.json',
    'assets/minecraft/sounds/random/click.ogg',
    'assets/realms/lang/en_us.json',
  ]);
  assert.deepEqual(await source.list('assets/minecraft/model'), []);
  assert.deepEqual(await source.list('data'), []);
});

test('a missing object is reported once and treated as absent', async () => {
  const diagnostics: PackDiagnostic[] = [];
  const source = createHasherSource(storeWith({}), {
    objects: { [LANG_KEY]: { hash: HASH_MISSING } },
  }, {
    name: 'broken',
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  });

  assert.equal(await source.has('assets/minecraft/lang/zh_cn.json'), false);
  assert.equal(await source.read('assets/minecraft/lang/zh_cn.json'), null);
  assert.equal(diagnostics.length, 1);
  const diagnostic = diagnostics[0];
  assert.equal(diagnostic.severity, 'warning');
  assert.equal(diagnostic.code, 'pack/not-found');
  assert.equal(diagnostic.path, 'assets/minecraft/lang/zh_cn.json');
  assert.equal(diagnostic.source, 'broken');
  assert.match(diagnostic.message, /objects\/de\//);

  // Repeated lookups must not flood a build log.
  await source.read('assets/minecraft/lang/zh_cn.json');
  assert.equal(diagnostics.length, 1);
});

test('invalid index shapes reject with stable codes', () => {
  for (const index of [null, 42, {}, { objects: [] }, { objects: { [LANG_KEY]: {} } }]) {
    assert.throws(
      () => createHasherSource(storeWith({}), index),
      assertCode('pack/invalid-json'),
      JSON.stringify(index),
    );
  }
  // Hashes become store paths, so anything that is not lowercase hex is refused.
  for (const hash of ['../escape', 'DE1AE4', 42, 'de/ad']) {
    assert.throws(
      () => createHasherSource(storeWith({}), { objects: { [LANG_KEY]: { hash } } }),
      assertCode('pack/invalid-json'),
    );
  }
  // Unusable keys are content problems, not silent omissions.
  assert.throws(
    () => createHasherSource(storeWith({}), { objects: { '': { hash: HASH_LANG } } }),
    assertCode('pack/invalid-json'),
  );
});

test('virtual indexes are refused rather than silently empty', () => {
  assert.throws(
    () => createHasherSource(storeWith({}), { virtual: true, objects: { [LANG_KEY]: { hash: HASH_LANG } } }),
    assertCode('core/not-implemented'),
  );
});

test('a hashed source stacks like any other pack', async () => {
  const hashed = createHasherSource(
    storeWith({
      [assetObjectPath(HASH_LANG)]: '{"item.foo":"Foo"}',
      [assetObjectPath(HASH_EN)]: '{"item.foo":"Bar"}',
    }),
    { objects: { [LANG_KEY]: { hash: HASH_LANG }, [EN_KEY]: { hash: HASH_EN } } },
    { name: '36' },
  );
  const reader = createPackReader({ packs: [await createResourcePack(hashed)] });

  assert.deepEqual(await reader.language('minecraft', 'zh_cn'), { 'item.foo': 'Foo' });
  assert.deepEqual(await reader.list('assets/minecraft/lang'), [
    'assets/minecraft/lang/en_us.json',
    'assets/minecraft/lang/zh_cn.json',
  ]);
  assert.ok((await reader.listNamespaces()).includes('minecraft'));
});

test('createAssetIndexSource serves a .minecraft/assets tree', async (t) => {
  const root = await makeAssetsRoot(t);
  const diagnostics: PackDiagnostic[] = [];
  const source = await createAssetIndexSource({
    assetsRoot: root,
    indexId: '36',
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  });

  assert.equal(source.kind, 'asset-index');
  assert.equal(source.name, 'assets-36');
  assert.equal(new TextDecoder().decode(await source.read('assets/minecraft/lang/zh_cn.json') ?? new Uint8Array()), '{"item.x":"X"}');
  assert.deepEqual(await source.list('assets/minecraft/lang'), [
    'assets/minecraft/lang/en_us.json',
    'assets/minecraft/lang/missing.json',
    'assets/minecraft/lang/zh_cn.json',
  ]);

  // The index lists the file but the store does not have it: a partial install.
  assert.equal(await source.read('assets/minecraft/lang/missing.json'), null);
  assert.equal(diagnostics.length, 1);
  assert.match(diagnostics[0].message, /missing\.json/);
});

test('createAssetIndexSource accepts an indexId with the .json suffix', async (t) => {
  const root = await makeAssetsRoot(t);
  const source = await createAssetIndexSource({ assetsRoot: root, indexId: '36.json' });
  assert.equal(source.name, 'assets-36');
  assert.equal(await source.has('assets/minecraft/lang/zh_cn.json'), true);
});

test('createAssetIndexSource rejects missing, broken and escaping indexes', async (t) => {
  const root = await makeAssetsRoot(t);
  await assert.rejects(
    () => createAssetIndexSource({ assetsRoot: root, indexId: '404' }),
    assertCode('pack/not-found'),
  );

  await writeFixtureFile(root, 'indexes/9.json', '{ broken');
  await assert.rejects(
    () => createAssetIndexSource({ assetsRoot: root, indexId: '9' }),
    assertCode('pack/invalid-json'),
  );

  await assert.rejects(
    () => createAssetIndexSource({ assetsRoot: root, indexId: '../36' }),
    assertCode('core/invalid-argument'),
  );
});

test('browser entry exposes the hashed source but not the node helper', () => {
  assert.equal('HasherSource' in browserEntry, true);
  assert.equal('createHasherSource' in browserEntry, true);
  assert.equal('createAssetIndexSource' in browserEntry, false);
});
