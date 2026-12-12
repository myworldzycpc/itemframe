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
| `screens.ts` | `createScreenModel` (state) and `createScreenPreset` (state + view + menu) | preset only |
| `creative-inventory.ts` | `createCreativeInventoryPreset`: the 195×216 creative menu | yes |
| `recipe-book-preset.ts` | `createRecipeBookPreset`: the 147×166 recipe book | yes |
| `presets.css` | static stylesheet for both panels (published as `@itemframe/presets/style.css`) | no |

## Usage

The panels' visual rules are static CSS: with a bundler, import
`@itemframe/presets/style.css` alongside the render and UI sheets (see
[Styling](#styling)).

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
```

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

`createScreenPreset` adds the interaction layer: a `ScreenView`, a `Menu` (or the
one passed via `options.menu`) and a `SlotBinding`. `preset.menu` is where
picker/destroy slots and quick-move live; `options.onToggleRecipeBook` adds the
vanilla 20×18 recipe-book toggle at the container's top-left, reflected by
`preset.setRecipeBookOpen(open)`.

A screen with an engine may **borrow** an inventory instead of building one: the
model checks the state has every slot the definition declares and installs its
result provider with `setResultProvider`. Build the shared state with
`createSharedInventory(definitions)` — the union of several screens' slots. The
shared state is built without quick-move rules: each preset's default `Menu`
installs its own screen's `definition.quickMove` rules for the duration of a
Shift-click, so routing follows the active screen with no rule re-installation. A
host that calls `inventory.quickMove` directly (without a preset menu) still calls
`inventory.setQuickMoveRules(preset.quickMoveRules)` for the active screen. Switch
`inventory.setResultProvider(preset.resultProvider)` when the active container
changes. The shared state has **one cursor**, so every screen shows the same
carried stack. `getScale` and `onInteraction` are forwarded to the `SlotBinding`
(use `getScale: () => layer.scale` when a `GuiLayer` scales the screen), and
`options.ponder` forwards a shared `PonderPrompt`.

## Creative inventory and recipe book presets

`createCreativeInventoryPreset({ tabs, environment, inventory?, unlockable?,
onPick, ... })` and `createRecipeBookPreset({ index, environment, canCraft,
onFill, showCounts?, placement?, ... })` are self-contained, interactive DOM
panels built on the models above. Clicks are routed through a `Menu` with a
shared `Cursor`, slots are `SlotWidget`s and tooltips come from the
document-wide `TooltipManager`. The creative menu reconstructs the original
site's 195×216 layout (paged tab strip, row-scrolled item grid, fixed-size
scrollbar thumb, persistent tabs, bindable survival/hotbar rows, the creative
picker click matrix, a per-tab quick-move provider, the destroy slot, and an
optional unlock mode with its "show only unlocked" filter); the recipe book
reconstructs the 147×166 book (five category tabs, 5×4 grid, craftable toggle
with highlighted sprites and an uncraftable ghost, alternatives popup with 3×3
ingredient previews and the two-line multi-recipe tooltip, click to place, and an
optional self-applying placement policy that defaults to `'preset'` when
`inventory` + `gridSlots` are supplied). The book has no long-press gesture: a
click selects and places, and every string (including the tab names, via
`itemframe.recipe_book.category.*`, and the vanilla
`gui.recipebook.moreRecipes` hint) goes through `uiText`; count badges are opt-in
with `showCounts` (the original page shows no quantities).

The creative preset takes `CreativeTab[]` and reads no data file itself. The
runtime's canonical source is the pack's `index/creative-tabs.json`
(`{ id, title?, icon?, items }`, written by the CLI from a curated
`data/creative-tabs.json` or from its heuristic classifier); map each entry to
`{ id, title: { translate: title }, icon, items }`. `title` is a translation key
defaulting to `itemGroup.<id>`, `icon` defaults to the first item, `op` is the
reserved/admin catalogue, and array order is display order. Full docs:
`docs/en/presets-ui.md`.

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

## Styling

The creative inventory and recipe book ship their visual rules in one static
stylesheet, `@itemframe/presets/style.css` (built from `src/presets.css`). They do
not inline `left`/`width`/`background-image`, and they do not inject CSS at
runtime. Load the file once, next to the render and UI sheets:

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
```

A native-ESM host links `dist/presets.css` with `<link rel="stylesheet">` (a
module script cannot import CSS); a host that fetches the text can call
`injectStylesheet(document, cssText)` from `@itemframe/ui` and detach it with
`removeStylesheet(document)`. The rules live in `@layer itemframe`, JS supplies
custom properties for dynamic values (coordinates, resolved sprite URLs, scroller
travel, tab page) and classes/data attributes for state.

Class naming is one BEM block per panel: `.if-preset-creative__panel`,
`.if-preset-creative__tab`, `.if-preset-recipe-book__filter`,
`.if-preset-recipe-book__grid`, … (both roots also carry `.if-preset`).

```css
/* Swap the craftable-filter art. The preset writes its default URLs on the book
   root as custom properties, so declaring them on the button wins the cascade. */
.if-preset-recipe-book__filter {
  --if-filter-texture: url("/packs/my-flame.png");
  --if-filter-texture-highlighted: url("/packs/my-flame-hovered.png");
}

/* Reskin the creative panel sheet. */
.if-preset-creative__panel {
  background-image: url("/packs/my-panel.png");
  background-size: 512px 512px;
}
```

Hot reload means swapping the linked stylesheet — or calling `removeStylesheet`
and `injectStylesheet` again if you attached the text yourself. There is no
built-in ensure/re-inject helper any more, and no `setClassPrefix` step between:
the prefix is the fixed `if-`. Full variable table, class list and override
caveats: `docs/en/presets-ui.md#styling-the-presets`.

## Limitations

- Recipe `duration` is trusted; defaults are 200 / 100 / 100 / 600 ticks.
- Shapeless `count > 1` ingredients are not modelled by the per-cell consume rule.
- Armor/offhand slots accept any item; equipment predicates need item data.
- An engine-backed screen may borrow an inventory, but it must contain every slot
  the definition declares, or construction throws `ItemFrameError`
  (`core/invalid-argument`). Use `createSharedInventory` to build the union.
- The creative inventory preset's "saved hotbar" tab has no saved-hotbar data
  source (it shows only the always-visible hotbar row), the admin tab is an empty
  picker grid, and the preset applies picks to `menu.cursor` without painting a
  held-item layer (mount its `CursorLayer` or use `onPick`). See
  `docs/en/presets-ui.md`.
