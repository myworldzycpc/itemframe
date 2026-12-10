import assert from 'node:assert/strict';
import test from 'node:test';
import { ItemFrameError } from '@itemframe/core';
import {
  MemorySource,
  ZipSource,
  createPackReader,
  createResourcePack,
} from '../src/index.ts';
import { buildZip } from './helpers/zip-fixture.ts';

const MODEL_JSON = JSON.stringify({ parent: 'item/generated', textures: { layer0: 'item/x' } });
const PACK_MCMETA = JSON.stringify({ pack: { pack_format: 34, description: 'fixture' } });
const PACK_JSON = JSON.stringify({ schema: 1, name: 'zipped', features: ['models'] });

async function fixtureZip(): Promise<Uint8Array> {
  return buildZip([
    { path: 'assets/', data: new Uint8Array(0) },
    { path: 'pack.mcmeta', data: PACK_MCMETA },
    { path: 'pack.json', data: PACK_JSON, deflate: true },
    { path: 'assets/minecraft/models/item/diamond.json', data: MODEL_JSON, deflate: true },
    { path: 'assets/minecraft/lang/en_us.json', data: JSON.stringify({ item: 'Diamond' }) },
    { path: 'assets/minecraft/textures/item/diamond.png', data: [137, 80, 78, 71, 13, 10, 26, 10] },
  ]);
}

test('zip source parses central directory and skips directory entries', async () => {
  const source = new ZipSource(await fixtureZip(), { name: 'fixture.zip' });
  assert.equal(source.kind, 'zip');
  assert.equal(source.name, 'fixture.zip');
  assert.equal(source.entryCount, 5);
  assert.equal(await source.has('assets/minecraft/models/item/diamond.json'), true);
  assert.equal(await source.has('assets'), false);
});

test('zip source reads stored entries', async () => {
  const source = new ZipSource(await fixtureZip());
  const bytes = await source.read('pack.mcmeta');
  assert.ok(bytes);
  assert.equal(new TextDecoder().decode(bytes), PACK_MCMETA);
});

test('zip source inflates deflated entries', async () => {
  const source = new ZipSource(await fixtureZip());
  const bytes = await source.read('pack.json');
  assert.ok(bytes);
  assert.equal(JSON.parse(new TextDecoder().decode(bytes)).name, 'zipped');
});

test('zip source lists prefixes in sorted order', async () => {
  const source = new ZipSource(await fixtureZip());
  assert.deepEqual(await source.list('assets/minecraft/models'), [
    'assets/minecraft/models/item/diamond.json',
  ]);
  assert.equal((await source.list('assets/')).length, 3);
  assert.deepEqual(await source.list('nope'), []);
});

test('zip source returns null for missing entries', async () => {
  const source = new ZipSource(await fixtureZip());
  assert.equal(await source.read('assets/minecraft/models/item/nope.json'), null);
  assert.equal(await source.has('nope'), false);
});

test('zip source rejects data that is not a zip archive', () => {
  assert.throws(
    () => new ZipSource(new Uint8Array([1, 2, 3, 4, 5])),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'pack/invalid-zip',
  );
});

test('zip source rejects truncated archives', async () => {
  const archive = await fixtureZip();
  const truncated = archive.slice(0, archive.byteLength - 30);
  assert.throws(
    () => new ZipSource(truncated),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'pack/invalid-zip',
  );
});

test('zip source reports unsupported compression methods on read', async () => {
  const archive = await buildZip([
    { path: 'assets/minecraft/models/item/x.json', data: '{}', method: 99 },
  ]);
  const source = new ZipSource(archive, { name: 'weird.zip' });
  assert.equal(await source.has('assets/minecraft/models/item/x.json'), true);
  await assert.rejects(
    source.read('assets/minecraft/models/item/x.json'),
    (error: unknown) =>
      error instanceof ItemFrameError &&
      error.code === 'pack/invalid-zip' &&
      error.message.includes('weird.zip'),
  );
});

test('zip source reports a bad local header', async () => {
  const archive = await buildZip([{ path: 'a.txt', data: 'hello' }]);
  // Corrupt the local header signature only; the central directory still parses.
  archive[0] = 0;
  const source = new ZipSource(archive);
  await assert.rejects(
    source.read('a.txt'),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'pack/invalid-zip',
  );
});

test('createResourcePack reads metadata from a zip source', async () => {
  const source = new ZipSource(await fixtureZip(), { name: 'fixture.zip' });
  const pack = await createResourcePack(source);
  assert.equal(pack.name, 'fixture.zip');
  assert.equal(pack.mcmeta?.pack.pack_format, 34);
  assert.equal(pack.manifest?.name, 'zipped');
  assert.deepEqual(await pack.namespaces(), ['minecraft']);
});

test('reader resolves JSON from a zip stack with memory fallback', async () => {
  const low = await createResourcePack(new MemorySource({ 'pack.mcmeta': PACK_MCMETA }, { name: 'low' }));
  const high = await createResourcePack(new ZipSource(await fixtureZip(), { name: 'high.zip' }));
  const reader = createPackReader({ packs: [low, high] });

  assert.deepEqual(await reader.model('minecraft:item/diamond'), {
    parent: 'item/generated',
    textures: { layer0: 'item/x' },
  });
  assert.equal(await reader.readText('pack.mcmeta'), PACK_MCMETA);
  const png = await reader.texture('minecraft:item/diamond');
  assert.deepEqual([...(png ?? [])], [137, 80, 78, 71, 13, 10, 26, 10]);
});
