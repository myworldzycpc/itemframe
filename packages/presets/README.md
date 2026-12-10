# @itemframe/presets

[简体中文](README.zh-Hans.md)

Playable vanilla screens for ItemFrame: the 16 GUI definitions in
`src/definitions.ts` plus the behaviour that makes them work — furnace
simulation, creative inventory, recipe book, crafting calculator and DOM-free
screen factories. Runtime dependencies: `@itemframe/core`,
`@itemframe/inventory`, `@itemframe/recipes` and `@itemframe/ui`.

## Modules

| Module | What it does | DOM |
| --- | --- | --- |
| `definitions.ts` | vanilla `ScreenDefinition` data (coordinates, slots, quick-move) | no |
| `furnace.ts` | fuel table, smelting lookup and `FurnaceSimulation` tick loop | no |
| `creative.ts` | `CreativeInventoryModel`: tabs, 9×5 paging, ranked search | no |
| `recipe-book.ts` | `RecipeBookModel`: categories, search, paging, `placeInto` | no |
| `calculator.ts` | `CalculatorModel`: targets + stock → plan, summary, rows | no |
| `screens.ts` | `createScreenModel` (state) and `createScreenPreset` (state + view) | preset only |

## Usage

```ts
import { createFurnacePreset, createScreenModel, furnaceScreen } from '@itemframe/presets';

// Browser: a rendered, clickable furnace driven by a recipe index.
const furnace = createFurnacePreset('furnace', { recipeIndex });
document.body.append(furnace.view.el);
setInterval(() => furnace.tick(1), 50);

// Node / tests: the same screen with no DOM at all.
const model = createScreenModel(furnaceScreen('furnace'), { recipeIndex });
model.inventory.set('furnace.input', ['minecraft:iron_ore', 3]);
model.inventory.set('furnace.fuel', ['minecraft:coal', 1]);
model.tick(200);
model.inventory.get('furnace.output'); // { id: 'minecraft:iron_ingot', count: 1 }
```

## Furnace rules

One tick burns one tick of fuel; cooking advances only while lit. Fuel is
consumed only when the furnace is idle **and** an input item is present, and it
grants its full burn time. A coal (1600 ticks) smelts exactly eight 200-tick
items; burning continues after the last input item is gone. Cooking pauses (not
resets) while the output slot cannot accept the result. Lava buckets leave an
empty bucket in the fuel slot; pass `fuelResidue` to change that.

## Screen factories

`createScreenModel` installs a result provider for definitions that declare
`flags.crafting`: the result slot is computed by `findRecipes` from the grid
contents and taking it consumes one item from every non-empty grid cell (the
vanilla shaped-recipe rule). Furnace definitions get a live `FurnaceSimulation`
whose input/fuel slots are synchronised with the inventory on every `tick()`.
`createPlayerInventoryPreset`, `createCraftingTablePreset` and
`createFurnacePreset` are thin wrappers around `createScreenPreset`.

## Recipe book and calculator

```ts
const book = new RecipeBookModel({ index, station: 'minecraft:crafting_table' });
book.select('minecraft:crafting_table');
const result = book.placeInto(state, ['craft.0', /* … */ 'craft.8']);
if (!result.placed) showMissing(result.missing); // exact "need N more X"

const calc = new CalculatorModel({ index, targets: ['minecraft:stick'] });
calc.setStock('minecraft:oak_planks', 4);
calc.run();
calc.summary; // steps / crafts / base / missing / leftovers
calc.toRows(); // rows for a table: step, base, missing, leftover, unresolved
```

Items are drawn from storage slots only; editing targets or stock invalidates the
plan until `run()` is called again.

## Limitations

- Recipe `duration` is trusted; defaults are 200 / 100 / 100 / 600 ticks.
- Shapeless `count > 1` ingredients are not modelled by the per-cell consume rule.
- Armor/offhand slots accept any item; equipment predicates need item data.
- Engine-backed screens must build their own inventory; passing `inventory` throws.
