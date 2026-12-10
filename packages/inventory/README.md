# @itemframe/inventory

[简体中文](README.zh-Hans.md)

DOM-free inventory state for ItemFrame: slots, containers, the held stack and
vanilla click semantics. Zero runtime dependencies (only `@itemframe/core`), no
DOM APIs, no timers — it runs in a browser, a worker, Node and tests.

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
  filled in order, partial stacks before empty slots.
- Virtual `result` and `output` slots read from `resultProvider.get()`; taking
  one calls `resultProvider.consume()`, and shift-click crafts repeatedly while
  the whole result fits.
- Every public mutation emits at most one `changed` event plus one `slot:change`
  per slot whose final contents differ (no-ops emit nothing).
- `readOnly` blocks insertion only. Use `canTake` for slots that must not be
  drained either; `canPlace` and per-slot `maxStack` are honoured for every
  interaction. Reads (`get`, `held`, `snapshot`, `findSlots`) return copies.
- right-click on an output slot does a no-op instead of half-taking a craft; 
  craft-all stops when the recipe output changes.
- no XP, offhand/armor auto-equip, recipe book or touch long-press.
