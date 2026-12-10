# Presets

`@itemframe/presets` contains the vanilla screens, the furnace simulation, the
creative inventory, the recipe book and the crafting calculator. Geometry lives
in `src/definitions.ts` as plain `ScreenDefinition` data; behaviour lives in
`screens.ts` and the four models.

Two rules shaped the package:

- **Data first.** Every screen is a `ScreenDefinition` object, so a host can
  re-skin or extend a screen without subclassing anything.
- **Models are DOM-free.** Only `createScreenPreset` and the three concrete
  preset factories touch the DOM; screens can be clicked and ticked in Node.

## Built-in screens

`builtinScreens()` returns all sixteen definitions; slot counts below include the
36 player-inventory slots where the screen has one.

| `id` | `texture` | Slots | Notable behaviour |
|---|---|---|---|
| `minecraft:inventory` | `minecraft:gui/container/inventory` | 46 | armour column, 2×2 grid + result, offhand; crafting provider |
| `minecraft:crafting_table` | `minecraft:gui/container/crafting_table` | 46 | 3×3 grid + result; crafting provider |
| `minecraft:furnace` | `minecraft:gui/container/furnace` | 39 | input/fuel/output; furnace simulation (`smelting`) |
| `minecraft:blast_furnace` | `minecraft:gui/container/blast_furnace` | 39 | furnace simulation (`blasting`) |
| `minecraft:smoker` | `minecraft:gui/container/smoker` | 39 | furnace simulation (`smoking`) |
| `minecraft:stonecutter` | `minecraft:gui/container/stonecutter` | 38 | one input, one result; no provider |
| `minecraft:smithing` | `minecraft:gui/container/smithing` | 40 | template/base/addition/result; no provider |
| `minecraft:anvil` | `minecraft:gui/container/anvil` | 39 | two inputs, one result; XP cost not modelled |
| `minecraft:grindstone` | `minecraft:gui/container/grindstone` | 39 | two inputs, one result; no provider |
| `minecraft:loom` | `minecraft:gui/container/loom` | 40 | banner/dye/pattern/result; no provider |
| `minecraft:cartography_table` | `minecraft:gui/container/cartography_table` | 39 | map/paper/result; no provider |
| `minecraft:brewing_stand` | `minecraft:gui/container/brewing_stand` | 41 | fuel/ingredient + 3 bottles; no brewing simulation |
| `minecraft:dispenser` | `minecraft:gui/container/dispenser` | 45 | 3×3 station grid |
| `minecraft:shulker_box` | `minecraft:gui/container/shulker_box` | 45 | 3×3 station grid |
| `minecraft:hopper` | `minecraft:gui/container/hopper` | 41 | 5 slots; `size` is `[176, 133]` |
| `minecraft:chest` | `minecraft:gui/container/generic_54` | 90 | `rows` argument (default 6), `size` `[176, 114 + rows*18]` |

The geometry is authored for the vanilla 176×166 GUI grid (`GUI_W`, `GUI_H`), at
the vanilla 18 px slot pitch, and is what makes a preset slot line up with a real
GUI texture pixel-for-pixel. **Result slots on screens without an engine are
display-only**: `createScreenModel` installs a result provider only for crafting
grids and furnace-family screens, so e.g. an anvil result slot stays empty unless
you supply behaviour.

Definitions also export `playerSlots()`, `buildGrid()`, `defaultQuickMove()`,
`MAIN_SLOT_IDS`, `HOTBAR_SLOT_IDS`, `ARMOR_SLOT_IDS`, the sixteen screen
factories: `playerInventoryScreen()`, `craftingTableScreen()`,
`furnaceScreen(kind)`, `stonecutterScreen()`, `smithingScreen()`, `anvilScreen()`,
`grindstoneScreen()`, `loomScreen()`, `cartographyScreen()`, `brewingScreen()`,
`dispenserScreen(texture)`, `shulkerScreen()`, `hopperScreen()` and
`chestScreen(rows)`, plus `builtinScreens()`.

## Composing a preset

`createScreenModel(definition, options)` is the DOM-free half: it builds the
`InventoryState` (and `FurnaceSimulation` where applicable) from a definition.
`createScreenPreset(definition, options)` adds `ScreenView` and `SlotBinding`:

```ts
import { craftingTableScreen, createScreenPreset } from '@itemframe/presets';

const preset = createScreenPreset(craftingTableScreen(), {
  recipeIndex: index,        // enables the crafting result provider
});

document.body.append(preset.view.el);
const changed = preset.tick(1);   // no-op for static screens
preset.inventory.set('craft.0', ['minecraft:oak_planks', 3]);
preset.dispose();                  // disposes binding, view and owned inventory
```

`ScreenPresetOptions`:

| Option | Meaning |
|---|---|
| `inventory` | reuse an existing state instead of building one; allowed only when it has every slot the screen requires |
| `items` | initial contents for a freshly built inventory |
| `limits` | `StackLimitResolver` for a freshly built inventory |
| `recipeIndex` | recipe data for crafting results and furnace smelting |
| `fuel` / `smelt` / `furnaceStackLimit` / `fuelResidue` | override furnace lookups, output limit and fuel containers |
| `environment` | `UiEnvironment` (document, icon factory, URL resolver, locale, scale) |

A screen is "engine-backed" when `readCraftingGrid(definition)` or
`readFurnaceIo(definition)` finds a grid/slots. Engine-backed screens may borrow
an inventory, but the provider is installed on it with `setResultProvider`; if
slots are missing the constructor throws `ItemFrameError` code
`core/invalid-argument`. `tick(ticks)` advances furnaces, syncs input/fuel stacks
back into the inventory and returns `true` when something visible changed; the
preset also refreshes the view when it does.

## Crafting result provider

The result slot is virtual. `createCraftingProvider` builds it from
`flags.crafting` (or `craft.*` ids):

- `get(resultSlot)` re-runs `findRecipes(recipeIndex, grid, { kinds: ['shaped',
  'shapeless'], limit: 1 })` on every read, so the result always matches the
  current grid without subscribing to events.
- `consume(resultSlot)` removes one unit from **every non-empty grid cell**.
- Shapeless recipes with multi-count ingredients are not modelled: consumption is
  one item per occupied cell.

Without `recipeIndex`, the provider returns `null` and the result slot stays
empty.

## Furnace simulation

`FurnaceSimulation` is a tick-driven state machine. It owns three stacks
(`input`, `fuel`, `output`) plus `burnTime`, `burnTotal`, `cookProgress`,
`cookTotal` and `experience`; `lit` and `canSmelt` are derived getters.

Timing rules:

- one tick burns one tick of fuel, and cooking advances exactly one tick per
  burning tick — a coal (`1600` ticks) completes exactly eight `200`-tick smelts;
- fuel is consumed only while idle and only when an input item is present; an
  input with no recipe still ignites fuel;
- when the current fuel is exhausted the remaining burn time is gone (no banking);
  burning continues after the last input item is consumed;
- when the output slot cannot accept the result (different item, or full to the
  stack limit) cooking pauses instead of producing into a loss;
- `tick(ticks)` floors the count and ignores negative/non-finite values; fuel
  residues return a container (lava bucket → bucket by default).

Fuel and smelting data are injected, so the package stays independent of pack
data:

```ts
import { FurnaceSimulation, createFuelLookup, createSmeltLookup } from '@itemframe/presets';
```

`createFuelLookup(options?)` resolves burn time in priority order: explicit
`overrides` → exact vanilla table (coal/charcoal 1600, lava bucket 20000, blaze
rod 2400, stick 100, dried kelp block 4001) → `#minecraft:coals` (1600) /
`#minecraft:logs_that_burn` (300) → path heuristics (`*_planks`/`*_log`/`*_wood`
300, the five `wooden_*` tools 200) → `0`. Pass `tagMembers` to merge real pack
tags over the baked-in `DEFAULT_FUEL_TAGS`.

`createSmeltLookup(index, { kinds?, station? })` registers every concrete
ingredient option (tags expanded) for cooking recipes; the first recipe for an
input wins. Defaults are `COOK_TIMES`: smelting 200, blasting 100, smoking 100,
campfire 600 ticks.

`createFurnacePreset(kind, options)` builds a furnace screen and asserts its
simulation; the smelt lookup is restricted with `cookingKindsFor(kind)`.

## Creative inventory

`CreativeInventoryModel({ tabs, locale?, initialTab? })` is a tab strip plus a
9×5 paginated, searchable catalogue. `CREATIVE_COLUMNS = 9`,
`CREATIVE_ROWS = 5`, `CREATIVE_PAGE_SIZE = 45`; `tabs[i].items` may be ids or
stacks and every entry is normalised to a single unit.

```ts
import { CreativeInventoryModel } from '@itemframe/presets';

const model = new CreativeInventoryModel({
  tabs: [{ id: 'building_blocks', title: { text: 'Building Blocks' }, items: ['minecraft:stone'] }],
  locale: app.locale,
});
model.events.on('changed', ({ reason, page, itemCount }) => render(model.items, model.maxPage));
model.setQuery('dia');       // prefix matches first, then substring
model.setTab('building_blocks');
model.nextPage();
model.dispose();
```

Search is case-insensitive over the item id, its path and the localized name;
prefix matches are ordered before substring matches, and filtering is stable
within a tab. `setQuery` resets to page 0, `setPage` clamps, `setTab` accepts an
id or index, and `iconFor(tab)` returns the tab's icon (or its first item).
`changed` carries `reason: 'tab' | 'query' | 'page'`, `tabId`, `page`, `query`
and `itemCount`.

## Recipe book

`RecipeBookModel({ index, station?, columns = 4, rows = 5, initialCategory?,
initialQuery? })` is a filtered, paginated browser over a `RecipeIndex`.

- Categories derive from `categoryOfRecipe(recipe)`: `category` → `group` →
  station path. Labels are `categoryTitle(id)` (`itemframe.category.<id>`, falling
  back to a humanized path).
- Search text contains the recipe id, group, category and output/byproduct ids —
  deliberately not ingredient ids.
- `select(recipe | id | null)`, `setPage`/`nextPage`/`previousPage`,
  `setStation`, `setCategory`, `setQuery`; `grid`, `pageRecipes`, `recipeCount`,
  `categories` and `selected` are readable state.
- `placeInto(inventory, gridSlots, { tags?, stackLimit?, allowReplace? })` places
  the selected recipe with `placeRecipe` and returns its `PlaceResult` (or `null`
  when nothing is selected). Grid shape is inferred from the slot count (square,
  else one row). Items are taken only from storage slots — never from the grid
  itself and never from `result`/`output` slots.
- `changed` carries `reason: 'station' | 'category' | 'query' | 'page' |
  'select'`, filters, page, `recipeCount` and `selectedId`; `dispose()` drops
  listeners and the model throws afterwards.

## Calculator model

`CalculatorModel` is a stateful shell around `planCrafting`: it keeps targets and
stock, and exposes the plan as a summary and as flat table rows.

```ts
import { CalculatorModel } from '@itemframe/presets';

const calc = new CalculatorModel({
  index,
  targets: ['minecraft:wooden_pickaxe'],
  stock: { 'minecraft:oak_log': 3 },
});
calc.add('minecraft:stick', 4);
const plan = calc.run();
render(calc.toRows(), calc.summary);
```

Mutators are `add`, `remove`, `setCount` (`0` removes), `setTargets`,
`clearTargets`, `setStock` (a `number` or `'infinite'`; `0` removes),
`removeStock`, `clearStock`. Any edit invalidates the plan: `plan` becomes `null`
and `summary` is `null` until `run()` is called again — deliberately, because
showing numbers for inputs the user already changed is worse than showing
nothing.

`toRows()` returns `CalculatorRow`s in a stable order: `step` (with `recipeId`,
`crafts`, `outputs`), then `base`, `missing`, `leftover`, `unresolved`; material
ids are sorted inside each group. `summary` includes `steps`, `crafts`, `base`,
`leftovers`, `missing`, `unresolved` plus per-item maps. `changed` carries
`reason: 'target' | 'stock' | 'run' | 'reset'`, the target snapshot, `hasPlan`.

## Adding your own screen

A screen is data. In `@itemframe/ui`, `ScreenDefinition` is:

```ts
interface ScreenDefinition {
  id: string;                    // namespace:path
  title?: TextComponent;
  texture?: string;              // GUI background texture id
  size?: readonly [number, number];   // authored pixels, default 176×166
  slotOrigin?: readonly [number, number];
  slots: readonly SlotPlacement[];    // { id, x, y, role?, container?, readOnly? }
  widgets?: readonly WidgetDefinition[]; // label | image | button | custom
  quickMove?: readonly { sources: string[]; targets: string[][] }[];
  flags?: Readonly<Record<string, unknown>>; // crafting / furnace / host tags
}
```

```ts
import type { ScreenDefinition } from '@itemframe/ui';
import { createItemFrame, buildGrid, defaultQuickMove } from 'itemframe';

const custom: ScreenDefinition = {
  id: 'mymod:crusher',
  title: { text: 'Crusher' },
  texture: 'mymod:gui/container/crusher',
  size: [176, 166],
  slots: [
    { id: 'crusher.input', x: 56, y: 17, role: 'input', container: 'station' },
    { id: 'crusher.output', x: 116, y: 31, role: 'result', readOnly: true, container: 'station' },
    ...buildGrid('main', 9, 3, 8, 84),
    ...buildGrid('hotbar', 9, 1, 8, 142),
  ],
  quickMove: defaultQuickMove(['crusher.input'], 'crusher.output'),
};

const app = await createItemFrame({ packs, screens: [custom] });
app.registerScreen(custom);                    // or register later
document.body.append(app.openScreen('mymod:crusher').el);
```

The presets layer treats a definition as engine-backed only when it declares
`flags.crafting` (`{ width, height, slots, result }`) or `flags.furnace`
(`{ input, fuel, output, kind }`) — or the equivalent `craft.*` ids / slot roles
for hand-built definitions. Without those, the screen is a static slot layout:
gestures still work, but no result appears. For a DOM-free model use
`createScreenModel(definition, options)`; for full rendering use
`createScreenPreset` with a `UiEnvironment`.

## Overriding a vanilla screen

Register a definition with the same id: the app's registry is created with
`duplicatePolicy: 'replace'`, so the last registration wins. Spread the built-in
to keep its geometry and change one field:

```ts
import { craftingTableScreen } from '@itemframe/presets';

app.registerScreen({ ...craftingTableScreen(), texture: 'mymod:gui/container/crafting_table_dark' });
```

Each factory returns a new object, so mutating a returned definition never
affects other screens. If an override removes `flags.crafting`, the screen loses
its result provider (it becomes static); if it renames slots, an inventory
borrowed through `openScreen(..., { inventory })` must already contain the new
ids or construction throws.

## Disposal

`ScreenModel.dispose()` disposes an inventory it created and leaves a
host-supplied one alone. `ScreenPreset.dispose()` disposes binding, view and model
in that order. `CreativeInventoryModel`, `RecipeBookModel` and `CalculatorModel`
have `dispose()` for their emitters; every model throws after disposal instead of
silently no-oping.
