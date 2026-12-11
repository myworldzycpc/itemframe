# Migration

This is a porting guide for the two sites ItemFrame grew out of:
`D:\HTML\randommech-site-fork` (the Canvas/CSS-3D crafting simulator with the
recipe book, creative inventory and furnace) and `D:\HTML\mech-site` (the smaller
items/crafting pages). Both are plain scripts with globals, DOM lookups and
timers; ItemFrame replaces the globals with instances, the DOM lookups with screen
definitions and the timers with events and explicit ticks.

## What was there

| Old piece | Where | Role |
|---|---|---|
| `ASSETS_ROOT`, `assetUrl`, `fetchJSON` | `main.js` | hard-coded asset root, unbounded JSON cache |
| `window.MCItemRenderer.getGraphic(itemId)` | `item-renderer.js` | bake an item to a camera-baked, pre-sorted graphic |
| `window.MCItemRenderer3D` | `item-renderer-css3d.js` | second renderer over the same baked graphic |
| `window.inventoryApp = createInventory({...})` | `main.js`, `crafting.html`, `items.html` | singleton inventory + DOM + input |
| `MCSlots.*()` | `inventory-ui.js`, `main.js` | slot coordinate helpers |
| `setInterval(..., 200–250)` polling | `recipe-book.js`, `creative-inventory.js` | detect inventory changes |
| `.render-switch` + `setMode` | `inventory-ui.js` | switch Canvas/CSS 3D |
| `ITEM_TINTS`, `SPECIAL_ITEM_MODEL_FALLBACKS` | `main.js` | hard-coded render fallbacks |
| Chinese literals in code | all files | strings embedded in behaviour |

The target split is: `@itemframe/assets` for bytes, `@itemframe/model` for model
resolution, `@itemframe/render` for pixels/DOM, `@itemframe/inventory` for state,
`@itemframe/ui` + `@itemframe/presets` for screens, and `createItemFrame()` to
assemble them. [Architecture](architecture.md) explains the boundaries.

## Call-site mapping

| Old | New |
|---|---|
| `window.MCItemRenderer.getGraphic(itemId)` | `new ModelResolver({ reader }).bakeItem(stack)` → `ModelIR` |
| `MCItemRenderer.draw(canvas, graphic, time)` | `projectQuads(ir, …)` + `renderToSurface(surface, …)` or `ItemRenderer.renderTo` |
| `createInventory({ gui, slots, items, recipe, quickMove })` | `createScreenPreset(definition, options)`; or `InventoryState` + `ScreenView` + `SlotBinding`; or `app.openScreen(id)` |
| `MCSlots.playerInventory()` | `playerInventoryWithHotbar()` (or `playerInventory()` + `hotbar()`) from `@itemframe/inventory`; presets screens already include them |
| `MCSlots.crafting3x3()` / `crafting2x2()` | `craftingGrid(3)` / `craftingGrid(2)` |
| `MCSlots.result(x, y)` | `resultSlot({ origin: { x, y } })` |
| `MCSlots.armor()` / `offhand()` | `armorSlots()` / `offhandSlot()` |
| `window.ITEM_STACK_LIMITS` | `StackLimitResolver` / `createStackLimitResolver({ limits, rules })` |
| `ASSETS_ROOT = 'assets/'` | `createFetchSource({ baseUrl })` / `createDirectorySource(root)` |
| `window.inventoryApp` + `setInterval` polling | per-instance `InventoryState.events` / `ScreenHandle.on(...)` |
| `.render-switch` + `setMode('css3d')` | `IconElement.setBackend('css3d')`, `ItemRenderer({ backend })`, `app.openScreen(id, { renderer })` |
| `createPonderScene` / `ponder()` / `PonderPlayer` | `createInstructionScene` / `instruction()` / `InstructionPlayer` for the step-through dialog; the hover-to-ponder tooltip feature is `PonderRegistry` + `PonderPrompt` (not the same thing) |
| `ITEM_TINTS` | tint sources in the model layer (`resolveTint`, item components) |
| `SPECIAL_ITEM_MODEL_FALLBACKS` | pack data: add the missing `item/*` models or item definitions; see the note below |

## Icons: `getGraphic` → `ModelIR`

Old `getGraphic(itemId)` returned a promise of `{ kind, quads, layers, animated }`
where quads were already display-transformed and painter-sorted. The new resolver
stops before the camera:

```ts
import { ModelResolver } from '@itemframe/model';

const resolver = new ModelResolver({ reader });
const ir = await resolver.bakeItem({ id: 'minecraft:diamond_sword', count: 1 });
if (ir) {
  console.log(ir.kind, ir.quads.length, ir.guiLight);
}
```

`ModelIR` keeps the vanilla `display` block, UVs in `0..16` model units, normals
and tint slots, and nothing else. Project it per use:

```ts
import { resolveDisplay } from '@itemframe/model';
import { projectQuads, cameraForContext } from '@itemframe/render';

const display = resolveDisplay(ir.display);
const drawList = projectQuads(ir, {
  display,
  context: 'gui',
  viewport: { width: 32, height: 32 },
});
```

For a DOM icon, `ItemRenderer.createElement(stack, { size, context })` wraps the
whole bake → project → rasterise path, and `renderTo` is the Node equivalent.
`getGraphic` cached by item id; the resolver caches by id **and** the appearance
components (`minecraft:damage`, `custom_model_data`, `dyed_color`, `trim`), which
is why dyed leather and damage variants now render differently.

Old per-quad work (`draw`, `drawQuad`, `shadedFrame`, `frameAt`, `eulerMatrix`)
is internal to `@itemframe/render`; do not port it. The two backends share the
same `DrawList`, so a custom renderer only has to implement `PixelSurface` (see
[rendering.md](rendering.md)).

## Inventory: `createInventory` → preset or explicit parts

The old call mixed state, DOM, input and recipe data into one function:

```js
// old
window.inventoryApp = createInventory({
  gui: document.getElementById('craftingGui'),
  slots: [...MCSlots.crafting3x3(), MCSlots.result(124, 35), ...MCSlots.playerInventory()],
  items: { 'main.0': 'diamond_sword', 'main.1': ['snowball', 16] },
  quickMove: [{ slots: mainSlots, targets: [craftSlots, hotbarSlots] }],
  recipe: { index: 'data/recipe-index.json', grid: {...}, result: 'craft.result' },
});
```

If the screen is one of the vanilla ones, use the preset or the app:

```ts
// new — preset
import { createCraftingTablePreset } from '@itemframe/presets';

const screen = createCraftingTablePreset({
  recipeIndex: index,
  items: { 'main.0': ['minecraft:diamond_sword', 1], 'main.1': ['minecraft:snowball', 16] },
});
document.body.append(screen.view.el);
screen.inventory.set('craft.0', ['minecraft:oak_planks', 4]);

// new — umbrella
const app = await createItemFrame({ packs, recipes: true });
const handle = app.openScreen('minecraft:crafting_table');
document.body.append(handle.el);
```

If the old site had a custom GUI, express it as a `ScreenDefinition` and compose
the two layers yourself:

```ts
import { InventoryState } from '@itemframe/inventory';
import { ScreenView, SlotBinding, type ScreenDefinition } from '@itemframe/ui';

const definition: ScreenDefinition = {
  id: 'mysite:custom_gui',
  texture: 'minecraft:gui/container/crafting_table',
  size: [176, 166],
  slots: [/* { id, x, y, role?, container? } */],
  quickMove: [{ sources: ['main.0'], targets: [['craft.0']] }],
};

const state = new InventoryState({ slots: definition.slots, quickMove: definition.quickMove });
const view = new ScreenView({ definition, getStack: (slotId) => state.get(slotId) });
const binding = new SlotBinding({ view, inventory: state });
document.body.append(view.el);
```

The old `gui` element was the background. In the new API `ScreenView` creates the
176×166 element and paints `definition.texture` itself; drop the old
`gui`/`fitContainer` DOM and call `view.fitTo(container)` if you need the old
auto-scaling behaviour. `SlotBinding` replaces the hand-written pointer handlers;
keyboard (1–9, F, Q) is included. `recipes` move to a `RecipeIndex` plus a result
provider — the preset installs `createCraftingProvider` for `flags.crafting`
screens (see [presets.md](presets.md)).

## Slots: `MCSlots` → layout helpers

`@itemframe/inventory` exports the same coordinate maths as data:

| Old | New |
|---|---|
| `MCSlots.slot(id, x, y)` | `slot(id, x, y)` |
| `MCSlots.playerInventory()` | `playerInventoryWithHotbar()` |
| `MCSlots.armor()` | `armorSlots()` |
| `MCSlots.crafting2x2()` / `crafting3x3()` | `craftingGrid(2)` / `craftingGrid(3)` |
| `MCSlots.result(x, y)` | `resultSlot({ origin: { x, y } })` |
| `MCSlots.offhand()` | `offhandSlot()` |
| furnace slots (custom) | `furnaceSlots()` / `furnaceIo()` |
| `grid({ rows, cols, origin, spacing, idPrefix })` | `grid({ rows, cols, origin, spacing, idPrefix })` |

The new helpers also set `role`, `container`, `group` and `readOnly`, which is what
enables quick-move routing and result slots. Slot ids are unchanged
(`main.0…26`, `hotbar.0…8`, `craft.0…8`, `craft.result`, `offhand`, `armor.0…3`),
so saved item maps port directly once ids are namespaced.

## Stack limits: `window.ITEM_STACK_LIMITS` → resolver

```ts
import { createStackLimitResolver } from '@itemframe/core';
import { StackLimitResolver } from '@itemframe/core';

const limits = createStackLimitResolver({
  limits: { 'minecraft:snowball': 16 },   // canonical ids, not bare paths
  rules: [{ pattern: /_(sword|pickaxe)$/, limit: 1 }],
});
limits.forId('minecraft:snowball');        // 16
limits.forStack({ id: 'minecraft:iron_sword', count: 1 }); // 1
```

Precedence: `minecraft:max_stack_size` component → explicit map → rules → default
64. The old table's keys were bare paths (`acacia_boat`); canonicalise them or
load the pack's `index/stack-limits.json` (`resolver.addLimits(record)`, keys are
full ids). Pass the resolver to `InventoryState({ limits })`; a preset does that
for you, and `itemframe` builds one from the pack index.

## Assets: `ASSETS_ROOT` → pack sources

The old path helpers built URLs from one root; the new reader resolves
`namespace:path` through an ordered pack stack:

```ts
import { createPackReader, createResourcePack, createFetchSource } from '@itemframe/assets';

const pack = await createResourcePack(createFetchSource({ baseUrl: '/assets/' }));
const reader = createPackReader({ packs: [pack] });
await reader.model('minecraft:item/diamond_sword');   // no path concatenation
```

Replace the committed `assets/` tree with a pack built from files you own (see
[CLI](cli.md)); the old `minecraft/models/item-index.json` is not needed —
`ModelResolver` probes definitions/models and falls back to sprites. The package
also removes the `fetchJSON` cache: the reader has its own JSON LRU and reports
missing/broken files as diagnostics instead of `catch(() => null)`.

## Events: polling → emitters

Old code polled a state key:

```js
// old — recipe-book.js
setInterval(() => {
  if (!bookOpen || !view) return;
  const key = inventoryKey();
  if (key !== lastInventoryKey) { lastInventoryKey = key; view.refresh(true); view.render(); }
}, 250);
```

New code subscribes to the state, and the UI repaints itself:

```ts
const subscription = handle.on('slot:change', ({ slotId, stack, previous, reason }) => {
  console.log(slotId, previous?.id, '->', stack?.id, reason);
});
handle.on('changed', ({ reason }) => book.refresh());   // one event per public operation
```

`InventoryState.events` emits `slot:change`, `held:change`, `changed` and
`result:taken`; screens are kept in sync by `SlotBinding`. No polling, no
`lastInventoryKey`. Furnaces are ticked explicitly: `handle.tick(ticks)` (call it
from one shared `setInterval`/rAF if you want real time). Every subscription and
every object returns a `Disposable`; see below.

## Render switch → per-instance backend

Old `setMode('css3d')` toggled `document.body.mode-css3d` and repainted every
slot, which is global state. New backends are per instance:

```ts
const icon = renderer.createElement({ id: 'minecraft:clock', count: 1 }, { size: 32 });
icon.setBackend('css3d');                 // or 'canvas'
icon.setStack({ id: 'minecraft:compass', count: 1 });  // re-bakes automatically
```

The app-level default comes from `createItemFrame({ renderer: 'css3d' })`, and
individual icons can switch with `setBackend`. Note that
`OpenScreenOptions.renderer` is currently declared but not applied by
`app.openScreen()` — screens use the app's renderer, so per-screen switching
today means creating the renderer with that backend or switching its icons. The
old CSS class names and `body` mode no longer exist; the visual rules ship as
static files — `@itemframe/ui/style.css`, plus `@itemframe/presets/style.css` for
the panels — scoped by `@layer itemframe` and the fixed `if-` prefix.
`setClassPrefix` is gone with it: the prefix is part of those static selectors.

## What changed semantically

| Old assumption | New behaviour |
|---|---|
| an item is its id | identity includes components: `ItemStack = { id, count, components }`; damage/dye/`custom_model_data` change rendering, merging and equality |
| a graphic is baked for one camera | `ModelIR` is camera-independent; projection happens per draw with an explicit display context and viewport |
| the result slot holds a stack | result slots are virtual: an `InventoryResultProvider` supplies the stack and `consume()` runs after a take |
| `id` strings are bare | ids are `namespace:path`; a missing namespace defaults to `minecraft` |
| `assets/` is a URL root | packs are ordered sources with per-file override; the same pack layout works from dir/zip/memory/HTTP |
| polling keeps modules in sync | events are emitted synchronously by the state machine |
| globals are shared | one instance per screen/app; two inventories on one page cannot collide |
| hard-coded fallback tables | data-driven model resolution; special cases belong in pack models/definitions |
| Chinese literals in code | locale bundles with a fallback chain (`Locale`, `TextComponent`) |
| nothing unmounts | every icon, screen, binding, provider and renderer has `dispose()` |

The old `SPECIAL_ITEM_MODEL_FALLBACKS` list is the one item with **no direct
replacement**: the resolver's automatic fallbacks cover generated sprites, item
models with parents and block-model fallbacks, but it does not know that
`bee_nest` should use `block/bee_nest_empty`. Add such models/definitions to your
pack instead of porting the table.

## Porting checklist

- [ ] Build a pack from the files the old site served (remove `ASSETS_ROOT`
      fetches); validate it with `itemframe-cli pack validate`.
- [ ] `createItemFrame({ packs, locale, renderer })` once; delete
      `window.MCItemRenderer`, `window.MCItemRenderer3D` and their global caches.
- [ ] Replace `getGraphic` call sites with `resolver.bakeItem(stack)` or
      `ItemRenderer.createElement` / `renderTo`.
- [ ] Replace each `createInventory({...})` with a preset
      (`createCraftingTablePreset`, `createFurnacePreset`,
      `createPlayerInventoryPreset`), `app.openScreen`, or explicit
      `InventoryState` + `ScreenView` + `SlotBinding`.
- [ ] Replace `MCSlots.*` with the layout helpers; map item stacks to
      `[id, count]`, `{ id, count }` or `ItemStack` and namespaced ids.
- [ ] Replace `window.ITEM_STACK_LIMITS` with a `StackLimitResolver`.
- [ ] Delete `setInterval` polling; subscribe to `changed` / `slot:change`.
- [ ] Replace `render-switch` with `setBackend` and remove `body.mode-css3d` CSS.
- [ ] Collect every listener/object in a `DisposableStore`; call `dispose()` from
      your router/unmount hook.
- [ ] Run `npm run typecheck && npm test`; grep the port for `window.`, `setInterval`
      and `ASSETS_ROOT` before shipping.

See [getting started](getting-started.md), [inventory](inventory.md), [presets](presets.md) and [rendering](rendering.md) for the new APIs in depth.
