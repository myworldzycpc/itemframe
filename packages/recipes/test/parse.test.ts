import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeIngredient, normalizeOutput, parseRecipe } from '../src/index.ts';

const context = { id: 'minecraft:test_recipe', source: 'recipe/test_recipe.json' };

describe('parseRecipe: craftable vanilla types', () => {
  it('parses crafting_shaped with padding, key usage and result', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:crafting_shaped',
        category: 'misc',
        group: 'boat',
        key: { '#': 'minecraft:oak_planks' },
        pattern: ['# #', '###'],
        result: { count: 1, id: 'minecraft:oak_boat' },
      },
      { id: 'minecraft:oak_boat', source: 'recipe/oak_boat.json' },
    );
    assert.ok(recipe);
    assert.equal(recipe.kind, 'shaped');
    assert.equal(recipe.station, 'minecraft:crafting_table');
    assert.equal(recipe.mirrorable, true);
    assert.equal(recipe.group, 'boat');
    assert.equal(recipe.category, 'misc');
    assert.equal(recipe.source, 'recipe/oak_boat.json');
    assert.deepEqual(recipe.layout, [
      ['#', null, '#'],
      ['#', '#', '#'],
    ]);
    assert.deepEqual(recipe.key?.['#'], {
      options: ['minecraft:oak_planks'],
      count: 1,
    });
    // The flattened ingredient list counts every pattern occurrence.
    assert.deepEqual(recipe.ingredients, [{ options: ['minecraft:oak_planks'], count: 5 }]);
    assert.deepEqual(recipe.outputs, [{ id: 'minecraft:oak_boat', count: 1 }]);
  });

  it('keeps leading spaces of a shaped pattern as empty cells', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:crafting_shaped',
        key: { '#': 'minecraft:oak_planks' },
        pattern: ['#  ', '## ', '###'],
        result: { id: 'minecraft:oak_stairs', count: 4 },
      },
      { id: 'minecraft:oak_stairs' },
    );
    assert.ok(recipe?.layout);
    assert.equal(recipe.layout.length, 3);
    assert.equal(recipe.layout[0].length, 3);
    assert.deepEqual(recipe.ingredients, [{ options: ['minecraft:oak_planks'], count: 6 }]);
  });

  it('pads ragged shaped rows', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:crafting_shaped',
        key: { '#': 'minecraft:stick' },
        pattern: ['#', '##'],
        result: 'minecraft:oak_sign',
      },
      { id: 'minecraft:oak_sign' },
    );
    assert.deepEqual(recipe?.layout, [
      ['#', null],
      ['#', '#'],
    ]);
    assert.deepEqual(recipe?.outputs, [{ id: 'minecraft:oak_sign', count: 1 }]);
  });

  it('parses multi-option shaped keys in first-use order', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:crafting_shaped',
        key: { '#': 'minecraft:stick', X: ['minecraft:coal', 'minecraft:charcoal'] },
        pattern: ['X', '#'],
        result: { id: 'minecraft:torch', count: 4 },
      },
      { id: 'minecraft:torch' },
    );
    assert.deepEqual(recipe?.ingredients, [
      { options: ['minecraft:coal', 'minecraft:charcoal'], count: 1 },
      { options: ['minecraft:stick'], count: 1 },
    ]);
  });

  it('parses crafting_shapeless with a tag ingredient and output count', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:crafting_shapeless',
        category: 'building',
        group: 'planks',
        ingredients: ['#minecraft:oak_logs'],
        result: { count: 4, id: 'minecraft:oak_planks' },
      },
      { id: 'minecraft:oak_planks' },
    );
    assert.ok(recipe);
    assert.equal(recipe.kind, 'shapeless');
    assert.deepEqual(recipe.ingredients, [{ options: ['#minecraft:oak_logs'], count: 1 }]);
    assert.deepEqual(recipe.outputs, [{ id: 'minecraft:oak_planks', count: 4 }]);
    assert.equal(recipe.group, 'planks');
  });

  it('keeps duplicate shapeless ingredients separate', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:crafting_shapeless',
        ingredients: ['minecraft:stick', 'minecraft:stick'],
        result: { id: 'minecraft:test' },
      },
      { id: 'minecraft:test' },
    );
    assert.equal(recipe?.ingredients.length, 2);
    assert.deepEqual(recipe?.ingredients[1], { options: ['minecraft:stick'], count: 1 });
  });

  it('rejects shaped recipes with layout symbols missing from key', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:crafting_shaped',
        key: { '#': 'minecraft:stick' },
        pattern: ['#X'],
        result: { id: 'minecraft:bad' },
      },
      { id: 'minecraft:bad' },
    );
    assert.equal(recipe, null);
  });

  it('rejects shaped recipes without a pattern', () => {
    assert.equal(parseRecipe({ type: 'minecraft:crafting_shaped' }, context), null);
  });
});

describe('parseRecipe: processing vanilla types', () => {
  it('parses smelting with duration, experience and a tag input', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:smelting',
        category: 'misc',
        cookingtime: 200,
        experience: 0.15,
        ingredient: '#minecraft:logs_that_burn',
        result: { id: 'minecraft:charcoal' },
      },
      { id: 'minecraft:charcoal' },
    );
    assert.equal(recipe?.kind, 'smelting');
    assert.equal(recipe?.station, 'minecraft:furnace');
    assert.equal(recipe?.duration, 200);
    assert.equal(recipe?.experience, 0.15);
    assert.deepEqual(recipe?.ingredients, [
      { options: ['#minecraft:logs_that_burn'], count: 1 },
    ]);
  });

  it('maps blasting, smoking and campfire cooking to their stations', () => {
    const blasting = parseRecipe(
      {
        type: 'minecraft:blasting',
        cookingtime: 100,
        experience: 0.7,
        ingredient: 'minecraft:iron_ore',
        result: { id: 'minecraft:iron_ingot' },
      },
      { id: 'minecraft:iron_ingot_from_blasting' },
    );
    const smoking = parseRecipe(
      {
        type: 'minecraft:smoking',
        cookingtime: 100,
        ingredient: 'minecraft:beef',
        result: { id: 'minecraft:cooked_beef' },
      },
      { id: 'minecraft:cooked_beef_from_smoking' },
    );
    const campfire = parseRecipe(
      {
        type: 'minecraft:campfire_cooking',
        cookingtime: 600,
        ingredient: 'minecraft:beef',
        result: { id: 'minecraft:cooked_beef' },
      },
      { id: 'minecraft:cooked_beef_from_campfire' },
    );
    assert.equal(blasting?.station, 'minecraft:blast_furnace');
    assert.equal(blasting?.duration, 100);
    assert.equal(smoking?.station, 'minecraft:smoker');
    assert.equal(campfire?.station, 'minecraft:campfire');
    assert.equal(campfire?.duration, 600);
  });

  it('parses stonecutting with its result count', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:stonecutting',
        ingredient: 'minecraft:andesite',
        result: { count: 2, id: 'minecraft:andesite_slab' },
      },
      { id: 'minecraft:andesite_slab_from_andesite_stonecutting' },
    );
    assert.equal(recipe?.kind, 'stonecutting');
    assert.equal(recipe?.station, 'minecraft:stonecutter');
    assert.deepEqual(recipe?.outputs, [{ id: 'minecraft:andesite_slab', count: 2 }]);
  });

  it('parses smithing_transform with base/addition consumed and template/base as catalysts', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:smithing_transform',
        addition: '#minecraft:netherite_tool_materials',
        base: 'minecraft:diamond_axe',
        result: { id: 'minecraft:netherite_axe' },
        template: 'minecraft:netherite_upgrade_smithing_template',
      },
      { id: 'minecraft:netherite_axe_smithing' },
    );
    assert.equal(recipe?.kind, 'smithing_transform');
    assert.equal(recipe?.station, 'minecraft:smithing_table');
    assert.deepEqual(recipe?.outputs, [{ id: 'minecraft:netherite_axe', count: 1 }]);
    assert.deepEqual(recipe?.ingredients, [
      { options: ['minecraft:diamond_axe'], count: 1 },
      { options: ['#minecraft:netherite_tool_materials'], count: 1 },
    ]);
    assert.deepEqual(recipe?.catalysts, [
      { options: ['minecraft:netherite_upgrade_smithing_template'], count: 1 },
      { options: ['minecraft:diamond_axe'], count: 1 },
    ]);
  });

  it('parses smithing_trim as an outputless recipe keyed by its pattern', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:smithing_trim',
        addition: '#minecraft:trim_materials',
        base: '#minecraft:trimmable_armor',
        pattern: 'minecraft:bolt',
        template: 'minecraft:bolt_armor_trim_smithing_template',
      },
      { id: 'minecraft:bolt_armor_trim_smithing_template_smithing_trim' },
    );
    assert.equal(recipe?.kind, 'smithing_trim');
    assert.deepEqual(recipe?.outputs, []);
    assert.equal(recipe?.group, 'minecraft:bolt');
    assert.equal(recipe?.catalysts?.length, 1);
    assert.equal(recipe?.catalysts?.[0].options[0], 'minecraft:bolt_armor_trim_smithing_template');
  });

  it('parses crafting_special_* as special descriptors', () => {
    const recipe = parseRecipe(
      { type: 'minecraft:crafting_special_firework_rocket', category: 'misc' },
      { id: 'minecraft:firework_rocket' },
    );
    assert.equal(recipe?.kind, 'special');
    assert.equal(recipe?.station, 'minecraft:crafting_table');
    assert.deepEqual(recipe?.ingredients, []);
    assert.deepEqual(recipe?.outputs, []);
  });

  it('treats crafting_decorated_pot as special too', () => {
    const recipe = parseRecipe(
      { type: 'minecraft:crafting_decorated_pot', category: 'misc' },
      { id: 'minecraft:decorated_pot' },
    );
    assert.equal(recipe?.kind, 'special');
  });
});

describe('parseRecipe: custom / unknown types', () => {
  it('keeps unknown types as custom in non-strict mode', () => {
    const recipe = parseRecipe(
      {
        type: 'create:mixing',
        ingredients: ['minecraft:water_bucket', 'minecraft:wheat'],
        result: { id: 'create:dough', count: 2 },
        duration: 240,
      },
      { id: 'create:dough_mixing' },
    );
    assert.equal(recipe?.kind, 'custom');
    assert.equal(recipe?.station, 'create:mixing');
    assert.equal(recipe?.duration, 240);
    assert.deepEqual(recipe?.outputs, [{ id: 'create:dough', count: 2 }]);
    assert.equal(recipe?.ingredients.length, 2);
  });

  it('drops unknown types in strict mode', () => {
    assert.equal(
      parseRecipe({ type: 'create:mixing' }, { id: 'create:x', strict: true }),
      null,
    );
  });

  it('returns null for missing or malformed types', () => {
    assert.equal(parseRecipe({}, context), null);
    assert.equal(parseRecipe({ type: 'Not A Type' }, context), null);
    assert.equal(parseRecipe(null, context), null);
    assert.equal(parseRecipe('nope', context), null);
  });

  it('parses generic byproducts, catalysts and probabilistic outputs', () => {
    const recipe = parseRecipe(
      {
        type: 'test:smeltery',
        ingredient: 'minecraft:iron_ore',
        result: { id: 'minecraft:iron_ingot', count: 2 },
        byproducts: [{ id: 'minecraft:gold_nugget', count: 1, chance: 0.5 }],
        catalysts: ['minecraft:lava_bucket'],
      },
      { id: 'test:smelting' },
    );
    assert.equal(recipe?.kind, 'custom');
    assert.equal(recipe?.outputs.length, 1);
    assert.equal(recipe?.byproducts?.length, 1);
    assert.equal(recipe?.byproducts?.[0].chance, 0.5);
    assert.equal(recipe?.catalysts?.[0].options[0], 'minecraft:lava_bucket');
  });

  it('normalises the recipe id from context and keeps source', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:crafting_shapeless',
        ingredients: ['minecraft:oak_log'],
        result: { id: 'minecraft:oak_planks', count: 4 },
      },
      { id: 'MineCraft:Oak_Planks', source: 'data/minecraft/recipe/oak_planks.json' },
    );
    assert.equal(recipe?.id, 'minecraft:oak_planks');
    assert.equal(recipe?.source, 'data/minecraft/recipe/oak_planks.json');
  });
});

describe('ingredient and output normalisation', () => {
  it('accepts every ingredient spelling', () => {
    assert.deepEqual(normalizeIngredient('ns:item'), { options: ['ns:item'], count: 1 });
    assert.deepEqual(normalizeIngredient('oak_planks'), {
      options: ['minecraft:oak_planks'],
      count: 1,
    });
    assert.deepEqual(normalizeIngredient({ item: 'minecraft:stick' }), {
      options: ['minecraft:stick'],
      count: 1,
    });
    assert.deepEqual(normalizeIngredient({ id: 'minecraft:stick' }), {
      options: ['minecraft:stick'],
      count: 1,
    });
    assert.deepEqual(normalizeIngredient('#minecraft:planks'), {
      options: ['#minecraft:planks'],
      count: 1,
    });
    assert.deepEqual(normalizeIngredient({ tag: 'minecraft:planks' }), {
      options: ['#minecraft:planks'],
      count: 1,
    });
    assert.deepEqual(normalizeIngredient({ item: 'minecraft:stick', count: 3 }), {
      options: ['minecraft:stick'],
      count: 3,
    });
  });

  it('unions multi-option arrays and deduplicates', () => {
    assert.deepEqual(
      normalizeIngredient(['minecraft:oak_planks', '#minecraft:planks', 'minecraft:oak_planks']),
      { options: ['minecraft:oak_planks', '#minecraft:planks'], count: 1 },
    );
  });

  it('returns null when nothing usable is left', () => {
    assert.equal(normalizeIngredient(null), null);
    assert.equal(normalizeIngredient({}), null);
    assert.equal(normalizeIngredient(['Not Valid!']), null);
    assert.equal(normalizeIngredient(42), null);
  });

  it('normalises outputs in both spellings', () => {
    assert.deepEqual(normalizeOutput('minecraft:stick'), { id: 'minecraft:stick', count: 1 });
    assert.deepEqual(normalizeOutput({ item: 'minecraft:stick', count: 2 }), {
      id: 'minecraft:stick',
      count: 2,
    });
    assert.deepEqual(normalizeOutput({ id: 'minecraft:stick', chance: 0.25 }), {
      id: 'minecraft:stick',
      count: 1,
      chance: 0.25,
    });
    assert.equal(normalizeOutput({ id: 'Bad Id' }), null);
  });
});
