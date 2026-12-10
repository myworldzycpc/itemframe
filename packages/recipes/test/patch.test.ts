import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyRecipePatch,
  applyRecipePatches,
  buildRecipeGraph,
  buildRecipeIndex,
  parseRecipe,
  type Recipe,
  type RecipePatch,
} from '../src/index.ts';
import { buildIndex, customRecipe, woodIndex } from './fixtures.ts';

const stick = 'minecraft:stick';

function recipeFrom(json: Record<string, unknown>, id: string): Recipe {
  const recipe = parseRecipe(json, { id });
  assert.ok(recipe, `fixture recipe ${id} should parse`);
  return recipe;
}

function patch(overrides: Partial<RecipePatch> & Pick<RecipePatch, 'id'>): RecipePatch {
  return {
    name: overrides.id,
    enabled: true,
    priority: 0,
    data: {},
    ...overrides,
  };
}

describe('applyRecipePatches: apply / delete', () => {
  const index = woodIndex();

  it('upserts a new recipe and returns a new index', () => {
    const newRecipe = recipeFrom(
      {
        type: 'minecraft:crafting_shapeless',
        ingredients: ['minecraft:oak_log'],
        result: { id: 'minecraft:new_block' },
      },
      'minecraft:new_block',
    );
    const result = applyRecipePatches(index, [
      patch({ id: 'add-block', name: 'add block', priority: 10, data: { 'minecraft:new_block': newRecipe } }),
    ]);
    assert.equal(result.applied, 1);
    assert.equal(result.errors.length, 0);
    assert.equal(result.index.byOutput.get('minecraft:new_block')?.length, 1);
    assert.equal(index.byOutput.get('minecraft:new_block'), undefined);
    assert.notEqual(result.index, index);
    assert.equal(index.recipes.length, 12);
  });

  it('deletes recipes with a null tombstone', () => {
    const result = applyRecipePatches(index, [patch({ id: 'del-stick', data: { [stick]: null } })]);
    assert.equal(result.applied, 1);
    assert.equal(result.index.byOutput.get(stick), undefined);
    assert.equal(result.index.recipes.length, 11);
  });

  it('warns when deleting an unknown recipe', () => {
    const result = applyRecipePatches(index, [
      patch({ id: 'del-unknown', data: { 'minecraft:not_here': null } }),
    ]);
    assert.equal(result.applied, 1);
    assert.match(result.warnings.join('\n'), /deletes unknown recipe/);
  });

  it('skips disabled patches', () => {
    const result = applyRecipePatches(index, [
      patch({ id: 'disabled', enabled: false, data: { [stick]: null } }),
    ]);
    assert.equal(result.applied, 0);
    assert.equal(result.index.recipes.length, 12);
  });
});

describe('applyRecipePatches: ordering', () => {
  const index = woodIndex();

  it('applies lower priority first and lets higher priority win', () => {
    const low = patch({
      id: 'low',
      priority: 1,
      data: {
        [stick]: recipeFrom(
          {
            type: 'minecraft:crafting_shaped',
            pattern: ['#', '#'],
            key: { '#': 'minecraft:oak_planks' },
            result: { id: stick, count: 8 },
          },
          stick,
        ),
      },
    });
    const high = patch({
      id: 'high',
      priority: 5,
      data: {
        [stick]: recipeFrom(
          {
            type: 'minecraft:crafting_shaped',
            pattern: ['#', '#'],
            key: { '#': 'minecraft:oak_planks' },
            result: { id: stick, count: 4 },
          },
          stick,
        ),
      },
    });
    const result = applyRecipePatches(index, [high, low]);
    assert.equal(result.applied, 2);
    assert.equal(result.index.byOutput.get(stick)?.[0].outputs[0].count, 4);
    assert.match(result.warnings.join('\n'), /overrides recipe/);
  });

  it('warns about duplicate patch ids', () => {
    const result = applyRecipePatches(index, [
      patch({ id: 'same', data: { 'minecraft:one': recipeFrom(customRecipe('minecraft:oak_log', { id: 'minecraft:one' }), 'minecraft:one') } }),
      patch({ id: 'same', data: { 'minecraft:two': recipeFrom(customRecipe('minecraft:oak_log', { id: 'minecraft:two' }), 'minecraft:two') } }),
    ]);
    assert.equal(result.applied, 2);
    assert.match(result.warnings.join('\n'), /duplicate patch id "same"/);
  });
});

describe('applyRecipePatches: validation', () => {
  const index = woodIndex();

  it('rejects an entry whose recipe id does not match its key', () => {
    const mismatched = { ...recipeFrom(customRecipe('minecraft:oak_log', { id: stick }), stick) };
    const result = applyRecipePatches(index, [
      patch({ id: 'bad-id', data: { 'minecraft:other': mismatched as Recipe } }),
    ]);
    assert.equal(result.applied, 0);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0].message, /does not match its key/);
  });

  it('rejects structurally invalid recipes', () => {
    const invalid = {
      id: 'minecraft:bad',
      kind: 'custom',
      station: 'minecraft:test',
      ingredients: 'nope',
      outputs: [],
    } as unknown as Recipe;
    const result = applyRecipePatches(index, [
      patch({ id: 'invalid', data: { 'minecraft:bad': invalid } }),
    ]);
    assert.equal(result.applied, 0);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0].message, /ingredients/);
  });

  it('rejects a patch that introduces an unresolvable cycle', () => {
    const cycleA = recipeFrom(customRecipe('minecraft:cyc_b', { id: 'minecraft:cyc_a' }), 'minecraft:cyc_a');
    const cycleB = recipeFrom(customRecipe('minecraft:cyc_a', { id: 'minecraft:cyc_b' }), 'minecraft:cyc_b');
    const result = applyRecipePatches(index, [
      patch({
        id: 'cycle',
        data: { 'minecraft:cyc_a': cycleA, 'minecraft:cyc_b': cycleB },
      }),
    ]);
    assert.equal(result.applied, 0);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0].message, /cycle/);
    assert.equal(result.index.byOutput.get('minecraft:cyc_a'), undefined);
  });

  it('can skip cycle validation on request', () => {
    const cycleA = recipeFrom(customRecipe('minecraft:cyc_b', { id: 'minecraft:cyc_a' }), 'minecraft:cyc_a');
    const cycleB = recipeFrom(customRecipe('minecraft:cyc_a', { id: 'minecraft:cyc_b' }), 'minecraft:cyc_b');
    const result = applyRecipePatches(
      index,
      [patch({ id: 'cycle', data: { 'minecraft:cyc_a': cycleA, 'minecraft:cyc_b': cycleB } })],
      { validateCycles: false },
    );
    assert.equal(result.applied, 1);
    assert.equal(result.index.byOutput.get('minecraft:cyc_a')?.length, 1);
  });

  it('accepts a patch that breaks an existing cycle', () => {
    const cyclicIndex = buildIndex({
      'recipe/cyc_a.json': customRecipe('minecraft:cyc_b', { id: 'minecraft:cyc_a' }),
      'recipe/cyc_b.json': customRecipe('minecraft:cyc_a', { id: 'minecraft:cyc_b' }),
    });
    assert.equal(buildRecipeGraph(cyclicIndex).findCycles().length, 1);
    const result = applyRecipePatches(cyclicIndex, [
      patch({ id: 'fix', data: { 'minecraft:cyc_b': null } }),
    ]);
    assert.equal(result.applied, 1);
    assert.equal(result.errors.length, 0);
    assert.deepEqual(buildRecipeGraph(result.index).findCycles(), []);
    assert.equal(buildRecipeGraph(result.index).classify('minecraft:cyc_a'), 'craftable');
  });

  it('rejects a patch that would delete every recipe', () => {
    const tiny = buildRecipeIndex({
      recipes: { 'recipe/one.json': customRecipe('minecraft:oak_log', { id: 'minecraft:one' }) },
    });
    const result = applyRecipePatches(tiny, [patch({ id: 'wipe', data: { 'minecraft:one': null } })]);
    assert.equal(result.applied, 0);
    assert.match(result.errors[0].message, /delete every recipe/);
  });
});

describe('applyRecipePatch (singular)', () => {
  it('wraps a single patch', () => {
    const newRecipe = recipeFrom(customRecipe('minecraft:oak_log', { id: 'minecraft:single' }), 'minecraft:single');
    const result = applyRecipePatch(woodIndex(), patch({ id: 'one', data: { 'minecraft:single': newRecipe } }));
    assert.equal(result.applied, 1);
    assert.equal(result.index.byOutput.get('minecraft:single')?.length, 1);
  });
});
