import assert from 'node:assert/strict';
import test from 'node:test';
import { ItemFrameError } from '@itemframe/core';
import {
  MANIFEST_SCHEMA,
  parseManifest,
  serializeManifest,
  validateManifest,
} from '../src/manifest.ts';
import type { PackManifest } from '../src/types.ts';

const VALID: PackManifest = {
  schema: MANIFEST_SCHEMA,
  name: 'vanilla-1.21.5',
  minecraft: '1.21.5',
  packFormat: 46,
  generatedAt: '2026-01-02T03:04:05Z',
  generator: 'itemframe-cli@0.1.0',
  sources: [{ name: 'client.jar', kind: 'zip', sha256: 'a'.repeat(64) }],
  namespaces: ['minecraft', 'create'],
  features: ['models', 'items', 'recipes'],
  indexes: { models: 'indexes/models.json' },
  hashes: { 'pack.mcmeta': 'b'.repeat(64) },
};

test('validateManifest accepts a complete schema-1 manifest', () => {
  const result = validateManifest(VALID);
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
});

test('validateManifest rejects non-objects', () => {
  for (const value of [null, undefined, 42, 'schema 1', []]) {
    const result = validateManifest(value);
    assert.equal(result.ok, false);
    assert.ok(result.errors.length > 0);
  }
});

test('validateManifest requires a supported schema number', () => {
  assert.equal(validateManifest({}).ok, false);
  assert.equal(validateManifest({ schema: '1' }).ok, false);
  assert.equal(validateManifest({ schema: 1.5 }).ok, false);

  const unsupported = validateManifest({ ...VALID, schema: 2 });
  assert.equal(unsupported.ok, false);
  assert.ok(unsupported.errors.some((error) => error.includes('schema 2')));
});

test('validateManifest checks index paths', () => {
  const absolute = validateManifest({ schema: 1, indexes: { models: '/indexes/models.json' } });
  assert.equal(absolute.ok, false);
  const escape = validateManifest({ schema: 1, indexes: { models: '../models.json' } });
  assert.equal(escape.ok, false);
  const backslash = validateManifest({ schema: 1, indexes: { models: 'indexes\\models.json' } });
  assert.equal(backslash.ok, false);
  const empty = validateManifest({ schema: 1, indexes: { models: '' } });
  assert.equal(empty.ok, false);

  const normalized = validateManifest({ schema: 1, indexes: { models: './indexes/models.json' } });
  assert.equal(normalized.ok, true);
  assert.ok(normalized.warnings.some((warning) => warning.includes('not normalized')));

  const notJson = validateManifest({ schema: 1, indexes: { models: 'indexes/models.txt' } });
  assert.equal(notJson.ok, true);
  assert.ok(notJson.warnings.some((warning) => warning.includes('.json')));
});

test('validateManifest checks feature strings', () => {
  assert.equal(validateManifest({ schema: 1, features: ['models', 'recipes'] }).ok, true);
  assert.equal(validateManifest({ schema: 1, features: [42] }).ok, false);
  assert.equal(validateManifest({ schema: 1, features: [''] }).ok, false);
  assert.equal(validateManifest({ schema: 1, features: ['Not Valid'] }).ok, false);

  const unknown = validateManifest({ schema: 1, features: ['time_machine'] });
  assert.equal(unknown.ok, true);
  assert.ok(unknown.warnings.some((warning) => warning.includes('time_machine')));
});

test('validateManifest keeps cosmetic problems as warnings', () => {
  const result = validateManifest({
    schema: 1,
    generatedAt: 'yesterday',
    packFormat: -3,
    sources: 'client.jar',
    namespaces: ['Bad Namespace'],
    hashes: { 'pack.mcmeta': 'nope' },
    typo: true,
  });
  assert.equal(result.ok, true);
  assert.ok(result.warnings.length >= 5);
});

test('validateManifest accepts build filters', () => {
  const result = validateManifest({
    schema: 1,
    filters: {
      includeNamespaces: ['minecraft', 'elements-plus'],
      includePaths: ['assets/elements-plus/**/steel_pipe*', 'data/elements-plus/recipe/steel_pipe*.json'],
      excludePaths: ['**/*.ogg'],
      includeIds: ['elements-plus:steel_pipe'],
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
});

test('validateManifest warns about malformed filters without failing the pack', () => {
  const result = validateManifest({
    schema: 1,
    filters: {
      includeNamespaces: ['Bad Namespace'],
      includePaths: 'assets/**',
      excludePaths: [''],
      mystery: ['x'],
    },
  });
  assert.equal(result.ok, true);
  assert.ok(result.warnings.length >= 4);
});

test('serializeManifest keeps filters in the stable field order', () => {
  const manifest: PackManifest = {
    schema: 1,
    indexes: { items: 'index/items.json' },
    filters: { includePaths: ['assets/minecraft/lang/**'] },
  };
  const text = serializeManifest(manifest);
  assert.deepEqual(JSON.parse(text), manifest);
  assert.equal(text.indexOf('"indexes"') < text.indexOf('"filters"'), true);
});

test('parseManifest accepts raw JSON text and parsed values', () => {
  const parsed = parseManifest(VALID);
  assert.equal(parsed.name, VALID.name);

  const fromText = parseManifest(JSON.stringify(VALID));
  assert.deepEqual(fromText, VALID);
});

test('parseManifest throws stable codes', () => {
  assert.throws(
    () => parseManifest({ ...VALID, schema: 2 }),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'pack/unsupported-schema',
  );
  assert.throws(
    () => parseManifest({ schema: 1, features: [42] }),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'pack/invalid-manifest',
  );
  assert.throws(
    () => parseManifest('{ broken', 'pack.json'),
    (error: unknown) => error instanceof ItemFrameError && error.code === 'pack/invalid-json',
  );
});

test('serializeManifest is stable and round-trips', () => {
  const text = serializeManifest(VALID);
  assert.ok(text.endsWith('\n'));
  assert.equal(text.indexOf('"schema"') < text.indexOf('"name"'), true);
  assert.deepEqual(JSON.parse(text), VALID);
  assert.equal(validateManifest(JSON.parse(text)).ok, true);

  const sparse = serializeManifest({ schema: 1 });
  assert.deepEqual(JSON.parse(sparse), { schema: 1 });
});
