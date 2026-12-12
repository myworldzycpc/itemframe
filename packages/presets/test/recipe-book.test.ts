/**
 * Recipe book tests.
 *
 * Category derivation, filtering, paging and `placeInto` are all DOM-free; the
 * placement tests drive a real `InventoryState` grid so the interaction with
 * `@itemframe/recipes`' `placeRecipe` is exercised end to end.
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { InventoryState, playerInventoryWithHotbar } from '@itemframe/inventory';
import type { Recipe } from '@itemframe/recipes';

import {
  RecipeBookModel,
  categoryOfRecipe,
  categoryTitle,
  inferRecipeGrid,
  type RecipeBookChangeEvent,
} from '../src/recipe-book.ts';
import { createTestIndex, stack } from './support.ts';

/** A grid inventory with `craftSize²` crafting cells plus a virtual result. */
function createGridInventory(
  craftSize: 2 | 3,
  items: Record<string, [string, number]> = {},
): { inventory: InventoryState; gridSlots: string[] } {
  const gridSlots = Array.from({ length: craftSize * craftSize }, (_, index) => `craft.${index}`);
  const inventory = new InventoryState({
    slots: [
      ...gridSlots.map((id) => ({ id, container: 'craft' })),
      { id: 'craft.result', container: 'craft', role: 'result' as const, readOnly: true },
      ...playerInventoryWithHotbar(),
    ],
    items,
  });
  return { inventory, gridSlots };
}

/** Extra shapeless recipes used to force a second page (20 per page). */
function fillerRecipes(): Recipe[] {
  return Array.from({ length: 25 }, (_, index) => ({
    id: `mymod:filler_${index}`,
    station: 'minecraft:crafting_table',
    kind: 'shapeless' as const,
    ingredients: [{ options: ['minecraft:oak_planks'], count: 1 }],
    outputs: [{ id: `mymod:filler_${index}`, count: 1 }],
    category: 'misc',
  }));
}

test('categories derive from category, then group, then station', () => {
  assert.equal(
    categoryOfRecipe({ ...createTestIndex().recipes[0], category: 'building', group: undefined }),
    'building',
  );
  assert.equal(
    categoryOfRecipe({ ...createTestIndex().recipes[0], category: undefined, group: 'planks' }),
    'planks',
  );
  assert.equal(
    categoryOfRecipe({ ...createTestIndex().recipes[0], category: undefined, group: undefined }),
    'crafting_table',
    'station path is the last fallback',
  );
  const title = categoryTitle('building');
  assert.equal(typeof title, 'object');
  assert.equal((title as { translate?: string }).translate, 'itemframe.category.building');
  assert.equal((title as { fallback?: string }).fallback, 'Building');
});

test('inferRecipeGrid recognises square grids and degrades otherwise', () => {
  assert.deepEqual(inferRecipeGrid(4), { width: 2, height: 2 });
  assert.deepEqual(inferRecipeGrid(9), { width: 3, height: 3 });
  assert.deepEqual(inferRecipeGrid(5), { width: 5, height: 1 });
  assert.deepEqual(inferRecipeGrid(0), { width: 1, height: 1 });
});

test('the book defaults to the vanilla 4×5 visible grid', () => {
  const book = new RecipeBookModel({ index: createTestIndex() });
  assert.equal(book.columns, 4);
  assert.equal(book.rows, 5);
  assert.equal(book.pageSize, 20);
  assert.deepEqual(book.grid, { width: 4, height: 5 });
  assert.equal(book.page, 0);
  assert.equal(book.maxPage, 0);
  assert.equal(book.selected, null);
  assert.equal(book.station, null);
  assert.equal(book.category, null);
  assert.equal(book.recipeCount, createTestIndex().recipes.length);
});

test('categories are derived per station and sorted', () => {
  const book = new RecipeBookModel({ index: createTestIndex() });
  const categories = book.categories;
  assert.deepEqual(
    categories.map((category) => category.id),
    ['blast_furnace', 'building', 'campfire', 'furnace', 'misc', 'smoker'],
  );
  assert.equal(categories.find((category) => category.id === 'misc')?.recipeCount, 2);
  assert.equal(categories.find((category) => category.id === 'building')?.recipeCount, 1);
  assert.equal(categories.find((category) => category.id === 'furnace')?.recipeCount, 2);
});

test('setStation filters the list and drops an invalid category', () => {
  const book = new RecipeBookModel({
    index: createTestIndex(),
    station: 'minecraft:crafting_table',
    initialCategory: 'misc',
  });
  assert.deepEqual(
    book.recipes.map((recipe) => recipe.id),
    ['minecraft:stick', 'minecraft:crafting_table'],
  );
  assert.equal(book.setStation('minecraft:furnace'), true);
  assert.equal(book.station, 'minecraft:furnace');
  assert.equal(book.category, null, 'misc does not exist at the furnace');
  assert.deepEqual(
    book.recipes.map((recipe) => recipe.id),
    ['minecraft:iron_ingot', 'minecraft:copper_ingot'],
  );
  assert.equal(book.setStation('minecraft:furnace'), false);
  assert.equal(book.setStation(null), true);
  assert.equal(book.station, null);
});

test('setCategory filters without breaking the station scope', () => {
  const book = new RecipeBookModel({ index: createTestIndex(), station: 'minecraft:crafting_table' });
  assert.equal(book.setCategory('misc'), true);
  assert.equal(book.category, 'misc');
  assert.deepEqual(
    book.recipes.map((recipe) => recipe.id),
    ['minecraft:stick', 'minecraft:crafting_table'],
  );
  assert.equal(book.setCategory('missing'), false, 'unknown categories are rejected');
  assert.equal(book.setCategory(null), true);
  assert.equal(book.recipeCount, 3);
});

test('search matches recipe ids, outputs and groups', () => {
  const book = new RecipeBookModel({ index: createTestIndex() });
  assert.equal(book.setQuery('plank'), true);
  assert.deepEqual(
    book.recipes.map((recipe) => recipe.id),
    ['minecraft:oak_planks'],
  );
  book.setQuery('IRON');
  assert.deepEqual(
    book.recipes.map((recipe) => recipe.id),
    ['minecraft:iron_ingot', 'minecraft:iron_ingot_blasting'],
  );
  book.setQuery('no-such-recipe');
  assert.equal(book.recipeCount, 0);
  assert.equal(book.maxPage, 0);
});

test('paging honours the configured 4×5 window', () => {
  const book = new RecipeBookModel({ index: createTestIndex(fillerRecipes()), station: 'minecraft:crafting_table' });
  assert.equal(book.recipeCount, 28);
  assert.equal(book.maxPage, 1);
  assert.equal(book.pageRecipes.length, 20);
  assert.equal(book.setPage(1), true);
  assert.equal(book.pageRecipes.length, 8);
  assert.equal(book.nextPage(), false);
  assert.equal(book.setPage(-3), true);
  assert.equal(book.page, 0);
  assert.equal(book.pageRecipes.length, 20);
});

test('applies a caller filter before pagination', () => {
  const index = createTestIndex();
  const model = new RecipeBookModel({ index, columns: 2, rows: 2 });
  const total = model.recipeCount;
  assert.ok(total > 4, 'fixture needs more recipes than one page');

  model.setFilter((recipe) => recipe.outputs[0]?.id === 'minecraft:stick');
  assert.equal(model.recipeCount, 1);
  assert.equal(model.maxPage, 0);
  assert.equal(model.pageRecipes.length, 1);

  model.setFilter(null);
  assert.equal(model.recipeCount, total);
});

test('re-runs the caller filter without changing the page', () => {
  const index = createTestIndex();
  const model = new RecipeBookModel({ index, columns: 2, rows: 2 });
  let allowed = new Set(index.recipes.slice(0, 3).map((recipe) => recipe.id));
  model.setFilter((recipe) => allowed.has(recipe.id));
  assert.equal(model.recipeCount, 3);

  // Shrink the underlying set, as an inventory change would, and re-run.
  allowed = new Set(index.recipes.slice(0, 1).map((recipe) => recipe.id));
  model.invalidateFilters();
  assert.equal(model.recipeCount, 1);
});

test('select accepts a recipe, an id and null', () => {
  const index = createTestIndex();
  const book = new RecipeBookModel({ index });
  const stick = index.recipes.find((recipe) => recipe.id === 'minecraft:stick');
  assert.ok(stick);
  assert.equal(book.select(stick), true);
  assert.equal(book.selected, stick);
  assert.equal(book.select(stick), false);
  assert.equal(book.select('minecraft:oak_planks'), true);
  assert.equal(book.selected?.id, 'minecraft:oak_planks');
  assert.equal(book.select('does-not-exist'), true);
  assert.equal(book.selected, null);
});

test('placeInto fills a 3×3 grid from storage and consumes items', () => {
  const index = createTestIndex();
  const book = new RecipeBookModel({ index });
  book.select('minecraft:crafting_table');
  const { inventory, gridSlots } = createGridInventory(3, {
    'main.0': ['minecraft:oak_planks', 4],
  });

  const result = book.placeInto(inventory, gridSlots);
  assert.ok(result);
  assert.equal(result.placed, true);
  assert.equal(result.missing.length, 0);
  assert.deepEqual(inventory.get('craft.0'), stack('minecraft:oak_planks', 1));
  assert.deepEqual(inventory.get('craft.1'), stack('minecraft:oak_planks', 1));
  assert.deepEqual(inventory.get('craft.3'), stack('minecraft:oak_planks', 1));
  assert.deepEqual(inventory.get('craft.4'), stack('minecraft:oak_planks', 1));
  assert.equal(inventory.get('craft.2'), null);
  assert.equal(inventory.countItem('minecraft:oak_planks'), 4, 'four planks now live in the grid');
});

test('placeInto reports exact missing counts when storage is short', () => {
  const book = new RecipeBookModel({ index: createTestIndex() });
  book.select('minecraft:crafting_table');
  const { inventory, gridSlots } = createGridInventory(3, {
    'main.1': ['minecraft:oak_planks', 2],
  });
  const result = book.placeInto(inventory, gridSlots);
  assert.ok(result);
  assert.equal(result.placed, false);
  assert.deepEqual(result.missing, [{ option: 'minecraft:oak_planks', count: 2 }]);
  assert.equal(inventory.countItem('minecraft:oak_planks'), 2, 'only two planks were placed');
});

test('placement reuses items already in the grid but never consumes them from storage', () => {
  const book = new RecipeBookModel({ index: createTestIndex() });
  book.select('minecraft:crafting_table');
  const { inventory, gridSlots } = createGridInventory(3, {
    'craft.0': ['minecraft:oak_planks', 1],
    'main.0': ['minecraft:oak_planks', 3],
  });
  const result = book.placeInto(inventory, gridSlots);
  assert.ok(result);
  assert.equal(result.placed, true);
  assert.equal(inventory.get('craft.0')?.count, 1);
  assert.equal(inventory.countItem('minecraft:oak_planks'), 4);
});

test('placeInto works with a 2×2 player grid', () => {
  const book = new RecipeBookModel({ index: createTestIndex() });
  book.select('minecraft:stick');
  const { inventory, gridSlots } = createGridInventory(2, {
    'main.0': ['minecraft:oak_planks', 2],
  });
  const result = book.placeInto(inventory, gridSlots);
  assert.ok(result);
  assert.equal(result.placed, true);
  assert.deepEqual(inventory.get('craft.0'), stack('minecraft:oak_planks', 1));
  assert.deepEqual(inventory.get('craft.2'), stack('minecraft:oak_planks', 1));
});

test('placeInto refuses to overwrite incompatible grid contents by default', () => {
  const book = new RecipeBookModel({ index: createTestIndex() });
  book.select('minecraft:crafting_table');
  const { inventory, gridSlots } = createGridInventory(2, {
    'craft.0': ['minecraft:stone', 1],
    'main.0': ['minecraft:oak_planks', 4],
  });
  const blocked = book.placeInto(inventory, gridSlots);
  assert.ok(blocked);
  assert.equal(blocked.placed, false);
  assert.equal(inventory.get('craft.0')?.id, 'minecraft:stone');

  const replaced = book.placeInto(inventory, gridSlots, { allowReplace: true });
  assert.ok(replaced);
  assert.equal(replaced.placed, true);
  assert.equal(inventory.get('craft.0')?.id, 'minecraft:oak_planks');
});

test('placeInto returns null until a recipe is selected', () => {
  const book = new RecipeBookModel({ index: createTestIndex() });
  const { inventory, gridSlots } = createGridInventory(3);
  assert.equal(book.placeInto(inventory, gridSlots), null);
  book.select('minecraft:stick');
  assert.throws(() => book.placeInto(inventory, []), /at least one grid slot/);
});

test('change events cover station, category, query, page and selection', () => {
  const book = new RecipeBookModel({ index: createTestIndex() });
  const events: RecipeBookChangeEvent[] = [];
  book.events.on('changed', (event) => events.push(event));
  book.setStation('minecraft:crafting_table');
  book.setCategory('misc');
  book.setQuery('stick');
  book.setPage(0);
  book.select('minecraft:stick');
  assert.deepEqual(
    events.map((event) => event.reason),
    ['station', 'category', 'query', 'select'],
  );
  assert.equal(events[1].category, 'misc');
  assert.equal(events[2].query, 'stick');
  assert.equal(events[3].selectedId, 'minecraft:stick');
});

test('constructor validates its inputs and dispose seals the model', () => {
  assert.throws(
    () => new RecipeBookModel({} as unknown as ConstructorParameters<typeof RecipeBookModel>[0]),
    /recipe index/,
  );
  const book = new RecipeBookModel({ index: createTestIndex() });
  book.dispose();
  assert.throws(() => book.setQuery('x'), /disposed/);
});

describe('recipe collections (grouped rotation)', () => {
  // A private station keeps the fixture isolated from the shared test index's own
  // crafting-table recipes.
  const station = 'mymod:boat_station';
  const boat = (wood: string, group = 'boat'): Recipe => ({
    id: `minecraft:${wood}_boat`,
    station,
    kind: 'shaped',
    ingredients: [
      { options: ['#minecraft:planks'], count: 5 },
    ],
    outputs: [{ id: `minecraft:${wood}_boat`, count: 1 }],
    group,
  });

  test('aggregates recipes that share a group and a category', () => {
    const index = createTestIndex([boat('oak'), boat('birch'), boat('spruce', 'other')]);
    const book = new RecipeBookModel({ index, station });
    // One slot for the boat group (2 entries) plus one for the different group.
    assert.equal(book.collections.length, 2);
    assert.deepEqual(
      book.collections.map((collection) => [collection.group, collection.entries.length]),
      [['boat', 2], ['other', 1]],
    );
  });

  test('rotates the displayed recipe with the clock', () => {
    let time = 0;
    const index = createTestIndex([boat('oak'), boat('birch')]);
    const book = new RecipeBookModel({
      index,
      station,
      now: () => time,
      cycleMs: 1500,
    });
    const group = book.collections[0]!;
    assert.equal(book.displayedRecipe(group)?.id, 'minecraft:oak_boat');
    time = 1500;
    assert.equal(book.displayedRecipe(group)?.id, 'minecraft:birch_boat');
    time = 3000;
    assert.equal(book.displayedRecipe(group)?.id, 'minecraft:oak_boat');
  });

  test('cycles only filter-passing entries and hides empty collections', () => {
    let time = 0;
    const index = createTestIndex([boat('oak'), boat('birch')]);
    const book = new RecipeBookModel({
      index,
      station,
      now: () => time,
      filter: (recipe) => recipe.id === 'minecraft:birch_boat',
    });
    const group = book.collections[0]!;
    for (const step of [0, 1500, 3000]) {
      time = step;
      assert.equal(book.displayedRecipe(group)?.id, 'minecraft:birch_boat');
    }
    assert.equal(book.visibleCollections.length, 1);
  });

  test('never merges the same group across categories', () => {
    const index = createTestIndex([
      { ...boat('oak'), category: 'misc' },
      { ...boat('birch', 'boat'), category: 'building' },
    ]);
    const book = new RecipeBookModel({ index, station });
    assert.equal(book.collections.length, 2);
  });
});
