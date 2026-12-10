import assert from 'node:assert/strict';
import test from 'node:test';
import { ItemFrameError } from '@itemframe/core';
import {
  MemorySource,
  createPackReader,
  createResourcePack,
} from '../src/index.ts';
import type {
  DiagnosticSink,
  PackDiagnostic,
  PackReader,
  ResourcePack,
} from '../src/types.ts';

const PACK_MCMETA = JSON.stringify({ pack: { pack_format: 34 } });

function lowFiles(): Record<string, string | Uint8Array> {
  return {
    'pack.mcmeta': PACK_MCMETA,
    'assets/minecraft/models/item/diamond.json': '{"layer":"low"}',
    'assets/minecraft/models/item/onlylow.json': '{"layer":"onlylow"}',
    'assets/minecraft/models/item/broken.json': '{ not valid json',
    'assets/minecraft/textures/item/diamond.png': new Uint8Array([1, 2, 3]),
    'assets/minecraft/textures/item/anim.png': new Uint8Array([4, 5]),
    'assets/minecraft/textures/item/anim.png.mcmeta': '{"animation":{}}',
    'assets/minecraft/lang/en_us.json': '{"item.diamond":"Diamond"}',
    'assets/minecraft/lang/xx_pirate.json': '[1,2]',
    'data/minecraft/recipe/stick.json': '{"type":"crafting_shaped"}',
    'data/minecraft/tags/item/planks.json': '{"values":["minecraft:oak_planks"]}',
    'data/minecraft/tags/block/stone.json': '{"values":[]}',
    'assets/mymod/models/item/thing.json': '{"layer":"mymod"}',
    'data/mymod/recipe/thing.json': '{"type":"crafting_shapeless"}',
  };
}

function highFiles(): Record<string, string> {
  return {
    'assets/minecraft/models/item/diamond.json': '{"layer":"high"}',
    'pack.json': JSON.stringify({
      schema: 1,
      name: 'high',
      namespaces: ['declared_only'],
    }),
  };
}

interface Fixture {
  readonly reader: PackReader;
  readonly diagnostics: PackDiagnostic[];
  readonly low: ResourcePack;
  readonly high: ResourcePack;
}

async function createFixture(options: { onDiagnostic?: DiagnosticSink } = {}): Promise<Fixture> {
  const low = await createResourcePack(new MemorySource(lowFiles(), { name: 'low' }));
  const high = await createResourcePack(new MemorySource(highFiles(), { name: 'high' }));
  const diagnostics: PackDiagnostic[] = [];
  const sink: DiagnosticSink = (diagnostic) => {
    diagnostics.push(diagnostic);
    options.onDiagnostic?.(diagnostic);
  };
  const reader = createPackReader({ packs: [low, high], onDiagnostic: sink });
  return { reader, diagnostics, low, high };
}

test('reader stacks packs and uses the highest manifest', async () => {
  const { reader, low, high } = await createFixture();
  assert.equal(reader.packs.length, 2);
  assert.equal(reader.packs[0], low);
  assert.equal(reader.packs[1], high);
  assert.equal(reader.manifest?.name, 'high');
});

test('reader overrides lower packs and falls back when missing', async () => {
  const { reader } = await createFixture();
  assert.deepEqual(await reader.model('minecraft:item/diamond'), { layer: 'high' });
  assert.deepEqual(await reader.model('minecraft:item/onlylow'), { layer: 'onlylow' });
  assert.deepEqual(await reader.model('mymod:item/thing'), { layer: 'mymod' });
});

test('reader raw access covers has, text and binary', async () => {
  const { reader, diagnostics } = await createFixture();
  assert.equal(await reader.has('pack.mcmeta'), true);
  assert.equal(await reader.has('assets/minecraft/models/item/nope.json'), false);
  assert.equal(await reader.readText('pack.mcmeta'), PACK_MCMETA);
  assert.equal(await reader.readText('missing.txt'), null);
  assert.deepEqual([...(await reader.readBinary('assets/minecraft/textures/item/diamond.png')) ?? []], [1, 2, 3]);
  assert.equal(await reader.readBinary('missing.png'), null);
  assert.equal(diagnostics.length, 0);
});

test('reader lists merged, normalized paths', async () => {
  const { reader } = await createFixture();
  assert.deepEqual(await reader.list('assets/minecraft/models/item'), [
    'assets/minecraft/models/item/broken.json',
    'assets/minecraft/models/item/diamond.json',
    'assets/minecraft/models/item/onlylow.json',
  ]);
  assert.deepEqual(await reader.list('assets'), [
    'assets/minecraft/lang/en_us.json',
    'assets/minecraft/lang/xx_pirate.json',
    'assets/minecraft/models/item/broken.json',
    'assets/minecraft/models/item/diamond.json',
    'assets/minecraft/models/item/onlylow.json',
    'assets/minecraft/textures/item/anim.png',
    'assets/minecraft/textures/item/anim.png.mcmeta',
    'assets/minecraft/textures/item/diamond.png',
    'assets/mymod/models/item/thing.json',
  ]);
});

test('reader classifies invalid JSON as an error once', async () => {
  const { reader, diagnostics } = await createFixture();
  assert.equal(await reader.model('minecraft:item/broken'), null);
  assert.equal(await reader.model('minecraft:item/broken'), null);

  const errors = diagnostics.filter((diagnostic) => diagnostic.code === 'pack/invalid-json');
  assert.equal(errors.length, 1);
  assert.equal(errors[0]?.severity, 'error');
  assert.equal(errors[0]?.path, 'assets/minecraft/models/item/broken.json');
  assert.equal(errors[0]?.source, 'low');
});

test('reader reports missing resources as info at most once', async () => {
  const { reader, diagnostics } = await createFixture();
  assert.equal(await reader.model('minecraft:item/none'), null);
  assert.equal(await reader.model('minecraft:item/none'), null);

  const missing = diagnostics.filter((diagnostic) => diagnostic.code === 'pack/not-found');
  assert.equal(missing.length, 1);
  assert.equal(missing[0]?.severity, 'info');
  assert.equal(missing[0]?.path, 'assets/minecraft/models/item/none.json');

  assert.equal(await reader.texture('minecraft:item/none'), null);
  const missingTextures = diagnostics.filter(
    (diagnostic) =>
      diagnostic.code === 'pack/not-found' && diagnostic.path?.endsWith('.png') === true,
  );
  assert.equal(missingTextures.length, 1);
});

test('reader emits no info diagnostic for read failures it already reported', async () => {
  const failing = {
    name: 'flaky',
    kind: 'http' as const,
    manifest: null,
    async has() {
      return false;
    },
    async read(path: string) {
      if (path === 'pack.mcmeta' || path === 'pack.json') return null;
      throw new ItemFrameError('pack/network-error', 'offline');
    },
    async list() {
      return [];
    },
  };
  const pack = await createResourcePack(failing);
  const diagnostics: PackDiagnostic[] = [];
  const reader = createPackReader({ packs: [pack], onDiagnostic: (d) => diagnostics.push(d) });
  assert.equal(await reader.model('minecraft:item/x'), null);
  assert.equal(diagnostics.some((diagnostic) => diagnostic.code === 'pack/network-error'), true);
  assert.equal(diagnostics.some((diagnostic) => diagnostic.code === 'pack/not-found'), false);
});

test('reader namespaced enumeration filters by kind and extension', async () => {
  const { reader } = await createFixture();
  assert.deepEqual(await reader.listModels(), [
    'minecraft:item/broken',
    'minecraft:item/diamond',
    'minecraft:item/onlylow',
    'mymod:item/thing',
  ]);
  assert.deepEqual(await reader.listModels('minecraft'), [
    'minecraft:item/broken',
    'minecraft:item/diamond',
    'minecraft:item/onlylow',
  ]);
  assert.deepEqual(await reader.listTextures(), [
    'minecraft:item/anim',
    'minecraft:item/diamond',
  ]);
  assert.deepEqual(await reader.listTextures('minecraft'), [
    'minecraft:item/anim',
    'minecraft:item/diamond',
  ]);
  assert.deepEqual(await reader.listRecipes(), ['minecraft:stick', 'mymod:thing']);
  assert.deepEqual(await reader.listTags('item'), ['minecraft:planks']);
  assert.deepEqual(await reader.listTags('block', 'minecraft'), ['minecraft:stone']);
  assert.deepEqual(await reader.listTags('entity_type'), []);
});

test('reader serves language, texture metadata and tags', async () => {
  const { reader } = await createFixture();
  assert.deepEqual(await reader.language('minecraft', 'en_us'), { 'item.diamond': 'Diamond' });
  assert.deepEqual(await reader.textureMeta('minecraft:item/anim'), { animation: {} });
  assert.deepEqual(await reader.tag('item', 'minecraft:planks'), {
    values: ['minecraft:oak_planks'],
  });
  assert.deepEqual(await reader.tag('block', 'minecraft:stone'), { values: [] });
  assert.equal(await reader.language('minecraft', 'de_de'), null);
  assert.equal(await reader.tag('item', 'minecraft:nope'), null);
});

test('reader classifies malformed JSON shapes as errors', async () => {
  const { reader, diagnostics } = await createFixture();
  assert.equal(await reader.language('minecraft', 'xx_pirate'), null);
  const shapeError = diagnostics.find(
    (diagnostic) =>
      diagnostic.code === 'pack/invalid-json' &&
      diagnostic.path === 'assets/minecraft/lang/xx_pirate.json',
  );
  assert.equal(shapeError?.severity, 'error');
});

test('reader namespaces come from manifests then from discovery', async () => {
  const { reader } = await createFixture();
  assert.deepEqual(reader.namespaces, ['declared_only']);

  const discovered = await reader.listNamespaces();
  assert.deepEqual(discovered, ['declared_only', 'minecraft', 'mymod']);
  assert.deepEqual(reader.namespaces, discovered);
});

test('reader JSON cache avoids repeated source reads', async () => {
  class CountingSource extends MemorySource {
    reads = 0;
    override async read(path: string): Promise<Uint8Array | null> {
      this.reads += 1;
      return super.read(path);
    }
  }

  const source = new CountingSource({
    'assets/minecraft/models/item/x.json': '{"cached":true}',
  });
  const pack = await createResourcePack(source);

  const cachedReader = createPackReader({ packs: [pack] });
  source.reads = 0;
  await cachedReader.model('minecraft:item/x');
  await cachedReader.model('minecraft:item/x');
  assert.equal(source.reads, 1);

  const uncachedReader = createPackReader({ packs: [pack], cacheSize: 0 });
  source.reads = 0;
  await uncachedReader.model('minecraft:item/x');
  await uncachedReader.model('minecraft:item/x');
  assert.equal(source.reads, 2);
});

test('reader onDiagnostic returns a working disposer', async () => {
  const { reader } = await createFixture();
  const late: PackDiagnostic[] = [];
  const dispose = reader.onDiagnostic((diagnostic) => late.push(diagnostic));

  await reader.model('minecraft:item/first-missing');
  assert.equal(late.length, 1);
  dispose();
  await reader.model('minecraft:item/second-missing');
  assert.equal(late.length, 1);
});

test('reader rejects malformed resource ids', async () => {
  const { reader } = await createFixture();
  await assert.rejects(
    reader.model('Bad Id'),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'core/invalid-argument',
  );
  await assert.rejects(
    reader.listModels('bad namespace'),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'core/invalid-argument',
  );
});

test('reader readJSON mirrors JSON access for raw paths', async () => {
  const { reader } = await createFixture();
  assert.deepEqual(await reader.readJSON('data/minecraft/recipe/stick.json'), {
    type: 'crafting_shaped',
  });
  assert.equal(await reader.readJSON('data/minecraft/recipe/nope.json'), null);
  assert.equal(await reader.readJSON('assets/minecraft/models/item/broken.json'), null);
});
