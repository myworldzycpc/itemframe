import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  findRecipes,
  ingredientMatches,
  matchRecipe,
  type Recipe,
  type RecipeGrid,
} from '../src/index.ts';
import { WOOD_TAGS, buildIndex, makeGrid, woodIndex } from './fixtures.ts';

function gridFromRows(rows: (string | null)[][]): RecipeGrid {
  return {
    width: Math.max(0, ...rows.map((row) => row.length)),
    height: rows.length,
    slots: rows,
  };
}

const planks = 'minecraft:oak_planks';
const stick = 'minecraft:stick';
const empty = null;

describe('ingredientMatches', () => {
  it('matches items, options and tags', () => {
    const tags = new Map([['minecraft:planks', ['minecraft:oak_planks', 'minecraft:birch_planks']]]);
    assert.equal(ingredientMatches(planks, planks, tags), true);
    assert.equal(ingredientMatches(planks, stick, tags), false);
    assert.equal(ingredientMatches('#minecraft:planks', 'minecraft:birch_planks', tags), true);
    assert.equal(ingredientMatches({ options: ['#minecraft:planks'], count: 3 }, planks, tags), true);
    assert.equal(ingredientMatches(['minecraft:dirt', planks], planks, tags), true);
    assert.equal(ingredientMatches(planks, null, tags), false);
    assert.equal(ingredientMatches('#minecraft:planks', planks), false);
    assert.equal(ingredientMatches('#unknown:tag', planks, tags), false);
  });
});

describe('matchRecipe: shaped', () => {
  const index = woodIndex();
  const stickRecipe = index.byOutput.get(stick)?.[0] as Recipe;

  it('matches regardless of the pattern offset in the grid', () => {
    assert.equal(
      matchRecipe(stickRecipe, gridFromRows([[planks, empty, empty], [empty, empty, empty]]), index.tags),
      false,
    );
    assert.equal(
      matchRecipe(stickRecipe, gridFromRows([[planks, empty], [planks, empty]]), index.tags),
      true,
    );
    assert.equal(
      matchRecipe(stickRecipe, gridFromRows([[empty, empty, planks], [empty, empty, planks]]), index.tags),
      true,
    );
    assert.equal(
      matchRecipe(stickRecipe, gridFromRows([[empty, planks, empty], [empty, planks, empty]]), index.tags),
      true,
    );
  });

  it('rejects wrong shapes and stray items', () => {
    const vertical = gridFromRows([[planks], [planks]]);
    assert.equal(matchRecipe(stickRecipe, vertical, index.tags), true);
    assert.equal(
      matchRecipe(stickRecipe, gridFromRows([[planks], [planks], [planks]]), index.tags),
      false,
    );
    assert.equal(
      matchRecipe(
        stickRecipe,
        gridFromRows([
          [planks, empty],
          [planks, planks],
        ]),
        index.tags,
      ),
      false,
    );
    // Adding an unrelated item expands the bounding box: no match.
    assert.equal(
      matchRecipe(
        stickRecipe,
        gridFromRows([
          [planks, empty, empty],
          [planks, empty, stick],
        ]),
        index.tags,
      ),
      false,
    );
  });

  it('needs tags to resolve tag-based patterns', () => {
    const grid = gridFromRows([[planks], [planks]]);
    assert.equal(matchRecipe(stickRecipe, grid, index.tags), true);
    assert.equal(matchRecipe(stickRecipe, grid), false);
  });

  it('matches mirrored layouts and reports the mirror flag', () => {
    const stairsIndex = buildIndex({
      'recipe/stairs.json': {
        type: 'minecraft:crafting_shaped',
        pattern: ['#  ', '## ', '###'],
        key: { '#': planks },
        result: { id: 'minecraft:oak_stairs', count: 4 },
      },
    });
    const stairs = stairsIndex.recipes[0];
    const normal = gridFromRows([
      [planks, empty, empty],
      [planks, planks, empty],
      [planks, planks, planks],
    ]);
    const mirrored = gridFromRows([
      [empty, empty, planks],
      [empty, planks, planks],
      [planks, planks, planks],
    ]);
    assert.equal(matchRecipe(stairs, normal, stairsIndex.tags), true);
    assert.equal(matchRecipe(stairs, mirrored, stairsIndex.tags), true);
    assert.deepEqual(
      findRecipes(stairsIndex, normal).map((match) => [match.recipe.id, match.mirrored]),
      [['minecraft:stairs', false]],
    );
    assert.deepEqual(
      findRecipes(stairsIndex, mirrored).map((match) => [match.recipe.id, match.mirrored]),
      [['minecraft:stairs', true]],
    );

    const nonMirrorable = { ...stairs, mirrorable: false };
    assert.equal(matchRecipe(nonMirrorable, mirrored, stairsIndex.tags), false);
  });
});

describe('matchRecipe: shapeless', () => {
  const index = buildIndex({
    'recipe/two_sticks.json': {
      type: 'minecraft:crafting_shapeless',
      ingredients: ['minecraft:stick', 'minecraft:stick'],
      result: { id: 'minecraft:test_two_sticks' },
    },
    'recipe/plank_bundle.json': {
      type: 'minecraft:crafting_shapeless',
      ingredients: ['#minecraft:planks'],
      result: { id: 'minecraft:test_plank_bundle' },
    },
    'recipe/alt_bundle.json': {
      type: 'minecraft:crafting_shapeless',
      ingredients: [['minecraft:oak_planks', 'minecraft:birch_planks']],
      result: { id: 'minecraft:test_alt_bundle' },
    },
  }, {
    'minecraft:planks': ['minecraft:birch_planks', 'minecraft:oak_planks'],
  });
  const twoSticks = index.byOutput.get('minecraft:test_two_sticks')?.[0] as Recipe;
  const plankBundle = index.byOutput.get('minecraft:test_plank_bundle')?.[0] as Recipe;
  const altBundle = index.byOutput.get('minecraft:test_alt_bundle')?.[0] as Recipe;

  it('handles duplicate ingredient items', () => {
    assert.equal(
      matchRecipe(twoSticks, gridFromRows([[stick, empty], [stick, empty]]), index.tags),
      true,
    );
    assert.equal(
      matchRecipe(twoSticks, gridFromRows([[stick, empty], [planks, empty]]), index.tags),
      false,
    );
    assert.equal(
      matchRecipe(twoSticks, gridFromRows([[stick, stick], [planks, empty]]), index.tags),
      false,
    );
  });

  it('matches tag ingredients through the tag map', () => {
    assert.equal(
      matchRecipe(plankBundle, gridFromRows([[planks, empty]]), index.tags),
      true,
    );
    assert.equal(
      matchRecipe(plankBundle, gridFromRows([['minecraft:birch_planks', empty]]), index.tags),
      true,
    );
    assert.equal(matchRecipe(plankBundle, gridFromRows([[planks, empty]])), false);
  });

  it('matches multi-option ingredients', () => {
    assert.equal(
      matchRecipe(altBundle, gridFromRows([['minecraft:birch_planks', empty]]), index.tags),
      true,
    );
    assert.equal(
      matchRecipe(altBundle, gridFromRows([['minecraft:spruce_planks', empty]]), index.tags),
      false,
    );
  });

  it('rejects grids with the wrong number of items', () => {
    assert.equal(matchRecipe(twoSticks, gridFromRows([[stick, stick]]), index.tags), true);
    assert.equal(matchRecipe(twoSticks, gridFromRows([[stick, stick], [stick, empty]]), index.tags), false);
  });
});

describe('findRecipes', () => {
  it('returns matches in index order and honours options', () => {
    const index = woodIndex();
    const grid = makeGrid(3, 3);
    grid.put(0, 0, planks);
    grid.put(0, 1, planks);
    const recipeGrid = { width: 3, height: 3, slots: grid.slots() };

    const all = findRecipes(index, recipeGrid);
    assert.deepEqual(all.map((match) => match.recipe.id), ['minecraft:stick']);
    assert.equal(all[0].mirrored, false);

    assert.deepEqual(findRecipes(index, recipeGrid, { station: 'minecraft:furnace' }), []);
    assert.deepEqual(findRecipes(index, recipeGrid, { kinds: ['shapeless'] }), []);
    assert.equal(findRecipes(index, recipeGrid, { limit: 0 }).length, 0);
    assert.equal(findRecipes(index, recipeGrid, { limit: 1 }).length, 1);
  });

  it('never matches non-grid recipe kinds', () => {
    const index = buildIndex({
      'recipe/smelt.json': {
        type: 'minecraft:smelting',
        ingredient: 'minecraft:oak_log',
        result: { id: 'minecraft:charcoal' },
      },
    });
    const recipe = index.recipes[0];
    assert.equal(
      matchRecipe(recipe, { width: 1, height: 1, slots: [['minecraft:oak_log']] }),
      false,
    );
    assert.deepEqual(findRecipes(index, { width: 1, height: 1, slots: [['minecraft:oak_log']] }), []);
  });
});
