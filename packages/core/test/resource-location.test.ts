import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ItemFrameError,
  formatItemOrTag,
  hasNamespace,
  idNamespace,
  idPath,
  isValidId,
  isTag,
  joinId,
  normalizeId,
  normalizeTag,
  parseItemOrTag,
  splitId,
  tagRef,
  tryNormalizeId,
} from '../src/index.ts';

describe('resource locations', () => {
  it('defaults the namespace to minecraft', () => {
    assert.deepEqual(splitId('diamond'), { namespace: 'minecraft', path: 'diamond' });
    assert.equal(normalizeId('diamond'), 'minecraft:diamond');
    assert.equal(normalizeId('minecraft:diamond'), 'minecraft:diamond');
  });

  it('keeps mod namespaces intact', () => {
    assert.deepEqual(splitId('elements_plus:steel_pipe'), {
      namespace: 'elements_plus',
      path: 'steel_pipe',
    });
    assert.equal(idNamespace('create:cogwheel'), 'create');
    assert.equal(idPath('create:cogwheel'), 'cogwheel');
  });

  it('lowercases and trims slashes', () => {
    assert.equal(normalizeId('  MineCraft:Diamond_Sword  '), 'minecraft:diamond_sword');
    assert.equal(normalizeId('minecraft:/item/diamond'), 'minecraft:item/diamond');
    assert.equal(normalizeId('minecraft:item/diamond/'), 'minecraft:item/diamond');
  });

  it('rejects malformed ids with a stable code', () => {
    assert.throws(() => normalizeId(''), (error: unknown) => {
      assert.ok(error instanceof ItemFrameError);
      assert.equal(error.code, 'core/invalid-argument');
      return true;
    });
    assert.throws(() => normalizeId('Bad Namespace:thing'), ItemFrameError);
    assert.throws(() => normalizeId('minecraft:'), ItemFrameError);
    assert.equal(tryNormalizeId('minecraft:'), null);
    assert.equal(isValidId('minecraft:stone'), true);
    assert.equal(isValidId('minecraft::stone'), false);
  });

  it('distinguishes ids from tag references', () => {
    assert.equal(isTag('#minecraft:planks'), true);
    assert.equal(isTag('minecraft:planks'), false);
    assert.equal(normalizeTag('#minecraft:planks'), 'minecraft:planks');
    assert.equal(normalizeTag('planks'), 'minecraft:planks');
    assert.equal(tagRef('#planks'), '#minecraft:planks');
  });

  it('round-trips ItemOrTag', () => {
    assert.deepEqual(parseItemOrTag('#minecraft:logs'), { type: 'tag', id: 'minecraft:logs' });
    assert.deepEqual(parseItemOrTag('diamond'), { type: 'item', id: 'minecraft:diamond' });
    assert.equal(formatItemOrTag({ type: 'tag', id: 'minecraft:logs' }), '#minecraft:logs');
    assert.equal(formatItemOrTag({ type: 'item', id: 'minecraft:diamond' }), 'minecraft:diamond');
  });

  it('hasNamespace only reports explicit namespaces', () => {
    assert.equal(hasNamespace('minecraft:stone'), true);
    assert.equal(hasNamespace('stone'), false);
    assert.equal(joinId('minecraft', 'stone'), 'minecraft:stone');
  });
});
