# Recipes and the planner

`@itemframe/recipes` parses recipe data into one normalised shape, matches and
fills crafting grids, builds the item dependency graph and applies runtime
patches. `@itemframe/recipes/planner` (re-exported from the root) solves "what do
I craft, in what order, given what I own?" — pure over plain data, no DOM/clock/RNG.

## The `Recipe` normal form

```ts
interface Recipe {
  id: string;                    // namespace:path, derived from the file path
  station: ResourceLocation;     // minecraft:crafting_table, minecraft:furnace, ...
  kind: RecipeKind;              // shaped | shapeless | smelting | ... (discriminant)
  ingredients: Ingredient[];     // consumed inputs
  outputs: RecipeOutput[];       // produced items, always a list
  layout?: (string | null)[][];  // shaped only: rows of symbols, null = empty cell
  key?: Record<string, Ingredient>; // shaped only: symbol -> ingredient
  catalysts?: Ingredient[];      // enables the recipe but is not consumed
  byproducts?: RecipeOutput[];   // extra guaranteed/probabilistic outputs
  group?: string; category?: string; duration?: number; experience?: number;
  mirrorable?: boolean;          // shaped only; defaults to true
}

interface Ingredient { options: string[]; count: number }  // ids and/or "#ns:tag"
interface RecipeOutput { id: string; count: number; chance?: number }
```

Four decisions in that shape matter:

| Decision | Why |
|---|---|
| `outputs` is an array | one item has many recipes (every plank has four variants) and multi-output machines exist |
| `ingredients[].options` is a set | tags, `{"item": [...]}` lists and alternatives all mean "any of these" |
| `catalysts` are separate | a crafting table, furnace or smithing template is not consumed like a plank |

For shaped recipes the parser flattens repeated symbols into `ingredients[].count`
while `layout`/`key` keep the grid for matching; `Recipe.kind` is the discriminant.

## Parsing

```ts
import { parseRecipe } from '@itemframe/recipes';

const recipe = parseRecipe(rawJson, { id: 'minecraft:oak_planks', strict: false });
// null instead of throwing when the JSON cannot be a recipe
```

It is deliberately forgiving about *shapes* (legacy spellings) and strict about
*meaning* (a shaped layout using a symbol missing from `key` is rejected).

| Vanilla `type` | `kind` | Station | Notes |
|---|---|---|---|
| `minecraft:crafting_shaped` | `shaped` | `crafting_table` | `pattern` (string rows or char arrays), `key`, optional `mirrorable` |
| `minecraft:crafting_shapeless` | `shapeless` | `crafting_table` | `ingredients` may be one ingredient or an array |
| `minecraft:smelting` | `smelting` | `furnace` | `cookingtime`/`cooking_time`/`time`/`duration`, `experience`/`xp` |
| `minecraft:blasting` / `smoking` / `campfire_cooking` | `blasting` / `smoking` / `campfire_cooking` | `blast_furnace` / `smoker` / `campfire` | same cooking fields |
| `minecraft:stonecutting` | `stonecutting` | `stonecutter` | single `ingredient`, optional `time`/`duration` |
| `minecraft:brewing` | `brewing` | `brewing_stand` | generic `ingredients`/`results` fields; no potion logic |
| `minecraft:smithing_transform` | `smithing_transform` | `smithing_table` | `base`+`addition` consumed, `template` catalyst, `base` also a catalyst |
| `minecraft:smithing_trim` | `smithing_trim` | `smithing_table` | no `outputs` (cosmetic); `template` catalyst, `pattern` becomes `group` |
| `*:crafting_special_*`, `crafting_decorated_pot` | `special` | `crafting_table` | declarative descriptor, no ingredients/outputs |
| anything else well-formed | `custom` | the recipe `type` id | generic ingredients/outputs kept; `strict` drops it instead |

Accepted spellings include `"ns:item"`, `"#ns:tag"`, `{"item": ...}`,
`{"id": ...}`, `{"tag": ...}`, arrays of those, and result strings with
`count`/`chance`; `normalizeIngredient`/`normalizeOutput` are exported.

## Building the index

```ts
import { buildRecipeIndex } from '@itemframe/recipes';

const index = buildRecipeIndex({
  recipes: {
    'data/minecraft/recipe/oak_planks.json': {
      type: 'minecraft:crafting_shapeless', ingredients: ['#minecraft:oak_logs'],
      result: { id: 'minecraft:oak_planks', count: 4 },
    },
  },
  tags: { 'minecraft:oak_logs': ['minecraft:oak_log', 'minecraft:oak_wood'] },
});
```

`deriveRecipeId(path)` accepts `recipe/oak_planks.json`,
`data/minecraft/recipe/oak_planks.json` and `oak_planks.json` (all
`minecraft:oak_planks`); a leading segment becomes the namespace.
`buildRecipeIndex` sorts paths before parsing, so the result does not depend on
filesystem order. Options: `strict`, `keepOutputless` (default drops outputless
recipes except `special`/`smithing_trim`) and `onError({ id, message })`.

`expandTags(rawTags, onError)` expands nested tags transitively, deduplicates and
sorts members, cuts tag cycles with a diagnostic, and stops at `MAX_TAG_DEPTH = 64`.The resulting `RecipeIndex` is treated as immutable:

| Field | Meaning |
|---|---|
| `schema`, `recipes` | index format version; normalized recipes in stable file order |
| `byOutput` / `byStation` | output id (including byproducts) → producing recipes; station → recipes |
| `tags` | bare tag id → fully expanded, sorted member ids |
| `items` | every item id mentioned anywhere, sorted |

`createRecipeIndex(recipes, tags, schema?)` rebuilds the derived maps from
already normalised recipes; patches use it to avoid re-parsing.

## Matching

```ts
import { findRecipes, matchRecipe } from '@itemframe/recipes';

const grid = { width: 3, height: 3, slots: [[null, null, null], [null, null, null], [null, null, null]] };
findRecipes(index, grid, { station: 'minecraft:crafting_table', limit: 10 });
// [{ recipe, mirrored: false }, ...]
matchRecipe(recipe, grid, index.tags);  // false for non-grid kinds
```

- Only `shaped` and `shapeless` participate; `matchRecipe` returns `false` for a
  furnace recipe, and `findRecipes` defaults to those two kinds in index order.
- **Shaped**: layout and grid are cropped to their non-empty bounding box, so a
  2×2 recipe matches in any corner of a 3×3 grid. Sizes must then match exactly,
  empty pattern cells must be empty, and every symbol resolves through `key` to
  an ingredient matching the cell. When the normal layout does not fit, the
  mirrored layout is tried unless `recipe.mirrorable === false`.
- **Shapeless**: ingredients expand to `count` units and match as a bipartite
  assignment (backtracking, most-constrained unit first), so duplicates, tags and
  cell order all work. Tags expand through `index.tags`;
  `ingredientMatches(spec, itemId, tags)` is exported and an empty cell never
  matches.

## Placement

`placeRecipe` is the one-click "fill this grid" primitive, callback based rather
than owning a grid type:

```ts
import { placeRecipe } from '@itemframe/recipes';

const result = placeRecipe({
  recipe, grid: { width: 3, height: 3 },
  getStack: (x, y) => null, setStack: (x, y, stack) => {},
  tags: index.tags, stackLimit: 64, countItem: (id) => 0,
  consume: (id, count) => count, allowMirror: true, allowReplace: false,
});

result.placed;      // true when nothing is missing
result.missing;     // [{ option: 'minecraft:oak_planks', count: 3 }, ...] sorted
result.mirrored;    // true when the mirrored layout was used
result.placedItems; // units actually written
```

- Compatible existing stacks are topped up before empty cells are used, and the
  chosen offset reuses the most units; incompatible cells are skipped (or
  overwritten with `allowReplace: true`). Failures are exact counts, not a
  boolean: a missing multi-option ingredient is reported as `'a | b'`.
- `canPlaceRecipe` runs the same analysis without `consume`; `maxCrafts` gives a
  per-ingredient upper bound on crafts for the current stock (a display helper
  that ignores items shared by ingredients and returns `Infinity` for input-free
  recipes — the planner is what actually solves a craft).

## Dependency graph

```ts
import { buildRecipeGraph } from '@itemframe/recipes/graph';

const graph = buildRecipeGraph(index);
graph.findCycles();                          // [[a, b], ...] deterministic
graph.reachableFrom(['minecraft:oak_log']);  // Set of obtainable items
graph.classify('minecraft:wooden_pickaxe');  // 'craftable'
graph.topologicalOrder();                    // dependencies first
```

Nodes are item ids; an edge `A → B` means "a recipe for A may consume B". Tags
expand to every member, multi-option ingredients to every alternative, and
self-loops are kept because an item whose recipe consumes itself is a real cycle.

| Method | Contract |
|---|---|
| `nodes`, `edges` | sorted item ids and adjacency map |
| `dependenciesOf(item)` / `dependentsOf(item)` | direct neighbours, empty when unknown |
| `stronglyConnectedComponents()` / `componentOf(item)` | iterative Tarjan; sorted members/components, stable indices, `-1` when unknown |
| `findCycles()` / `isCyclic(item)` | nontrivial SCCs and self-dependencies |
| `topologicalOrder(items?)` | Kahn's algorithm; throws `ItemFrameError` code `recipe/cycle` for nodes that never become ready |
| `reachableFrom(seeds)` | BFS unlocking: a recipe unlocks once every input group has an obtainable option; seeds are assumed obtainable |
| `classify(item)` | `craftable`, `no-recipe`, `cycle` or `unobtainable` |

## Patches

Packs override *files*; patches override *semantics* on an already built index:

```ts
import { applyRecipePatch } from '@itemframe/recipes';

const { index: patched, applied, errors, warnings } = applyRecipePatch(index, {
  id: 'fix-mod-recipe', name: 'Fix broken mod recipe', enabled: true, priority: 10,
  data: { 'mymod:broken_thing': null, 'mymod:fixed_thing': { /* full Recipe */ } },
});
```

- Patches apply in `(priority asc, id asc, input order)`; later patches win where
  two touch the same recipe. Values are full `Recipe` objects whose `id` must
  match the key, or `null` to delete. Deleting an unknown recipe warns.
- Each patch is validated against the previous state; a rejected patch is skipped
  and the rest still apply. Errors carry `{ patch, recipe, message }`.
- With `validateCycles` (default `true`), a patch introducing an item dependency
  cycle that cannot be resolved through alternative recipes is rejected;
  `applyRecipePatches(index, patches, { validateCycles: false })` opts out.
- Deleting every recipe in one patch is rejected; duplicate patch ids warn; the
  input index is never mutated and a new index is returned.

## The planner

```ts
import { planCrafting, formatPlan, planTotals } from '@itemframe/recipes/planner';

const plan = planCrafting(index, {
  targets: [{ id: 'minecraft:wooden_pickaxe', count: 2 }],
  stock: new Map([['minecraft:oak_log', 3]]),   // number or 'infinite'
});
```

| Option | Default | Meaning |
|---|---|---|
| `targets` | required | items to produce; duplicates merged, order normalised |
| `stock` | empty | `Map` or record of `number \| 'infinite'` |
| `chooseRecipe` | heuristic | return `null` to opt out (gather-only), `undefined` to fall back |
| `reuseLeftovers` | `true` | reuse over-production from rounded-up crafts |
| `maxDepth` / `maxNodes` | `128` / `10000` | expansion depth and recipe expansion caps |
| `allowCycles` | `false` | allow recipes that depend on their own SCC |

The solver walks item requests: consume stock, reuse leftovers, then expand the
chosen recipe, rounding up crafts and pooling the surplus:

| Field | Meaning |
|---|---|
| `steps` | craft operations in dependency order; inputs before consumers |
| `base` | gross base material demand, before stock |
| `stockUsed` | stock consumed by the plan |
| `leftovers` | over-production still unused at the end |
| `missing` | `base - stockUsed`, clamped at 0 |
| `unresolved` | `{ id, reason, detail }` for unsolved items |
| `warnings` | non-fatal notes (probabilistic outputs, degraded solves, cycles) |

- **Stock semantics.** `number` or `'infinite'`; the `-1` magic value is gone.
  Owning an item always beats crafting it.
- **Determinism.** Targets and stock keys are normalised and sorted, recipes
  sorted by id, and the default choice is fewest unresolved inputs, then fewest
  base materials, then lowest recipe id. All output maps are key-sorted: the same
  index and options produce the same plan every run.
- **Cycles.** Recipes consuming an item from its own SCC are avoided. If every
  recipe for a target loops back, the target becomes `unresolved` with reason
  `cycle`; for an intermediate item that situation quietly becomes a base
  material plus a warning.
- **Budgets.** `maxNodes`/`maxDepth` exhaustion adds an `unresolved` entry and a
  warning; it never hangs or throws.
- **Outputs.** Only guaranteed outputs count (no `chance`, or `chance >= 1`);
  probabilistic byproducts produce a warning. Unresolved reasons are `no-recipe`,
  `cycle`, `depth`, `budget`, `blocked`.
- **Step order.** Kahn's algorithm over the chosen instances; ties keep creation
  order. A step-level cycle (reachable through leftovers only in theory) appends
  the remainder with a warning.

This replaced the previous calculator's 3-second retry loop, which tried recipes
until the clock ran out: the same question could produce different answers and
hard recipes failed. SCC-aware expansion has no timeout and is reproducible.

`formatPlan(plan)` renders deterministic plain text; `planTotals(plan)` returns the summary numbers a UI header wants.

## Worked example

```ts
import { buildRecipeIndex, findRecipes, planCrafting, formatPlan } from '@itemframe/recipes';

const index = buildRecipeIndex({
  recipes: {
    'recipe/oak_planks.json': { type: 'minecraft:crafting_shapeless', ingredients: ['#minecraft:oak_logs'], result: { id: 'minecraft:oak_planks', count: 4 } },
    'recipe/stick.json': { type: 'minecraft:crafting_shaped', pattern: ['#', '#'], key: { '#': { item: 'minecraft:oak_planks' } }, result: { id: 'minecraft:stick', count: 4 } },
    'recipe/wooden_pickaxe.json': { type: 'minecraft:crafting_shaped', pattern: ['###', ' | ', ' | '],
      key: { '#': { item: 'minecraft:oak_planks' }, '|': { item: 'minecraft:stick' } },
      result: { id: 'minecraft:wooden_pickaxe', count: 1 } },
  },
  tags: { 'minecraft:oak_logs': ['minecraft:oak_log'] },
});

// A 3×3 grid with 3 planks and 2 sticks matches the pickaxe recipe.
const grid = { width: 3, height: 3, slots: [
  ['minecraft:oak_planks', 'minecraft:oak_planks', 'minecraft:oak_planks'],
  [null, 'minecraft:stick', null], [null, 'minecraft:stick', null],
] };
findRecipes(index, grid).map((match) => match.recipe.id); // ['minecraft:wooden_pickaxe']

const plan = planCrafting(index, {
  targets: [{ id: 'minecraft:wooden_pickaxe', count: 2 }],
  stock: { 'minecraft:oak_log': 3 },
});
console.log(formatPlan(plan));
```

The plan has three steps (2× planks, 1× sticks, 2× pickaxe); `base` and
`stockUsed` are `{ minecraft:oak_log: 2 }`, `missing`/`leftovers` are empty, and
the 2 surplus planks appear as `extra` on the plank step because the stick step
reused them. With an empty `stock`, `missing` becomes `{ oak_log: 2 }`.