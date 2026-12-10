import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MemorySource,
  createPackReader,
  createResourcePack,
} from '../src/index.ts';
import * as browserEntry from '../src/index.ts';
import { DirectorySource, createDirectorySource } from '../src/node.ts';

const PACK_MCMETA = JSON.stringify({ pack: { pack_format: 34, description: 'disk' } });
const PACK_JSON = JSON.stringify({ schema: 1, name: 'dirpack', namespaces: ['minecraft'] });

async function write(root: string, path: string, data: string | Uint8Array): Promise<void> {
  const full = join(root, ...path.split('/'));
  await mkdir(join(full, '..'), { recursive: true });
  await writeFile(full, data);
}

async function createFixture(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'itemframe-assets-'));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  await write(root, 'pack.mcmeta', PACK_MCMETA);
  await write(root, 'pack.json', PACK_JSON);
  await write(root, 'assets/minecraft/models/item/diamond.json', '{"layer":"disk"}');
  await write(root, 'assets/minecraft/textures/item/diamond.png', new Uint8Array([7, 8, 9]));
  await write(root, 'assets/minecraft/lang/en_us.json', '{"item.diamond":"Diamond"}');
  await write(root, 'data/minecraft/recipe/stick.json', '{"type":"crafting_shaped"}');
  return root;
}

test('directory source reads, has and lists pack paths', async (t) => {
  const root = await createFixture(t);
  const source = await createDirectorySource(root, { name: 'disk' });

  assert.equal(source.kind, 'directory');
  assert.equal(source.name, 'disk');
  assert.equal(await source.has('assets/minecraft/models/item/diamond.json'), true);
  assert.equal(await source.has('assets/minecraft/models/item/nope.json'), false);

  const bytes = await source.read('assets/minecraft/textures/item/diamond.png');
  assert.deepEqual([...(bytes ?? [])], [7, 8, 9]);
  assert.equal(await source.read('assets/minecraft/models/item/nope.json'), null);

  assert.deepEqual(await source.list('assets/minecraft/models'), [
    'assets/minecraft/models/item/diamond.json',
  ]);
  assert.deepEqual(await source.list('missing'), []);
});

test('directory listing is slash separated and sorted', async (t) => {
  const root = await createFixture(t);
  const source = new DirectorySource(root);
  const all = await source.list('');
  assert.ok(all.includes('pack.mcmeta'));
  assert.ok(all.includes('assets/minecraft/lang/en_us.json'));
  for (const path of all) {
    assert.equal(path.includes('\\'), false);
    assert.equal(path.startsWith('/'), false);
  }
  assert.deepEqual([...all], [...all].sort());
});

test('directory pack exposes metadata and namespaces', async (t) => {
  const root = await createFixture(t);
  const source = await createDirectorySource(root);
  assert.equal(source.manifest?.name, 'dirpack');

  const pack = await createResourcePack(source);
  assert.equal(pack.name, join(root).split(/[\\/]/).pop());
  assert.equal(pack.mcmeta?.pack.pack_format, 34);
  assert.equal(pack.manifest?.name, 'dirpack');
  assert.deepEqual(await pack.namespaces(), ['minecraft']);
});

test('reader stacks a directory pack under a memory override', async (t) => {
  const root = await createFixture(t);
  const disk = await createResourcePack(await createDirectorySource(root, { name: 'disk' }));
  const override = await createResourcePack(
    new MemorySource({
      'assets/minecraft/models/item/diamond.json': '{"layer":"override"}',
      'assets/minecraft/lang/en_us.json': '{"item.diamond":"Overridden"}',
    }),
  );
  const reader = createPackReader({ packs: [disk, override] });

  assert.deepEqual(await reader.model('minecraft:item/diamond'), { layer: 'override' });
  assert.deepEqual(await reader.language('minecraft', 'en_us'), {
    'item.diamond': 'Overridden',
  });
  assert.deepEqual(await reader.readJSON('data/minecraft/recipe/stick.json'), {
    type: 'crafting_shaped',
  });
  assert.deepEqual(await reader.listRecipes(), ['minecraft:stick']);
});

test('browser entry does not leak the directory source', () => {
  assert.equal('DirectorySource' in browserEntry, false);
  assert.equal('createDirectorySource' in browserEntry, false);
});
