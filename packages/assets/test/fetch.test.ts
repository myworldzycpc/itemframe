import assert from 'node:assert/strict';
import test from 'node:test';
import { ItemFrameError } from '@itemframe/core';
import {
  FetchSource,
  createFetchSource,
  createPackReader,
  createResourcePack,
} from '../src/index.ts';
import type { FetchLike } from '../src/index.ts';

interface FakeServer {
  readonly fetch: FetchLike;
  readonly calls: string[];
  readonly files: Record<string, string>;
  readonly statuses: Record<string, number>;
}

/**
 * A tiny HTTP stand-in. Keys are URL paths (`/pack/index.json`), and `statuses`
 * can force a status per `METHOD:/path` pair, which is how the HEAD fallback is
 * exercised without a real server.
 */
function createFakeServer(
  files: Record<string, string>,
  statuses: Record<string, number> = {},
): FakeServer {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${input}`);
    const path = new URL(input, 'http://itemframe.test').pathname;
    const forced = statuses[`${method}:${path}`] ?? statuses[path];
    if (forced !== undefined) return new Response(null, { status: forced });
    const body = files[path];
    if (body === undefined) return new Response(null, { status: 404 });
    if (method === 'HEAD') return new Response(null, { status: 200 });
    return new Response(body, { status: 200 });
  };
  return { fetch: fetchImpl, calls, files, statuses };
}

test('fetch source reads and probes remote files', async () => {
  const server = createFakeServer({
    '/pack/assets/minecraft/models/item/x.json': '{"remote":true}',
  });
  const source = new FetchSource({ baseUrl: '/pack/', fetch: server.fetch });

  assert.equal(source.kind, 'http');
  const text = await source.read('assets/minecraft/models/item/x.json');
  assert.equal(new TextDecoder().decode(text ?? new Uint8Array()), '{"remote":true}');
  assert.equal(await source.read('assets/minecraft/models/item/nope.json'), null);
  assert.equal(await source.has('assets/minecraft/models/item/x.json'), true);
  assert.equal(await source.has('assets/minecraft/models/item/nope.json'), false);
  assert.ok(server.calls.includes('HEAD /pack/assets/minecraft/models/item/x.json'));
});

test('fetch source falls back to GET when HEAD is rejected', async () => {
  const server = createFakeServer(
    { '/pack/assets/x.json': '{}' },
    { 'HEAD:/pack/assets/x.json': 405 },
  );
  const source = createFetchSource({ baseUrl: '/pack', fetch: server.fetch });
  assert.equal(await source.has('assets/x.json'), true);
  assert.ok(server.calls.includes('GET /pack/assets/x.json'));
});

test('fetch source turns transport failures into pack/network-error', async () => {
  const offline: FetchLike = async () => {
    throw new TypeError('network down');
  };
  const source = new FetchSource({ baseUrl: '/pack', fetch: offline });
  await assert.rejects(
    source.read('assets/x.json'),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'pack/network-error',
  );

  const broken = createFakeServer({}, { '/pack/assets/x.json': 500 });
  const serverSource = new FetchSource({ baseUrl: '/pack', fetch: broken.fetch });
  await assert.rejects(
    serverSource.read('assets/x.json'),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'pack/network-error',
  );
});

test('fetch source lists paths from a JSON index', async () => {
  const server = createFakeServer({
    '/pack/index.json': JSON.stringify([
      'assets/minecraft/models/item/b.json',
      '/assets/minecraft/models/item/a.json',
    ]),
  });
  const source = new FetchSource({ baseUrl: '/pack', fetch: server.fetch, name: 'cdn' });
  assert.deepEqual(await source.list('assets'), [
    'assets/minecraft/models/item/a.json',
    'assets/minecraft/models/item/b.json',
  ]);
  assert.deepEqual(await source.list('assets/minecraft/models/item/a.json'), [
    'assets/minecraft/models/item/a.json',
  ]);
  assert.equal(await source.list('nope').then((paths) => paths.length), 0);
});

test('fetch source supports an index object and falls back to files.txt', async () => {
  const objectIndex = createFakeServer({
    '/pack/index.json': JSON.stringify({ files: ['assets/a.json'] }),
  });
  const objectSource = new FetchSource({ baseUrl: '/pack', fetch: objectIndex.fetch });
  assert.deepEqual(await objectSource.list(''), ['assets/a.json']);

  const textIndex = createFakeServer({
    '/pack/files.txt': '# generated\nassets/a.json\n\nassets/b.json\n',
  });
  const textSource = new FetchSource({ baseUrl: '/pack', fetch: textIndex.fetch });
  assert.deepEqual(await textSource.list('assets'), ['assets/a.json', 'assets/b.json']);
});

test('fetch source treats a missing index as an empty listing', async () => {
  const server = createFakeServer({});
  const source = new FetchSource({ baseUrl: '/pack', fetch: server.fetch });
  assert.deepEqual(await source.list(''), []);
});

test('fetch source caches its index across list calls', async () => {
  const server = createFakeServer({
    '/pack/index.json': JSON.stringify(['assets/a.json']),
  });
  const source = new FetchSource({ baseUrl: '/pack', fetch: server.fetch });
  await source.list('');
  await source.list('assets');
  const indexCalls = server.calls.filter((call) => call.endsWith('/pack/index.json'));
  assert.equal(indexCalls.length, 1);
});

test('fetch source derives a display name and accepts a manifest', () => {
  const server = createFakeServer({});
  assert.equal(new FetchSource({ baseUrl: '/packs/vanilla/', fetch: server.fetch }).name, 'vanilla');
  assert.equal(new FetchSource({ baseUrl: '/packs/vanilla/', fetch: server.fetch, name: 'cdn' }).name, 'cdn');

  const manifest = { schema: 1, name: 'remote' } as const;
  const source = new FetchSource({
    baseUrl: '/packs/vanilla/',
    fetch: server.fetch,
    manifest,
  });
  assert.equal(source.manifest?.name, 'remote');
});

test('fetch source serves a reader stack end to end', async () => {
  const server = createFakeServer({
    '/pack/index.json': JSON.stringify([
      'pack.mcmeta',
      'assets/minecraft/models/item/x.json',
    ]),
    '/pack/pack.mcmeta': JSON.stringify({ pack: { pack_format: 34 } }),
    '/pack/assets/minecraft/models/item/x.json': '{"remote":true}',
  });
  const source = new FetchSource({ baseUrl: '/pack', fetch: server.fetch, name: 'cdn' });
  const pack = await createResourcePack(source);
  const reader = createPackReader({ packs: [pack] });

  assert.equal(pack.mcmeta?.pack.pack_format, 34);
  assert.deepEqual(await reader.model('minecraft:item/x'), { remote: true });
  assert.deepEqual(await reader.listNamespaces(), ['minecraft']);
});
