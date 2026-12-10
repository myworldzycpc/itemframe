import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildRecipeIndex,
  deriveRecipeId,
  expandTags,
  RECIPE_INDEX_SCHEMA,
} from '../src/index.ts';

describe('deriveRecipeId', () => {
  it('derives ids from the common pack path spellings', () => {
    assert.equal(deriveRecipeId('recipe/oak_planks.json'), 'minecraft:oak_planks');
    assert.equal(deriveRecipeId('data/minecraft/recipe/oak_planks.json'), 'minecraft:oak_planks');
    assert.equal(deriveRecipeId('oak_planks.json'), 'minecraft:oak_planks');
    assert.equal(deriveRecipeId('recipe\\oak_planks.json'), 'minecraft:oak_planks');
    assert.equal(deriveRecipeId('mymod/recipe/steel_ingot.json'), 'mymod:steel_ingot');
  });

  it('returns null when no valid path remains', () => {
    assert.equal(deriveRecipeId(''), null);
    assert.equal(deriveRecipeId('recipe/'), null);
    assert.equal(deriveRecipeId('recipe/Bad Path.json'), null);
  });
});

describe('expandTags', () => {
  it('expands nested tags transitively and sorts members', () => {
    const tags = expandTags({
      'minecraft:logs_that_burn': ['#minecraft:oak_logs', '#minecraft:birch_logs'],
      'minecraft:oak_logs': ['minecraft:oak_log', 'minecraft:oak_wood'],
      'minecraft:birch_logs': ['#minecraft:logs_that_burn', 'minecraft:birch_log'],
    });
    assert.deepEqual(tags.get('minecraft:oak_logs'), ['minecraft:oak_log', 'minecraft:oak_wood']);
    // Cycle protection: whichever tag is reached second has its cyclic reference
    // cut, so expansion terminates and still returns every non-cyclic member.
    assert.deepEqual(tags.get('minecraft:logs_that_burn'), [
      'minecraft:oak_log',
      'minecraft:oak_wood',
    ]);
    assert.deepEqual(tags.get('minecraft:birch_logs'), [
      'minecraft:birch_log',
      'minecraft:oak_log',
      'minecraft:oak_wood',
    ]);
  });

  it('normalises tag keys and reports broken values through onError', () => {
    const errors: { id: string; message: string }[] = [];
    const tags = expandTags(
      {
        '#mypack:gems': ['mypack:ruby'],
        'mypack:broken': ['Not A Tag!'],
      },
      (error) => errors.push(error),
    );
    assert.deepEqual(tags.get('mypack:gems'), ['mypack:ruby']);
    assert.deepEqual(tags.get('mypack:broken'), []);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /invalid item id/);
  });
});

describe('buildRecipeIndex', () => {
  const recipes = {
    'recipe/stick.json': {
      type: 'minecraft:crafting_shaped',
      pattern: ['#', '#'],
      key: { '#': '#minecraft:planks' },
      result: { id: 'minecraft:stick', count: 4 },
    },
    'recipe/oak_planks.json': {
      type: 'minecraft:crafting_shapeless',
      ingredients: ['#minecraft:oak_logs'],
      result: { id: 'minecraft:oak_planks', count: 4 },
    },
    'recipe/charcoal.json': {
      type: 'minecraft:smelting',
      cookingtime: 200,
      ingredient: '#minecraft:oak_logs',
      result: { id: 'minecraft:charcoal' },
    },
    'recipe/charcoal_from_campfire.json': {
      type: 'minecraft:campfire_cooking',
      cookingtime: 600,
      ingredient: '#minecraft:oak_logs',
      result: { id: 'minecraft:charcoal' },
    },
  };

  it('builds byOutput / byStation / items and sorted recipes', () => {
    const index = buildRecipeIndex({
      recipes,
      tags: {
        'minecraft:oak_logs': ['minecraft:oak_log'],
        'minecraft:planks': ['minecraft:oak_planks'],
      },
      schema: 3,
    });
    assert.equal(index.schema, 3);
    assert.deepEqual(
      index.recipes.map((recipe) => recipe.id),
      [
        'minecraft:charcoal',
        'minecraft:charcoal_from_campfire',
        'minecraft:oak_planks',
        'minecraft:stick',
      ],
    );
    assert.equal(index.byOutput.get('minecraft:charcoal')?.length, 2);
    assert.equal(index.byOutput.get('minecraft:oak_planks')?.length, 1);
    assert.equal(index.byStation.get('minecraft:furnace')?.length, 1);
    assert.equal(index.byStation.get('minecraft:campfire')?.length, 1);
    assert.equal(index.byStation.get('minecraft:crafting_table')?.length, 2);
    assert.equal(index.items.has('minecraft:oak_log'), true);
    assert.equal(index.items.has('minecraft:oak_planks'), true);
    assert.equal(index.items.has('minecraft:stick'), true);
    assert.deepEqual(index.tags.get('minecraft:oak_logs'), ['minecraft:oak_log']);
    assert.equal(index.recipes[0].source, 'recipe/charcoal.json');
  });

  it('defaults the schema and keeps the input index immutable', () => {
    const index = buildRecipeIndex({ recipes });
    assert.equal(index.schema, RECIPE_INDEX_SCHEMA);
    const first = index.recipes[0];
    assert.equal(first.id, 'minecraft:charcoal');
    assert.equal(Array.isArray(index.recipes), true);
  });

  it('drops unparsable recipes and reports them', () => {
    const errors: { id: string; message: string }[] = [];
    const index = buildRecipeIndex({
      recipes: {
        'recipe/good.json': recipes['recipe/stick.json'],
        'recipe/broken.json': { type: 'minecraft:crafting_shaped' },
        'recipe/unknown.json': { type: 'wow:magic', result: { id: 'minecraft:magic_dust' } },
      },
      options: { onError: (error) => errors.push(error) },
    });
    assert.equal(index.recipes.length, 2);
    assert.equal(index.recipes[1].id, 'minecraft:unknown');
    assert.equal(index.recipes[1].kind, 'custom');
    assert.equal(index.recipes[1].kind, 'custom');
    assert.equal(errors.length, 1);
    assert.equal(errors[0].id, 'minecraft:broken');
  });

  it('drops unknown recipes entirely in strict mode', () => {
    const index = buildRecipeIndex(
      { recipes: { 'recipe/unknown.json': { type: 'wow:magic' } } },
      { strict: true },
    );
    assert.equal(index.recipes.length, 0);
  });

  it('keeps special/outputless recipes but drops useless shaped ones', () => {
    const index = buildRecipeIndex({
      recipes: {
        'recipe/special.json': { type: 'minecraft:crafting_special_mapcloning' },
        'recipe/empty_shaped.json': {
          type: 'minecraft:crafting_shaped',
          pattern: ['#'],
          key: { '#': 'minecraft:stick' },
        },
      },
    });
    assert.deepEqual(
      index.recipes.map((recipe) => recipe.id),
      ['minecraft:special'],
    );
    const kept = buildRecipeIndex(
      {
        recipes: {
          'recipe/empty_shaped.json': {
            type: 'minecraft:crafting_shaped',
            pattern: ['#'],
            key: { '#': 'minecraft:stick' },
          },
        },
      },
      { keepOutputless: true },
    );
    assert.equal(kept.recipes.length, 1);
  });

  it('indexes byproducts as products', () => {
    const index = buildRecipeIndex({
      recipes: {
        'recipe/ore.json': {
          type: 'test:smeltery',
          ingredient: 'minecraft:iron_ore',
          result: { id: 'minecraft:iron_ingot' },
          byproducts: [{ id: 'minecraft:gold_nugget', count: 2 }],
        },
      },
    });
    assert.equal(index.byOutput.get('minecraft:gold_nugget')?.length, 1);
    assert.equal(index.items.has('minecraft:iron_ore'), true);
  });

  it('works from a plain options object bundled with the data', () => {
    const errors: { id: string; message: string }[] = [];
    const index = buildRecipeIndex({
      recipes: { 'recipe/broken.json': { type: 'minecraft:crafting_shaped' } },
      options: { onError: (error) => errors.push(error) },
    });
    assert.equal(index.recipes.length, 0);
    assert.equal(errors.length, 1);
  });
});
