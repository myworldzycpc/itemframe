import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MemorySource,
  createMemorySource,
  createPackReader,
  createResourcePack,
} from '../src/index.ts';

test('memory source stores text as UTF-8 and reads bytes', async () => {
  const source = new MemorySource({ 'assets/minecraft/lang/en_us.json': '{"a":"b"}' });
  const bytes = await source.read('assets/minecraft/lang/en_us.json');
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(new TextDecoder().decode(bytes), '{"a":"b"}');
  assert.equal(source.kind, 'memory');
  assert.equal(source.name, 'memory');
});

test('memory source normalizes keys and lookups', async () => {
  const source = new MemorySource({
    '\\assets\\minecraft\\models\\item\\x.json': '{}',
    '/pack.mcmeta': '{}',
  });
  assert.deepEqual(await source.list(''), ['assets/minecraft/models/item/x.json', 'pack.mcmeta']);
  assert.equal(await source.has('assets/minecraft/models/item/x.json'), true);
  assert.equal(await source.read('assets/minecraft/./models/item/x.json') !== null, true);
});

test('memory source list filters by directory prefix and sorts', async () => {
  const source = new MemorySource([
    ['assets/b/models/b.json', '{}'],
    ['assets/a/models/a.json', '{}'],
    ['data/minecraft/recipe/r.json', '{}'],
    ['pack.mcmeta', '{}'],
  ]);
  assert.deepEqual(await source.list('assets'), [
    'assets/a/models/a.json',
    'assets/b/models/b.json',
  ]);
  assert.deepEqual(await source.list('assets/a/models'), ['assets/a/models/a.json']);
  assert.deepEqual(await source.list('videos'), []);
});

test('memory source read returns a copy the caller may mutate', async () => {
  const source = new MemorySource({ 'assets/x.bin': new Uint8Array([1, 2, 3]) });
  const first = await source.read('assets/x.bin');
  assert.ok(first);
  first[0] = 99;
  const second = await source.read('assets/x.bin');
  assert.equal(second?.[0], 1);
});

test('memory source does not see later caller mutations of input bytes', async () => {
  const bytes = new Uint8Array([10, 20, 30]);
  const source = new MemorySource({ 'assets/x.bin': bytes });
  bytes[0] = 0;
  const read = await source.read('assets/x.bin');
  assert.equal(read?.[0], 10);
});

test('memory source exposes pack.json as manifest', () => {
  const source = createMemorySource({
    'pack.json': JSON.stringify({ schema: 1, name: 'fixture' }),
  });
  assert.equal(source.manifest?.name, 'fixture');
});

test('memory source rejects invalid file payloads', () => {
  assert.throws(
    () => new MemorySource({ 'assets/x': 42 as unknown as string }),
    (error: unknown) => (error as { code?: string }).code === 'core/invalid-argument',
  );
});

test('memory sources stack with later packs overriding earlier ones', async () => {
  const low = await createResourcePack(
    new MemorySource(
      {
        'assets/minecraft/models/item/diamond.json': '{"layer":"low"}',
        'assets/minecraft/textures/item/diamond.png': new Uint8Array([1, 2, 3]),
      },
      { name: 'low' },
    ),
  );
  const high = await createResourcePack(
    new MemorySource(
      {
        'assets/minecraft/models/item/diamond.json': '{"layer":"high"}',
        'assets/minecraft/textures/item/diamond.png': new Uint8Array([9]),
      },
      { name: 'high' },
    ),
  );
  const reader = createPackReader({ packs: [low, high] });
  assert.deepEqual(await reader.model('minecraft:item/diamond'), { layer: 'high' });
  assert.deepEqual([...(await reader.texture('minecraft:item/diamond')) ?? []], [9]);
});
