# Inventory

`@itemframe/inventory` is the DOM-free half of the GUI: the container state
machine, the carried stack and the menu that decides what a click means. It knows
about slots, containers, the cursor, pickers and destroy slots. It does not know
what a `<div>` is — that is `@itemframe/ui`'s job.

Splitting it this way is what makes the interaction rules testable (assertions run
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
- **Cursor** — the stack the pointer is carrying. There is one per *scene*, not
  one per container: it is a standalone `Cursor` instance that any number of
  states and menus can share.
- **Menu** — slots + click routing + quick-move behavior over a container and a
  cursor. This is where picker and destroy slots exist.
- **Result provider** — the seam that lets a crafting output be virtual.

## The cursor

The cursor is `Menu.getCarried()` in vanilla terms: one carried stack, owned by
the menu layer rather than by a container. ItemFrame makes it a first-class
object so a host can pass the *same* instance to every screen it keeps alive.

```ts
import { Cursor } from '@itemframe/inventory';

const cursor = new Cursor({ limits });       // limits are optional
cursor.events.on('change', ({ stack }) => paintHeldItem(stack));

cursor.set(['minecraft:oak_planks', 4]);      // accepts an ItemStackInput
cursor.stack;                                // { id, count } — always a copy
cursor.empty;                                // false
cursor.take(2);                              // { id: 'minecraft:oak_planks', count: 2 }
cursor.put({ id: 'minecraft:oak_planks', count: 8 }); // merge; returns overflow or null
cursor.clear();                              // empty the cursor
```

| Member | Meaning |
|---|---|
| `events.on('change', ({ stack }))` | emitted after any content change; `stack` is a copy |
| `stack` | the carried stack, or `null`; always a copy |
| `empty` | `true` while nothing is carried |
| `set(value)` | replace the carried stack; clamps to `CursorOptions.limits` when given |
| `take(count = Infinity)` | remove and return what was actually removed (asking for more takes everything) |
| `put(stack)` | merge a matching item (to the stack limit, `64` by default) and return the overflow; a different item replaces the carried stack |
| `clear()` | `set(null)` |
| `dispose()` / `isDisposed` | drop the emitter; later calls are no-ops |

`put` deliberately does **not** decide what happens to the replaced stack — that
is policy, and the caller (a menu, a destroy slot, a host) owns it.

### Sharing one cursor

```ts
const cursor = new Cursor();
const player = new InventoryState({ slots: playerSlots, cursor });
const chest = new InventoryState({ slots: chestSlots, cursor });

chest.click('chest.0');          // picks a stack up
player.held;                     // the same stack: one held item for the scene
```

Passing `cursor` to `InventoryState` is the whole API; a state without one creates
its own. `state.cursor` is always readable, and `state.held` delegates to it —
reads return a copy, writes go through a `programmatic` transaction so the normal
`held:change`/`changed` events still fire.

The reason is the bug this design removes: if each container owns a carried stack,
opening a furnace overlay over a crafting table gives the scene *two* held stacks,
and a UI that mirrors both paints two held-item layers. One cursor per scene makes
that impossible. The state only disposes the cursor it created, so a shared cursor
belongs to whoever injected it.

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

`collectable: false` marks a slot that a double-click may **not** pull stacks out
of; it defaults to `true`. The preset layer's `screenSlots()` sets it to `false`
for `result` and `output` roles, so a double-click cannot collect a virtual craft
output, and a catalogue slot that represents an infinite picker is never a
collection source (collecting from one would conjure items). It only affects the
double-click collect scan — normal clicks, quick-move and drags still follow the
slot's other rules.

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
performs the collect. Slots with `collectable: false` (see [Roles](#roles)) and
virtual `result`/`output` slots are skipped, and a `Menu` picker slot is not an
inventory slot at all, so the collect scan cannot materialise catalogue items.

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

### Rules on the state vs. the menu

`InventoryState` keeps this rule data because DOM-free screens and tests drive the
state directly. On the UI side, the active **menu** owns quick-move: `Menu` takes
a `QuickMoveProvider` and `menu.setQuickMove(provider)` swaps it at any time.
When a menu is built over an inventory its default provider calls
`inventory.quickMove(slotId)`, so `setQuickMoveRules` continues to work; when a
screen supplies its own menu, that menu's provider is the active rule.

The practical consequence for a shared inventory: it now has **one cursor and one
rule set**, and the rule set belongs to the *active menu*. Switching screens is
"make that screen's menu active" — not "re-install rules on the state and hope no
other screen still reads them".

`createScreenPreset`'s default menu takes that one step further: its provider
installs **that screen's** `definition.quickMove` rules on the inventory for the
duration of the Shift-click and restores the previous rules afterwards. A shared
inventory built by `createSharedInventory` (which has no rules) therefore routes
correctly per screen without the host calling `setQuickMoveRules` at all; only a
host-owned menu or a direct `inventory.quickMove` call needs the rules installed.

## Menus: slots, pickers and the destroy slot

A menu is the DOM-free layer between a container and a screen. Vanilla separates
`Menu` (slots, click routing, quick-move) from `Screen` (layout, widgets);
ItemFrame used to blur that line, with quick-move rules on the state *and*
screens re-declaring them. `Menu` restores the split:

```ts
import { Menu } from '@itemframe/inventory';

const menu = new Menu({
  slots: [
    { id: 'main.0' },                          // bound to the inventory
    { id: 'catalogue.0', kind: 'picker' },     // fake, infinite item
    { id: 'destroy', kind: 'destroy' },        // throws the cursor away
  ],
  inventory,                                   // optional for picker-only menus
  cursor,                                      // defaults to inventory.cursor
  pickerItem: (slotId) => catalogue.get(slotId) ?? null,
  quickMove: (slotId) => 0,                    // defaults to inventory.quickMove
});
```

| `MenuOptions` field | Meaning |
|---|---|
| `slots` | `MenuSlot[]`: `{ id, kind?, role?, readOnly? }`, in screen order |
| `inventory` | container state for bound slots; omit for a catalogue-only menu |
| `cursor` | shared carried stack; defaults to `inventory.cursor`, else a new one |
| `pickerItem` | `(slotId) => ItemStack \| null`, read on every access so a host can re-filter without rebuilding |
| `quickMove` | initial `QuickMoveProvider`; defaults to delegating to `inventory.quickMove` |
| `pickerStackSize` | maximum stack a picker hands out; default `64` |

`MenuSlot.kind` is `'slot'` (default), `'picker'` or `'destroy'`:

- **`slot`** delegates to `inventory.click(slotId, { button, doubleClick })`.
- **`picker`** shows `pickerItem(slotId)` and hands out copies of it forever. The
  catalogue is never consumed.
- **`destroy`** shows nothing; clicking it throws away the carried stack.

`menu.get(slotId)` returns what the slot shows (the container stack or the picker
item), `menu.slot(slotId)` returns its metadata, and `menu.describe(slotId)`
returns `{ stack, description? }` for tooltips. The destroy slot describes itself
(`'destroy'`, localised by the UI) so its tooltip can stay visible while something
is carried.

### Picker click matrix

Clicks on a `picker` slot implement the vanilla creative mouse rules:

| Held cursor | Input | Result |
|---|---|---|
| empty | left / right click | take one |
| empty | middle click | take a full stack (`pickerStackSize`) |
| empty | shift + left click | take a full stack, no routing (`quickMove` on a picker) |
| same item | left click | add one (capped at `pickerStackSize`) |
| same item | right click | destroy one from the cursor |
| different item | left click | destroy the whole cursor stack |
| different item | right click | destroy one from the cursor |
| any | number key `1`–`9` over the slot | set that hotbar slot to a full stack of the picker item |

`menu.pick(slotId, count)` takes `count` items directly, and
`menu.swapWithHotbar(slotId, index)` handles the number-key case for both pickers
and bound slots.

### Destroy, drop and drag

| Method | Meaning |
|---|---|
| `click('destroy')` | `cursor.clear()`; no-op while nothing is carried |
| `destroyCursor()` | throw away the carried stack (Q with nothing hovered) |
| `dropSlot(slotId, all)` | drop from a slot (Q over it) |
| `dropCursor(all)` | drop one / all from the cursor |
| `beginDrag(button)` / `dragOver(slotId)` / `endDrag()` | forwarded to the container; `dragOver` ignores non-bound slots |

The drag passthrough is deliberately thin: a drag never starts on a picker or the
destroy slot, because there is no destination to paint into.

### Action events

`menu.events.on('action', (action) => ...)` reports every user action:

```ts
type MenuAction = {
  kind: 'click' | 'quick-move' | 'pick' | 'destroy' | 'drop' | 'swap-hotbar';
  slotId?: string;
  itemId?: string;
  count?: number;
};
```

This is the seam for sound effects and analytics: slot-change events do not say
*what the player did*, actions do. `SlotBinding` forwards them to
`onInteraction`, and presets like the creative inventory use them to report picks.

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
state.events.on('held:change', ({ held, previous, reason }) => {});
state.events.on('changed', ({ reason }) => {});
state.events.on('result:taken', ({ slotId, stack }) => {});

state.cursor.events.on('change', ({ stack }) => {});
menu.events.on('action', ({ kind, slotId, itemId, count }) => {});
```

Exactly one `changed` is emitted per public operation, and one `slot:change` per
mutated slot. Per-slot events fire before `changed`, so a listener that repaints
everything can ignore the granular ones if it prefers. A shared cursor emits its
own `change` for every write, including the ones performed through
`state.held = ...` and through another state.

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
Because `held` now lives on the cursor, two states sharing a cursor snapshot the
same carried stack.

## Disposal

```ts
state.dispose();
menu.dispose();
cursor.dispose();   // only if the scene owns it
```

`state.dispose()` drops the event emitter and rejects further mutations; the
cursor is disposed only when the state created it (a shared cursor belongs to the
scene). `menu.dispose()` only drops the menu's emitter — it owns neither the
container nor the cursor. Using a disposed `InventoryState` afterwards throws
rather than silently doing nothing, which turns a lifecycle bug into a visible
bug; the cursor and menu simply stop emitting.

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
