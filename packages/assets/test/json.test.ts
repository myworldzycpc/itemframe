import assert from 'node:assert/strict';
import test from 'node:test';
import { ItemFrameError } from '@itemframe/core';
import { decodeText, parseJson } from '../src/json.ts';

test('parseJson returns typed values', () => {
  const value = parseJson<{ pack: { pack_format: number } }>('{"pack":{"pack_format":34}}', 'pack.mcmeta');
  assert.equal(value.pack.pack_format, 34);
  assert.equal(parseJson<number[]>('[1,2,3]', 'x.json').length, 3);
});

test('parseJson reports invalid JSON with the pack path', () => {
  assert.throws(
    () => parseJson('{ not json', 'assets/minecraft/models/broken.json', 'broken.zip'),
    (error: unknown) => {
      assert.ok(error instanceof ItemFrameError);
      assert.equal(error.code, 'pack/invalid-json');
      assert.equal(error.details.resource, 'assets/minecraft/models/broken.json');
      assert.equal(error.details.source, 'broken.zip');
      return true;
    },
  );
});

test('decodeText decodes UTF-8', () => {
  const bytes = new TextEncoder().encode('{"name":"钻石剑"}');
  assert.equal(decodeText(bytes, 'x.json'), '{"name":"钻石剑"}');
});

test('decodeText classifies invalid bytes as a read error', () => {
  assert.throws(
    () => decodeText(new Uint8Array([0xff, 0xfe, 0x00]), 'lang/en_us.json', 'pack'),
    (error: unknown) =>
      error instanceof ItemFrameError &&
      error.code === 'pack/read-error' &&
      error.details.resource === 'lang/en_us.json',
  );
});
