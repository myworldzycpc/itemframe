import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  canPlaceRecipe,
  maxCrafts,
  parseRecipe,
  placeRecipe,
  type Recipe,
} from '../src/index.ts';
import { makeGrid, stockStore, woodIndex } from './fixtures.ts';

const planks = 'minecraft:oak_planks';

function shapedRecipe(pattern: string[], key: Record<string, unknown>, result = { id: 'minecraft:placed' }): Recipe {
  const recipe = parseRecipe(
    { type: 'minecraft:crafting_shaped', pattern, key, result },
    { id: result.id },
  );
  assert.ok(recipe);
  return recipe;
}

function shapelessRecipe(ingredients: unknown[], result = { id: 'minecraft:placed' }): Recipe {
  const recipe = parseRecipe(
    { type: 'minecraft:crafting_shapeless', ingredients, result },
    { id: result.id },
  );
  assert.ok(recipe);
  return recipe;
}

describe('placeRecipe: shaped', () => {
  const index = woodIndex();
  const stickRecipe = index.byOutput.get('minecraft:stick')?.[0] as Recipe;

  it('fills an empty grid and consumes the items', () => {
    const grid = makeGrid(3, 3);
    const store = stockStore({ [planks]: 2 });
    const result = placeRecipe({
      recipe: stickRecipe,
      grid: { width: 3, height: 3 },
      getStack: grid.getStack,
      setStack: grid.setStack,
      tags: index.tags,
      consume: store.consume,
    });
    assert.equal(result.placed, true);
    assert.equal(result.missing.length, 0);
    assert.equal(result.placedItems, 2);
    assert.equal(result.mirrored, false);
    assert.deepEqual(grid.getStack(0, 0), { id: planks, count: 1 });
    assert.deepEqual(grid.getStack(0, 1), { id: planks, count: 1 });
    assert.equal(grid.getStack(1, 0), null);
    assert.equal(store.stock.get(planks), 0);
  });

  it('reports precise missing counts when storage is short', () => {
    const grid = makeGrid(3, 3);
    const store = stockStore({ [planks]: 1 });
    const result = placeRecipe({
      recipe: stickRecipe,
      grid: { width: 3, height: 3 },
      getStack: grid.getStack,
      setStack: grid.setStack,
      tags: index.tags,
      consume: store.consume,
    });
    assert.equal(result.placed, false);
    assert.deepEqual(result.missing, [{ option: planks, count: 1 }]);
    assert.equal(grid.getStack(0, 0)?.count, 1);
    assert.equal(grid.getStack(0, 1), null);
  });

  it('picks the first offset that fits around incompatible stacks', () => {
    const grid = makeGrid(2, 2);
    grid.put(0, 0, 'minecraft:stone');
    const store = stockStore({ [planks]: 1 });
    const result = placeRecipe({
      recipe: shapedRecipe(['#'], { '#': planks }),
      grid: { width: 2, height: 2 },
      getStack: grid.getStack,
      setStack: grid.setStack,
      consume: store.consume,
    });
    assert.equal(result.placed, true);
    assert.equal(grid.getStack(0, 0)?.id, 'minecraft:stone');
    assert.deepEqual(grid.getStack(1, 0), { id: planks, count: 1 });
  });

  it('reuses an existing matching partial stack instead of a new cell', () => {
    const grid = makeGrid(2, 2);
    grid.put(1, 1, planks, 1);
    const result = placeRecipe({
      recipe: shapedRecipe(['#'], { '#': planks }),
      grid: { width: 2, height: 2 },
      getStack: grid.getStack,
      setStack: grid.setStack,
    });
    assert.equal(result.placed, true);
    assert.equal(result.placedItems, 0);
    assert.deepEqual(grid.getStack(1, 1), { id: planks, count: 1 });
    assert.equal(grid.getStack(0, 0), null);
  });

  it('honours stack limits and reports the overflow as missing', () => {
    const recipe = shapedRecipe(['#'], { '#': { item: planks, count: 3 } });
    const grid = makeGrid(3, 3);
    const result = placeRecipe({
      recipe,
      grid: { width: 3, height: 3 },
      getStack: grid.getStack,
      setStack: grid.setStack,
      stackLimit: 2,
    });
    assert.equal(result.placed, false);
    assert.deepEqual(result.missing, [{ option: planks, count: 1 }]);
    assert.deepEqual(grid.getStack(0, 0), { id: planks, count: 2 });
  });

  it('falls back to the mirrored layout when the normal one is blocked', () => {
    const recipe = shapedRecipe(['##', '# '], { '#': planks });
    const grid = makeGrid(2, 2);
    grid.put(0, 1, 'minecraft:stone');
    const result = placeRecipe({
      recipe,
      grid: { width: 2, height: 2 },
      getStack: grid.getStack,
      setStack: grid.setStack,
    });
    assert.equal(result.mirrored, true);
    assert.equal(result.placed, true);
    assert.deepEqual(grid.getStack(1, 1), { id: planks, count: 1 });
  });

  it('resolves tag ingredients through the given tag map', () => {
    const recipe = shapedRecipe(['#'], { '#': '#minecraft:planks' });
    const grid = makeGrid(3, 3);
    const store = stockStore({ [planks]: 1 });
    const result = placeRecipe({
      recipe,
      grid: { width: 3, height: 3 },
      getStack: grid.getStack,
      setStack: grid.setStack,
      tags: new Map([['minecraft:planks', [planks]]]),
      consume: store.consume,
    });
    assert.equal(result.placed, true);
    assert.equal(grid.getStack(0, 0)?.id, planks);
  });
});

describe('placeRecipe: shapeless', () => {
  it('reuses partial stacks before opening new cells', () => {
    const recipe = shapelessRecipe([{ item: planks, count: 3 }]);
    const grid = makeGrid(3, 3);
    grid.put(0, 0, planks, 2);
    const store = stockStore({ [planks]: 5 });
    const result = placeRecipe({
      recipe,
      grid: { width: 3, height: 3 },
      getStack: grid.getStack,
      setStack: grid.setStack,
      consume: store.consume,
    });
    assert.equal(result.placed, true);
    assert.equal(result.placedItems, 1);
    assert.deepEqual(grid.getStack(0, 0), { id: planks, count: 3 });
    assert.equal(grid.getStack(1, 0), null);
    assert.equal(store.stock.get(planks), 4);
  });

  it('spreads inputs over empty cells up to the stack limit', () => {
    const recipe = shapelessRecipe([
      { item: 'minecraft:stick', count: 2 },
      { item: planks, count: 1 },
    ]);
    const grid = makeGrid(3, 3);
    const result = placeRecipe({
      recipe,
      grid: { width: 3, height: 3 },
      getStack: grid.getStack,
      setStack: grid.setStack,
    });
    assert.equal(result.placed, true);
    assert.deepEqual(grid.getStack(0, 0), { id: 'minecraft:stick', count: 2 });
    assert.deepEqual(grid.getStack(1, 0), { id: planks, count: 1 });
  });
});

describe('canPlaceRecipe / maxCrafts', () => {
  const index = woodIndex();
  const stickRecipe = index.byOutput.get('minecraft:stick')?.[0] as Recipe;

  it('checks availability without mutating storage', () => {
    const grid = makeGrid(3, 3);
    const store = stockStore({ [planks]: 2 });
    assert.equal(
      canPlaceRecipe({
        recipe: stickRecipe,
        grid: { width: 3, height: 3 },
        getStack: grid.getStack,
        setStack: grid.setStack,
        tags: index.tags,
        countItem: store.countItem,
      }),
      true,
    );
    assert.equal(store.stock.get(planks), 2);
    assert.equal(grid.getStack(0, 0), null);
    assert.equal(
      canPlaceRecipe({
        recipe: stickRecipe,
        grid: { width: 3, height: 3 },
        getStack: grid.getStack,
        setStack: grid.setStack,
        tags: index.tags,
        countItem: () => 1,
      }),
      false,
    );
    assert.equal(
      canPlaceRecipe({
        recipe: stickRecipe,
        grid: { width: 3, height: 3 },
        getStack: grid.getStack,
        setStack: grid.setStack,
        countItem: () => 2,
      }),
      false,
    );
  });

  it('bounds crafts by the scarcest ingredient', () => {
    const pickaxe = index.byOutput.get('minecraft:wooden_pickaxe')?.[0] as Recipe;
    const counts = new Map<string, number>([
      [planks, 9],
      ['minecraft:stick', 2],
    ]);
    assert.equal(
      maxCrafts({
        recipe: pickaxe,
        grid: { width: 3, height: 3 },
        countItem: (id) => counts.get(id) ?? 0,
        tags: index.tags,
      }),
      1,
    );
    assert.equal(
      maxCrafts({
        recipe: stickRecipe,
        grid: { width: 3, height: 3 },
        countItem: (id) => (id === planks ? 9 : 0),
        tags: index.tags,
      }),
      4,
    );
    // Without tags the '#minecraft:planks' ingredient cannot be resolved.
    assert.equal(
      maxCrafts({
        recipe: stickRecipe,
        grid: { width: 3, height: 3 },
        countItem: (id) => (id === planks ? 9 : 0),
      }),
      0,
    );
    // A 1×1 grid cannot hold a 3×3 recipe.
    assert.equal(
      maxCrafts({
        recipe: pickaxe,
        grid: { width: 1, height: 1 },
        countItem: () => 64,
        tags: index.tags,
      }),
      0,
    );
  });
});

describe('placeRecipe: unsupported kinds', () => {
  it('reports the ingredients of a non-grid recipe as missing', () => {
    const recipe = parseRecipe(
      {
        type: 'minecraft:smelting',
        ingredient: 'minecraft:oak_log',
        result: { id: 'minecraft:charcoal' },
      },
      { id: 'minecraft:charcoal' },
    ) as Recipe;
    const grid = makeGrid(3, 3);
    const result = placeRecipe({
      recipe,
      grid: { width: 3, height: 3 },
      getStack: grid.getStack,
      setStack: grid.setStack,
    });
    assert.equal(result.placed, false);
    assert.deepEqual(result.missing, [{ option: 'minecraft:oak_log', count: 1 }]);
  });
});
