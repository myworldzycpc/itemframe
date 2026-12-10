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
| `creative-inventory.ts` | `createCreativeInventoryPreset`: the 195×216 creative menu | yes |
| `recipe-book-preset.ts` | `createRecipeBookPreset`: the 147×166 recipe book | yes |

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
whose input/fuel slots are synchronised with the inventory on every `tick()`,
and whose burn/cook fractions fill the `furnace.lit` / `furnace.cook` progress
widgets. `createPlayerInventoryPreset`, `createCraftingTablePreset` and
`createFurnacePreset` are thin wrappers around `createScreenPreset`.

A screen with an engine may **borrow** an inventory instead of building one: the
model checks the state has every slot the definition declares and installs its
result provider with `setResultProvider`. Build the shared state with
`createSharedInventory(definitions)` — the union of several screens' slots — and
switch `inventory.setQuickMoveRules(preset.quickMoveRules)` /
`inventory.setResultProvider(preset.resultProvider)` when the active container
changes. Both are exposed on every preset, so a closed overlay can restore the
previous screen's shift-click rules and result provider. `getScale` and
`onInteraction` are forwarded to the `SlotBinding` (use
`getScale: () => layer.scale` when a `GuiLayer` scales the screen).

## Creative inventory and recipe book presets

`createCreativeInventoryPreset({ tabs, environment, onPick, ... })` and
`createRecipeBookPreset({ index, environment, canCraft, onFill, onPonder, ... })`
are self-contained DOM panels built on the models above. Neither imports the
inventory package: a pick or a recipe click is reported through a callback and
the host decides what it means. The creative menu reconstructs the original
site's 195×216 layout (paged tab strip, scrollbar, persistent tabs, empty
survival/hotbar rows, no tooltips); the recipe book reconstructs the 147×166
book (five category tabs, 5×4 grid, craftable toggle, alternatives popup, fill
on click, ponder on hold). Full docs: `docs/en/presets-ui.md`.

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
- An engine-backed screen may borrow an inventory, but it must contain every slot
  the definition declares, or construction throws `ItemFrameError`
  (`core/invalid-argument`). Use `createSharedInventory` to build the union.
- The creative inventory preset's survival/hotbar rows are empty placeholders and
  it draws no hover tooltips or held item; the host owns the inventory and the
  cursor (see `docs/en/presets-ui.md`).
