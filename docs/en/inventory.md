# Inventory

`@itemframe/inventory` is a DOM-free state machine that reproduces the vanilla
inventory. It knows about slots, containers, the stack on the pointer and the
click matrix. It does not know what a `<div>` is — that is `@itemframe/ui`'s job.

Splitting it this way is what makes the interaction rules testable (40+ assertions
in milliseconds, no browser) and lets a host drive the same inventory from a
keyboard, a gamepad, a script or a network message.

## Concepts

```ts
import { InventoryState } from '@itemframe/inventory';

const state = new InventoryState({
  slots: [
    { id: 'craft.0', container: 'craft', role: 'input' },
    { id: 'craft.1', container: 'craft', role: 'input' },
    { id: 'craft.result', container: 'craft', role: 'result', readOnly: true },
    { id: 'main.0', container: 'player' },
    { id: 'hotbar.0', container: 'player' },
  ],
  quickMove: [
    { sources: ['main.0', 'hotbar.0'], targets: [['craft.0', 'craft.1']] },
  ],
  items: { 'main.0': ['minecraft:oak_planks', 8] },
});
```

- **Slot** — an id, a container, an optional role, and optional predicates.
- **Container** — a named group of slots, used for bulk operations and routing.
- **Held stack** — what the pointer is carrying. Exactly one per inventory, like
  the game.
- **Result provider** — the seam that lets a crafting output be virtual.

## Roles

| Role | Meaning | Default behaviour |
|---|---|---|
| `normal` | a regular slot | accepts anything |
| `input` | furnace/crafting input | accepts anything |
| `fuel` | furnace fuel | accepts anything, restricted by `canPlace` |
| `output` | slot that only receives machine output | `readOnly` in practice |
| `result` | virtual output backed by a recipe provider | cannot be written, `quickMove` crafts |
| `armor` | armour slot | `canPlace` from the item's equipment slot |
| `offhand` | offhand slot | accepts anything |

`readOnly: true` rejects insertion but still allows extraction. A result slot is
both `readOnly` and backed by a provider.

## The click matrix

`click(slotId, modifiers)` implements the vanilla rules. The table is the
specification; the tests assert every row.

| Held | Target | Left click | Right click |
|---|---|---|---|
| empty | empty | nothing | nothing |
| empty | stack | pick up all | pick up `ceil(n/2)` |
| stack | empty | place all | place one |
| same item | stack | merge as much as fits | merge one |
| same item | full stack | nothing | nothing |
| different | stack | swap | nothing |

Additional intents:

| Method | Vanilla equivalent |
|---|---|
| `quickMove(slotId)` | Shift + click |
| `swapWithHotbar(slotId, 0..8)` | 1–9 over a slot |
| `swapOffhand(slotId)` | F over a slot |
| `drop(slotId, all)` | Q / Ctrl+Q over a slot |
| `dropHeld(all)` | Q / Ctrl+Q with nothing hovered |
| `beginDrag` / `dragOver` / `endDrag` | press and drag across slots |
| double click | collect matching stacks from the inventory |

### Double click

Vanilla's double click *collects*: it moves every matching stack from the
inventory into the held stack, respecting the stack limit, until the pointer's
stack is full. It is not "pick up twice". `click(slot, { doubleClick: true })`
performs the collect.

### Dragging

`beginDrag('left')` then `dragOver(slot)` per visited slot then `endDrag()`
distributes one item per slot. `beginDrag('right')` splits the held stack across
the visited slots evenly, with the remainder going to the earliest slots — the
vanilla rule, not "one per slot".

Drag must be ended (or cancelled) even if the pointer leaves the screen; the UI
binding does that on `pointerup` and on unmount.

## Quick move

Quick-move routing is data, per screen:

```ts
const quickMove = [
  { sources: MAIN_SLOT_IDS,  targets: [CRAFT_SLOTS, HOTBAR_SLOT_IDS] },
  { sources: HOTBAR_SLOT_IDS, targets: [CRAFT_SLOTS, MAIN_SLOT_IDS] },
  { sources: [...CRAFT_SLOTS, 'craft.result'], targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
];
```

The first matching rule wins. Within a rule, targets are tried in order and each
target list is filled in its own order — first pass merges into partial stacks of
the same item, second pass fills empty slots. That is exactly what the game does,
and it is why Shift-clicking a stack of planks into a crafting table fills the
grid left-to-right instead of scattering.

For a **result** slot, `quickMove` crafts repeatedly while the whole result still
fits and ingredients remain, then stops. The count reported is how many crafts
happened.

### Replacing the rules

`state.quickMoveRules` is a getter over the current rules, and
`state.setQuickMoveRules(rules)` replaces them. That is what makes one inventory
usable behind several container screens: a player inventory shared by a crafting
table and a furnace overlay has one set of stacks but must shift-click into
whichever container is active.

```ts
state.setQuickMoveRules(preset.quickMoveRules);   // on activating that screen
```

Rules are copied and frozen, and every source/target slot must already exist in
the state (otherwise `ItemFrameError` code `inventory/unknown-slot` is thrown).
The method deliberately emits no events: routing is not slot state, so bindings
do not repaint. `@itemframe/presets` exposes each model's rules as
`preset.quickMoveRules` and builds shared states with `createSharedInventory`
(see [presets.md](presets.md#sharing-one-inventory-between-screens)).

## Result providers

A crafting output is not stored anywhere; it is computed. Wire it up with:

```ts
const state = new InventoryState({
  slots,
  resultProvider: {
    get(slotId) {
      return slotId === 'craft.result' ? currentMatch() : null;
    },
    consume(slotId) {
      // one item from each non-empty grid slot
    },
  },
});
```

`@itemframe/presets` supplies providers for the crafting table (recipes) and the
furnace (smelting). Because the provider is an interface, `inventory` never has to
depend on `recipes`. `state.setResultProvider(provider | undefined)` swaps the
provider on a live state — the seam a container screen uses when it borrows a
shared inventory — and the current one is readable as `state.resultProvider`.

## Events

```ts
state.events.on('slot:change', ({ slotId, stack, previous, reason }) => {});
state.events.on('held:change', ({ held, previous }) => {});
state.events.on('changed', ({ reason }) => {});
state.events.on('result:taken', ({ slotId, stack }) => {});
```

Exactly one `changed` is emitted per public operation, and one `slot:change` per
mutated slot. Per-slot events fire before `changed`, so a listener that repaints
everything can ignore the granular ones if it prefers.

## Counts and limits

`StackLimitResolver` (core) layers four sources, highest priority first:

1. `minecraft:max_stack_size` on the stack's components;
2. explicit per-id limits (from the pack's `index/stack-limits.json`);
3. pattern rules (for hosts without item data);
4. the default of 64.

Slot-level `maxStack` overrides everything for that slot.

## Persistence

```ts
const snapshot = state.snapshot();  // { slots: {...}, held: { id, count } | null }
state.restore(snapshot);
```

Snapshots are plain JSON: safe to put in `localStorage`, a save file or a test
fixture. `restore` emits the same events as a manual edit so the UI stays in sync.

## Disposal

```ts
state.dispose();
```

Disposes the emitter, clears slots and drops the held stack. Using the instance
afterwards throws rather than silently doing nothing, which turns a lifecycle bug
into a visible one.

## Testing your own screens

The machine is pure, so a test can assert a whole interaction without a browser:

```ts
state.set('main.0', ['minecraft:oak_planks', 4]);
state.click('main.0');
state.click('craft.0');
state.click('craft.0', { button: 'right' });
assert.deepEqual(state.get('craft.0'), { id: 'minecraft:oak_planks', count: 1 });
assert.deepEqual(state.held, { id: 'minecraft:oak_planks', count: 3 });
```
