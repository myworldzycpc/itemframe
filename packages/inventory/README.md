# @itemframe/inventory

[简体中文](README.zh-Hans.md)

DOM-free inventory state for ItemFrame: slots, containers, the carried stack and
vanilla click semantics. Zero runtime dependencies (only `@itemframe/core`), no
DOM APIs, no timers — it runs in a browser, a worker, Node and tests.

Two halves, usable separately: `InventoryState` (the click matrix, quick-move,
drags, drops, snapshots and events) and `Menu` (the vanilla interaction layer:
bound slots, picker slots, the destroy slot and mutable quick-move). The carried
stack is its own `Cursor`, so one held item can serve every menu in a scene.

## Usage

```ts
import { InventoryState, craftingGrid, playerInventoryWithHotbar, resultSlot } from '@itemframe/inventory';

const state = new InventoryState({
  slots: [...playerInventoryWithHotbar(), ...craftingGrid(3), resultSlot({ origin: { x: 124, y: 35 } })],
  hotbar: ['hotbar.0', 'hotbar.1', 'hotbar.2', 'hotbar.3'],
  items: { 'main.0': ['minecraft:oak_planks', 32] },
  quickMove: [
    { sources: ['craft.0', 'craft.1'], targets: [['main.0', 'main.1']] },
    { sources: ['craft.result'], targets: [['main.0', 'main.1']] },
    { sources: ['main.0', 'main.1'], targets: [['craft.0', 'craft.1']] },
  ],
  resultProvider: recipeEngine, // get(slotId) / consume(slotId)
});

state.events.on('slot:change', ({ slotId, stack }) => paint(slotId, stack));
state.click('main.0', { button: 'left' });
```

A binding layer translates pointer input into `click` / `dragOver` / `endDrag` /
`swapWithHotbar` / `drop` calls and redraws from events; this package never paints.

## Cursor

`Cursor` is the stack a player is carrying. It is injectable, so several states —
and several screens — can share one held item:

```ts
import { Cursor, InventoryState } from '@itemframe/inventory';

const cursor = new Cursor({ limits });
const player = new InventoryState({ slots: playerSlots, cursor });
const chest = new InventoryState({ slots: chestSlots, cursor });

cursor.events.on('change', ({ stack }) => paintHeldItem(stack));
cursor.set(['minecraft:oak_planks', 4]);
cursor.take(2);          // what was actually removed
cursor.put(stackOfPlanks); // merges and returns the overflow
cursor.clear();
```

`state.held` reads and writes `state.cursor`; `state.dispose()` disposes the cursor
only when the state created it. One cursor per scene is what prevents a furnace
overlay from producing a second held item.

## Menus

`Menu` is the DOM-free interaction layer between a container and a screen:

```ts
import { Menu } from '@itemframe/inventory';

const menu = new Menu({
  slots: [
    { id: 'main.0' },
    { id: 'catalogue.0', kind: 'picker' },  // fake, infinite item
    { id: 'destroy', kind: 'destroy' },     // throws the cursor away
  ],
  inventory,
  cursor,                                    // defaults to inventory.cursor
  pickerItem: (slotId) => catalogue.get(slotId) ?? null,
  quickMove: (slotId) => 0,                  // defaults to inventory.quickMove
});

menu.click('catalogue.0', { button: 'left' });  // one item onto the cursor
menu.events.on('action', ({ kind, slotId }) => playSound(kind));
menu.setQuickMove((slotId) => inventory.quickMove(slotId));
```

Slots are `'slot'` (delegates to the container), `'picker'` (vanilla creative
rules: left/right takes one, middle or shift takes a full stack, matching items add
one, mismatched items destroy; number keys stock a hotbar slot) and `'destroy'`.
`menu.describe(slotId)` returns the stack and description a tooltip needs, and the
destroy slot describes itself so its tooltip stays visible while carrying.

Quick-move lives on the menu, not the container: the active screen's menu owns the
rule, and `setQuickMove` swaps it (the creative screen's policy depends on the
active tab). `InventoryState.setQuickMoveRules` still exists for state-driven
screens; a menu's default provider delegates to it.

## Click matrix

| Situation | Left click | Right click |
| --- | --- | --- |
| Empty hand, occupied slot | take all | take `ceil(n / 2)` |
| Empty hand, empty slot | no-op | no-op |
| Held stack, empty slot | place all that fits | place one |
| Held stack, matching slot | merge as much as fits | merge one |
| Held stack, full matching slot | no-op | no-op |
| Held stack, different item | swap | no-op |
| Empty hand, output slot | take whole craft | no-op |
| Shift + click | quick move through rules | normal right click |
| Double click | collect matching stacks from the inventory | same |

## Behaviour notes

- Slots are opaque ids (`main.12`, `craft.3`, `craft.result`). Layouts are data,
  produced by the layout helpers or written by hand; the state ignores `x`/`y`.
- Quick-move, hotbar and offhand routing are configuration, never hard-coded:
  the first `quickMove` rule whose `sources` contain the slot wins, targets are
  filled in order, partial stacks before empty slots. On the UI side the active
  `Menu` supplies the rule, so it can be swapped per screen/tab.
- Virtual `result` and `output` slots read from `resultProvider.get()`; taking
  one calls `resultProvider.consume()`, and shift-click crafts repeatedly while
  the whole result fits.
- Every public mutation emits at most one `changed` event plus one `slot:change`
  per slot whose final contents differ (no-ops emit nothing).
- `readOnly` blocks insertion only. Use `canTake` for slots that must not be
  drained either; `canPlace` and per-slot `maxStack` are honoured for every
  interaction. Reads (`get`, `held`, `snapshot`, `findSlots`) return copies.
- `collectable: false` excludes a slot from the double-click collect scan only
  (default `true`). `screenSlots()` sets it false for `result`/`output`, so a
  double-click never pulls a virtual craft output; normal clicks, quick-move and
  drags keep their own rules.
- right-click on an output slot does a no-op instead of half-taking a craft; 
  craft-all stops when the recipe output changes.
- no XP, offhand/armor auto-equip, recipe book or touch long-press.
