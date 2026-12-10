# @itemframe/recipes

[简体中文](README.zh-Hans.md)

Recipe data and crafting maths for ItemFrame: parse a data pack into a
normalised index, match recipes against crafting grids, fill a grid, inspect the
item dependency graph and solve deterministic crafting plans.

- ESM, zero runtime dependencies (only `@itemframe/core`).
- Pure functions over plain data: no DOM, no clock, no RNG.
- Sources are published next to `dist` and used through the `source` condition.

## Parse a pack into an index

```ts
import { buildRecipeIndex } from '@itemframe/recipes';

const index = buildRecipeIndex({
  recipes: {
    'recipe/oak_planks.json': {
      type: 'minecraft:crafting_shapeless',
      ingredients: ['#minecraft:oak_logs'],
      result: { id: 'minecraft:oak_planks', count: 4 },
    },
  },
  tags: { 'minecraft:oak_logs': ['minecraft:oak_log', 'minecraft:oak_wood'] },
});

index.byOutput.get('minecraft:oak_planks'); // recipes producing the item
```

Recipe ids come from the file path, so `recipe/oak_planks.json` becomes
`minecraft:oak_planks`. Shaped, shapeless, cooking, stonecutting, smithing and
`crafting_special_*` recipes are understood; unknown types become `custom`.

## Match and place

```ts
import { findRecipes, placeRecipe } from '@itemframe/recipes';

const grid = { width: 3, height: 3, slots: [/* (string | null)[][] */] };
const matches = findRecipes(index, grid); // [{ recipe, mirrored }]

const result = placeRecipe({
  recipe: matches[0].recipe,
  grid: { width: 3, height: 3 },
  getStack: (x, y) => null, // stack | null
  setStack: (x, y, stack) => {}, // write back
  tags: index.tags,
  consume: (id, count) => count, // how many were actually taken
});
result.missing; // [{ option: 'minecraft:oak_planks', count: 3 }]
```

`matchRecipe` matches a single recipe, `canPlaceRecipe` checks without mutating
and `maxCrafts` bounds how often a recipe fits the current stock.

## Dependency graph

```ts
import { buildRecipeGraph } from '@itemframe/recipes/graph';

const graph = buildRecipeGraph(index);
graph.findCycles();                         // Tarjan SCCs, deterministic
graph.reachableFrom(['minecraft:oak_log']); // craftable from seed items
graph.classify('minecraft:wooden_pickaxe'); // craftable | no-recipe | cycle | unobtainable
graph.topologicalOrder();                   // dependencies first
```

## Planner

```ts
import { planCrafting, formatPlan } from '@itemframe/recipes/planner';

const plan = planCrafting(index, {
  targets: [{ id: 'minecraft:wooden_pickaxe', count: 1 }],
  stock: new Map([['minecraft:oak_log', 2]]),
  chooseRecipe: (item, recipes) => undefined, // optional override
});

plan.steps;     // topological order: planks → sticks → pickaxe
plan.base;      // gross base materials (before stock)
plan.missing;   // base minus stock
plan.leftovers; // over-production, reused by later steps by default
formatPlan(plan); // deterministic, human readable text
```

## Patches

`applyRecipePatches(index, [{ id, name, enabled, priority, data }])` applies
ordered upserts/deletes (`null` deletes) to an index and returns
`{ index, applied, errors, warnings }`; patches that introduce an unresolvable
cycle are rejected.

## License

MIT.
