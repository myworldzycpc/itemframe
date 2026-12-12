# Presets

`@itemframe/presets` contains the vanilla screens, the furnace simulation, the
creative inventory, the recipe book and the crafting calculator. Geometry lives
in `src/definitions.ts` as plain `ScreenDefinition` data; behaviour lives in
`screens.ts` and the four models. The creative inventory and recipe book also
have complete DOM panels (`creative-inventory.ts`, `recipe-book-preset.ts`),
documented in [presets-ui.md](presets-ui.md); their chrome is CSS in the static
`@itemframe/presets/style.css` (built from `src/presets.css`).

Two rules shaped the package:

- **Data first.** Every screen is a `ScreenDefinition` object, so a host can
  re-skin or extend a screen without subclassing anything.
- **Models are DOM-free.** The data models and `createScreenModel` never touch
  the DOM; `createScreenPreset` and the concrete preset factories add
  `ScreenView` + `SlotBinding` on top of them.

## Built-in screens

`builtinScreens()` returns all sixteen definitions; slot counts below include the
36 player-inventory slots where the screen has one.

| `id` | `texture` | Slots | Notable behaviour |
|---|---|---|---|
| `minecraft:inventory` | `minecraft:gui/container/inventory` | 46 | armour column, 2×2 grid + result, offhand; crafting provider |
| `minecraft:crafting_table` | `minecraft:gui/container/crafting_table` | 46 | 3×3 grid + result; crafting provider |
| `minecraft:furnace` | `minecraft:gui/container/furnace` | 39 | input/fuel/output; furnace simulation (`smelting`), flame/cook progress widgets |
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
GUI texture pixel-for-pixel. Screen titles and the in-GUI labels are `translate`
components built from the vanilla `container.*` keys (with English fallbacks), so
a `zh_cn` pack shows the translated title instead of a baked-in English string.
All sixteen built-in definitions set `titleHidden: true` because vanilla draws the
station name *inside* the GUI as a label widget; without it `ScreenView` would also
draw the name above the panel, which is how "合成" ended up on screen twice. The
`title` is still present — it names the dialog for assistive technology and for
hosts that render their own header.
The built-in definitions leave `textureSize` unset, so each sheet is measured when
it loads; a host that knows its pack can declare it to skip the decode.
Furnace-family definitions also declare two cropped-sprite widgets,
`furnace.lit` (the flame, growing upwards) and `furnace.cook` (the arrow, growing
rightwards); `createFurnacePreset` fills them from the simulation on every tick
through `--if-progress`.

**Result slots on screens without an engine are display-only**:
`createScreenModel` installs a result provider only for crafting grids and
furnace-family screens, so e.g. an anvil result slot stays empty unless you
supply behaviour.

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
`createScreenPreset(definition, options)` adds the interaction layer: a
`ScreenView`, a `Menu` over the inventory (or `options.menu`), and a
`SlotBinding`:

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
| `inventory` | reuse an existing state instead of building one (see below) |
| `items` | initial contents for a freshly built inventory |
| `limits` | `StackLimitResolver` for a freshly built inventory |
| `recipeIndex` | recipe data for crafting results and furnace smelting |
| `fuel` / `smelt` / `furnaceStackLimit` / `fuelResidue` | override furnace lookups, output limit and fuel containers |
| `environment` | `UiEnvironment` (document, icon factory, URL resolver, locale, scale, fonts) |
| `getScale` | effective GUI scale for the floating layers; forwarded to the `SlotBinding` when a `GuiLayer` scales the screen |
| `menu` | use this `Menu` for the binding instead of the default plain one |
| `ponder` | a shared `PonderPrompt` forwarded to the `SlotBinding` (hover prompt + hold-to-ponder bar) |
| `onToggleRecipeBook` | show the vanilla recipe-book toggle at the container's top-left and call this when pressed |
| `onInteraction` | called after every user interaction with `{ slotId?, kind }` |

The `menu` option is the seam for screens whose slots are not all bound to the
container: pass a `Menu` with `picker`/`destroy` slots (see
[inventory.md](inventory.md#menus-slots-pickers-and-the-destroy-slot)) and the
preset binds it verbatim, including its quick-move provider. Without `menu`, the
preset builds a plain one-slot-per-definition menu over `model.inventory`, and
that menu's quick-move provider installs **this screen's own `definition.quickMove`
rules on the inventory for the duration of the Shift-click**, restoring whatever
rules were there afterwards. That is what lets a shared inventory — built without
any rules — still route per the screen the player is looking at. The view still
reads `model.inventory.get` for slot stacks, so a custom menu's picker slots are
interactive but not painted by the preset — give the view a `widgetFactory` /
refresh them from the host, or use the standalone panels
(`createCreativeInventoryPreset`) for catalogue screens.

`onToggleRecipeBook` is deliberately opt-in: a crafting table without a linked
recipe book should not show a dead button. The button is the vanilla 20×18 sprite
at `(5, 5)` in the authored grid, swaps to `recipe_book/button_highlighted` on
hover, and `preset.setRecipeBookOpen(open)` flips `aria-pressed` and nudges it one
pixel down while the book is open.

A screen is "engine-backed" when `readCraftingGrid(definition)` or
`readFurnaceIo(definition)` finds a grid/slots. An engine-backed screen **may
borrow an existing inventory**: `createScreenModel` checks that the state has
every slot the definition declares (otherwise `ItemFrameError` code
`core/invalid-argument` names the missing ids) and attaches its result provider
with `setResultProvider` — the stacks stay where they are, no copying. A static
screen also accepts a borrowed inventory, but only uses its stacks.

Two consequences of borrowing are easy to miss:

- **Shift-click routing follows the active screen.** With the default preset menu,
  the preset installs its own `definition.quickMove` rules only around each
  Shift-click and restores the previous rules afterwards, so a shared inventory
  built without rules still routes per the screen the player is using. A screen
  created with a custom `menu` uses that menu's provider instead; a host that
  drives `inventory.quickMove` directly (without a preset menu) still sets the
  state's rules for the active screen.
- **The provider is installed, not pushed.** Opening a second engine screen over
  the same state replaces the first one's provider. Restore it on close with
  `inventory.setResultProvider(preset.resultProvider)`.

Both routing and the provider are exposed on every preset:

| Member | Meaning |
|---|---|
| `view` | the rendered `ScreenView` |
| `binding` | the `SlotBinding` wiring pointer/keyboard input to `menu` |
| `menu` | the `Menu` the binding drives (custom via `options.menu`, else a default one) |
| `setRecipeBookOpen(open)` | reflect the linked book's open state on the toggle button (no-op without `onToggleRecipeBook`) |
| `quickMoveRules` | normalised, frozen copy of `definition.quickMove` (`[]` when none) |
| `resultProvider` | the provider this screen installed, or `undefined` for a static screen |

`createScreenModel` (the DOM-free half) exposes `definition`, `inventory`,
`furnace`, `quickMoveRules`, `resultProvider`, `tick` and `dispose`; it has no
`menu`, because menus are the interaction layer.

`tick(ticks)` advances furnaces, syncs input/fuel stacks back into the inventory
and returns `true` when something visible changed; the preset then refreshes the
view and the progress widgets even when only an output slot changed.

## Sharing one inventory between screens

`createSharedInventory(definitions, options?)` builds a single `InventoryState`
whose slots are the **union** of several screens' slots, so a player inventory
shared by a crafting table and a furnace overlay is one state — moving an item in
one screen is immediately visible in the other.

```ts
import {
  createFurnacePreset,
  createCraftingTablePreset,
  createSharedInventory,
  craftingTableScreen,
  furnaceScreen,
} from '@itemframe/presets';

const inventory = createSharedInventory([craftingTableScreen(), furnaceScreen('furnace')], {
  items: { 'main.0': ['minecraft:oak_planks', 32] },
});

const crafting = createCraftingTablePreset({ inventory, recipeIndex });
const furnace = createFurnacePreset('furnace', { inventory, recipeIndex });

// Activate the furnace overlay: its menu routes Shift-click with the furnace's
// own rules, and its result provider is installed on the shared state.
inventory.setResultProvider(furnace.resultProvider);

// On close, restore the crafting screen's provider. The default preset menus need
// no rule switching — each one applies its screen's rules around the click.
inventory.setResultProvider(crafting.resultProvider);
```

The shared state owns **one cursor**, so the player carries exactly one stack
while any number of screens are mounted. Both presets bind to it
(`menu.cursor === inventory.cursor`) and the document's `CursorLayer` mirrors it
once; opening an overlay never produces a second held item. Quick-move is
different: the shared state is built with no rules, and each preset's default
`Menu` installs its own screen's `definition.quickMove` rules for the duration of
a Shift-click (restoring the previous rules afterwards). Switching the active
screen therefore switches routing with no re-installation. A host that builds a
custom `Menu` per screen and passes it via `options.menu` provides that menu's
`quickMove`; a host that calls `inventory.quickMove` directly sets the state's
rules for the active screen.

Options: `items` (initial contents), `limits`, `hotbar` (slot ids; default is
the union of the definitions' hotbar slots), `offhand` (default: the first
definition that declares one). Duplicate slot ids keep their first occurrence's
container/role. The shared state is built with **no quick-move rules** — the
presets' default menus supply each screen's rules around a Shift-click — and no
result provider, which the host still installs per active engine screen. See
[inventory.md](inventory.md) for `setQuickMoveRules`, `setResultProvider` and the
`Cursor`/`Menu` model.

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

Furnace definitions declare the two cropped-sprite `progress` widgets from
[ui.md](ui.md#progress-widgets): `furnace.lit` (flame) and `furnace.cook`
(arrow). The preset updates them on every `tick`, even when no stack changed —
`furnace.lit` is `burnTime / burnTotal` (0 while idle) and `furnace.cook` is
`cookProgress / cookTotal` — so the visual state always follows the simulation.

## Creative inventory

`CreativeInventoryModel({ tabs, locale?, initialTab? })` is a tab strip plus a
9×5 paginated, searchable catalogue. `CREATIVE_COLUMNS = 9`,
`CREATIVE_ROWS = 5`, `CREATIVE_PAGE_SIZE = 45`; `tabs[i].items` may be ids or
stacks and every entry is normalised to a single unit. The matching DOM panel is
`createCreativeInventoryPreset`, documented in [presets-ui.md](presets-ui.md).

The **canonical** creative-tab data is the pack's `index/creative-tabs.json`
(`{ id, title?, icon?, items }`); `data/creative-tabs.json` is only an optional
build-time input to `itemframe-cli pack build --creative-tabs <file>` and has the
same shape. `title` is a translation key defaulting to `itemGroup.<id>`, `icon`
defaults to the tab's first item, `items` are item ids, and array order is display
order. `op` is reserved for operator items and is appended last; the preset maps it
to its admin persistent tab. The preset itself takes `CreativeTab[]` (its runtime
type has a `TextComponent` title and `string | ItemStack` items), so the host maps
`title` → `{ translate: title }`, `icon` → the item id and `items` → the ids. See
the [creative inventory preset](presets-ui.md#creative-inventory-preset).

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

The DOM preset does not page the catalogue: it renders a *row window* from
`filteredItems` (`scrollRow`/`scrollByRows`) so the scrollbar and wheel reveal one
row at a time. The model's page API remains available for a host that wants a
paged rendering, but `createCreativeInventoryPreset` uses the row window instead.

## Recipe book

`RecipeBookModel({ index, station?, columns = 4, rows = 5, initialCategory?,
initialQuery?, filter? })` is a filtered, paginated browser over a `RecipeIndex`.
The matching DOM panel is `createRecipeBookPreset`, documented in
[presets-ui.md](presets-ui.md).

- Categories derive from `categoryOfRecipe(recipe)`: `category` → `group` →
  station path. Labels are `categoryTitle(id)` (`itemframe.category.<id>`, falling
  back to a humanized path).
- Search text contains the recipe id, group, category and output/byproduct ids —
  deliberately not ingredient ids.
- `filter` is a caller-supplied predicate applied **before pagination**; the
  model does not own an inventory, so "can the player craft this" belongs here.
  `setFilter(predicate | null)` replaces it (clears the cache, rewinds to page 0)
  and `invalidateFilters()` re-runs it without changing the page, clamping a
  now-out-of-range page — use it after the host inventory changed.
- `select(recipe | id | null)`, `setPage`/`nextPage`/`previousPage`,
  `setStation`, `setCategory`, `setQuery`; `grid`, `pageRecipes`, `recipeCount`,
  `categories` and `selected` are readable state.
- `placeInto(inventory, gridSlots, { tags?, stackLimit?, allowReplace? })` places
  the selected recipe with `placeRecipe` and returns its `PlaceResult` (or `null`
  when nothing is selected). Grid shape is inferred from the slot count (square,
  else one row). Items are taken only from storage slots — never from the grid
  itself and never from `result`/`output` slots.
- `changed` carries `reason: 'station' | 'category' | 'query' | 'page' |
  'select' | 'filter'`, filters, page, `recipeCount` and `selectedId`;
  `dispose()` drops listeners and the model throws afterwards.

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
  titleHidden?: boolean;         // skip the auto window title (an in-GUI label names it)
  texture?: string;              // GUI background texture id
  size?: readonly [number, number];        // authored pixels, default 176×166
  textureSize?: readonly [number, number]; // source sheet size, measured when omitted
  slotOrigin?: readonly [number, number];
  slots: readonly SlotPlacement[];    // { id, x, y, role?, container?, readOnly? }
  widgets?: readonly WidgetDefinition[]; // label | image | button | custom | progress
  quickMove?: readonly { sources: string[]; targets: string[][] }[];
  flags?: Readonly<Record<string, unknown>>; // crafting / furnace / host tags
}
```

`titleHidden: true` skips the automatic window title that `ScreenView` would
otherwise draw above the panel. Vanilla puts the station name inside the GUI as a
label widget, so every built-in definition sets it; a custom screen without that
label can leave the title visible. `title` stays useful either way — it is the
dialog's accessible name.

The three background fields are inputs to CSS, not declarations written by JS:
`texture` becomes `--if-texture`, `size` becomes `--if-screen-w` / `--if-screen-h`
(the scaled footprint and the `.if-gui` box), and `textureSize` becomes
`--if-texture-size`. Container sheets are 256×256 with the GUI in the top-left
corner, so the background is cropped rather than stretched; `textureSize` is
optional — omit it and the size is measured from the loaded image (one extra
decode), declare it to skip that decode. See the styling contract in
[ui.md](ui.md#styling-the-css-contract).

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
host-supplied one alone; a result provider installed on a borrowed inventory
stays installed, so restore the previous screen's provider before dropping the
preset. `ScreenPreset.dispose()` disposes the binding, the view and the model, in
that order; the preset never disposes `preset.menu`, because a host may pass one
in with `options.menu` and keep using it. `CreativeInventoryModel`,
`RecipeBookModel` and `CalculatorModel` have `dispose()` for their emitters; every
model throws after disposal instead of silently no-oping. The DOM presets
(`createCreativeInventoryPreset`, `createRecipeBookPreset`) also dispose their
icons, tooltips, timers, nested models and — for the creative menu — its `Menu`.
