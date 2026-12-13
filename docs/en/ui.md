# The GUI system

`@itemframe/ui` renders a `ScreenDefinition` as DOM, binds pointer and keyboard
input to a `Menu` (or, for simple screens, straight to an `InventoryState`), and
owns everything that floats above a screen: the cursor mirror, tooltips, the
hold-to-ponder **Ponder** prompt, and step-through **instruction** dialogs. It
does not render item icons or read packs itself — those arrive through a small
`UiEnvironment` — so the same screen works with Canvas, CSS 3D, a static image or
a test double.

The layer split is the vanilla one: `@itemframe/inventory`'s `Menu` decides what a
click *means* (including picker and destroy slots), and this package decides what
it *looks like*. Slots are widgets, not inventory accessors; the floating layers
are document-wide singletons, not per-binding ones.

Screens are data; see [presets.md](presets.md) for the `ScreenDefinition`
vocabulary and the vanilla screens. This page covers composition and interaction:
one scaled unit for several screens, slot widgets, progress widgets, the shared
floating layers, fonts, the Ponder/instruction/modal widgets, UI text
localisation, and the CSS contract every visual value goes through.

## UiEnvironment

Every field has a safe default, so `new ScreenView({ definition })` works with
nothing but a `document`.

| Field | Meaning |
|---|---|
| `createIcon` | `IconFactory`, `(stack, { size?, context?, className? }) => IconHandle`; defaults to a text placeholder |
| `resolveImageUrl` | async `textureId => url \| null` for GUI backgrounds and sprites; defaults to no background |
| `locale` | translations for `translatable` components (titles, labels, tooltips) |
| `document` | document to create nodes in; defaults to the global one |
| `scale` | base GUI scale; multiplies every authored pixel, default `1` |
| `fonts` | `FontStack` used to segment text so each face gets its own shadow offset; defaults to `VANILLA_FONT_STACK` (see [Fonts](#fonts)) |
| `onDiagnostic` | `{ code, message } => void` for non-fatal problems (`ui/missing-background`, `ui/background-error`) |

## ScreenView

`ScreenView` turns a definition into an `el` whose scaled footprint is computed
by CSS from `--if-screen-w` / `--if-screen-h` and `--if-scale`, with the authored
176×166 grid in `gui` and every slot and widget positioned in GUI pixels. It
never mutates inventory state: `getStack` is read on every `refresh()`.

```ts
import { ScreenView } from '@itemframe/ui';
import { craftingTableScreen } from '@itemframe/presets';

const view = new ScreenView({
  definition: craftingTableScreen(),
  environment: { createIcon, resolveImageUrl, locale },
  getStack: (slotId) => inventory.get(slotId),
  scale: 2,                                  // defaults to environment.scale ?? 1
});
document.body.append(view.el);
view.setScale(3);
view.fitTo(container);                       // returns the scale used
```

A host that brings its own slot widgets (pickers, the destroy slot) supplies a
factory; the view calls it once per slot placement and keeps using the returned
widget on refresh:

```ts
import { DestroyItemSlotWidget, SlotWidget } from '@itemframe/ui';
import { Menu } from '@itemframe/inventory';

const menu = new Menu({ slots: definition.slots.map((slot) => ({ id: slot.id })), inventory });

const view = new ScreenView({
  definition,
  environment,
  getStack: (slotId) => menu.get(slotId),
  widgetFactory: (slot) =>
    slot.id === 'destroy'
      ? new DestroyItemSlotWidget({ id: slot.id, x: slot.x, y: slot.y, environment })
      : new SlotWidget({ id: slot.id, x: slot.x, y: slot.y, environment }),
  tooltipFor: (slot) => () => menu.describe(slot.id),
});
```

| Member | Meaning |
|---|---|
| `el` / `gui` | outer element sized `calc(--if-screen-w × --if-scale)` × `calc(--if-screen-h × --if-scale)`, and the authored `--if-screen-w × --if-screen-h` layer transformed by `--if-scale` |
| `definition` | the definition this view was built from |
| `slotElements` / `widgetElements` | `Map<id, HTMLElement>` for host-managed chrome |
| `currentScale` | effective scale |
| `setScale(scale)` | resize; ignores non-finite/non-positive values, keeps icons |
| `fitTo(container, maxScale = 4)` | fit both axes, clamped to `0.5 … maxScale`; returns the current scale for a zero-width container |
| `refresh()` | re-read every slot from `getStack` |
| `setStack(id, stack)` / `setHighlight(id \| null)` | paint one slot / hover |
| `setDisplayStack(id, stack, { ghost? })` | paint over a slot without touching its contents (`null` clears it); `ghost: true` adds the red `.if-ghost` wash — the recipe-book preview uses this |
| `clearDisplayStacks()` | drop every display override in the view |
| `widgetFor(slotId)` | the `SlotWidget` for a slot id (`undefined` for unknown ids) |
| `slotFromEvent(event)` | slot id under an event target |
| `placement(id)` / `widget(id)` | authored placement metadata / widget element |
| `setProgress(id, value)` / `progress(id)` | see below |
| `setIconFactory(factory)` | swap the icon backend without rebuilding the DOM |
| `dispose()` | remove `el` and dispose every icon |

`ScreenViewOptions` is `{ definition, environment?, getStack?, scale?,
widgetFactory?, tooltipFor? }`. `widgetFactory` must return a `SlotWidget` (or a
subclass); `tooltipFor` is the tooltip provider handed to the default widget, so a
host without a `SlotBinding` can still register
`view.widgetFor(id)?.tooltip()` with its own manager.

`SlotWidget` keeps the *displayed* item separate from the inventory: `setStack` is the real stack, while `setDisplayStack(stack, { ghost })` / `clearDisplayStack()` override what is painted (the override survives `refresh()` and `setStack`, so a binding repaint cannot wipe a ghost). `displayStack` and `isGhost` read the current state; the ghost adds `is-ghost` (`if-ghost`) plus `data-ghost="true"` and the stylesheet draws the red + white wash with a `::after` overlay that never intercepts clicks.

When `ScreenDefinition.title` is set, `ScreenView` draws it as an automatic window
title above the panel. Set `titleHidden: true` to skip that title: vanilla draws
the station name *inside* the GUI as a label widget (the "Crafting" / "合成" label
above the grid), so a definition that declares that label must not also have
`ScreenView` draw the name — that is how "合成" used to appear twice. All built-in
screens set `titleHidden` for exactly this reason, while keeping `title` for the
accessible name and for hosts that render their own header.

### Progress widgets

A `progress` widget is a cropped sprite bar — the furnace flame and cook arrow
are the built-in users. Vanilla clips these sprites instead of stretching them, so
the authored box always keeps its size and only the *visible slice* changes: the
stylesheet applies `clip-path: inset(...)` to the full sprite. The fill is still a
CSS variable, not a width/height written from JS: `setProgress` writes
`--if-progress` (`0…1`, unitless) and the widget carries `data-direction`.
`right` clips the sprite from the right (`inset(0 calc((1 - progress) * 100%) 0 0)`);
`up` reveals it from the bottom (`inset(calc((1 - progress) * 100%) 0 0 0)`), which
is the direction the furnace flame burns. Because clipping never rotates or scales
the bitmap, the flame no longer grows away from its box and the arrow never looks
stretched. Hosts that drive the variable themselves may keep setting
`--if-progress` on the widget element (`0…1`); the stylesheet rule consumes it.

```ts
import type { ScreenDefinition } from '@itemframe/ui';

const definition: ScreenDefinition = {
  id: 'mymod:kiln',
  size: [176, 166],
  slots: [],
  widgets: [
    { type: 'progress', id: 'kiln.lit', x: 56, y: 36, width: 14, height: 14,
      texture: 'minecraft:gui/sprites/container/furnace/lit_progress', direction: 'up' },
    { type: 'progress', id: 'kiln.cook', x: 79, y: 34, width: 24, height: 16,
      texture: 'minecraft:gui/sprites/container/furnace/burn_progress', direction: 'right' },
  ],
};

const view = new ScreenView({ definition, environment });
view.setProgress('kiln.lit', 0.5);   // bottom half of the flame sprite is visible
view.progress('kiln.cook');          // 0 (initial value; null for an unknown id)
```

| Field | Meaning |
|---|---|
| `id` | looks up the widget for `setProgress` / `progress` / `widget` |
| `x`, `y`, `width`, `height` | authored box; the sprite is drawn at this size and clipped |
| `texture` | sprite id resolved through `resolveImageUrl`; missing → `ui/missing-background` |
| `direction` | written to `data-direction`: `'up'` reveals the sprite from the bottom (the lower `progress × height` of it); `'right'` reveals it from the left (the left `progress × width`) |

`setProgress(id, value)` clamps: `value` is forced into `0…1` and a non-finite
value becomes `0`, so a host whose frame delta jumps several ticks still shows
full/empty rather than snapping back. An unknown id is a no-op. The value is
re-applied after the sprite texture loads, so a progress set during the first
frame is not lost. `progress(id)` returns the stored fraction, or `null` for an
unknown id. `createFurnacePreset` drives `furnace.lit` from
`burnTime / burnTotal` and `furnace.cook` from `cookProgress / cookTotal` on
every `tick`.

## Slot widgets

A slot is a widget before it is an inventory. The creative catalogue and the
destroy slot are *not* backed by container state at all, yet they must look and
behave like slots (hover highlight, tooltip, click). So `SlotWidget` owns the
presentation and the tooltip, and the DOM-free `Menu` decides what a click means.

```ts
import { SlotWidget, ItemPickerSlotWidget, DestroyItemSlotWidget } from '@itemframe/ui';

const slot = new SlotWidget({
  id: 'main.0',
  x: 8,
  y: 8,
  environment,
  tooltip: () => ({ stack: inventory.get('main.0') }),   // re-read on every hover
});
slot.setStack(inventory.get('main.0'));
slot.setHighlight(true);
slot.el.dataset.slot;            // 'main.0'
slot.tooltip();                  // SlotTooltip | null
```

| Member | Meaning |
|---|---|
| `options.id`, `x`, `y` | slot id (becomes `data-slot`) and authored GUI coordinates |
| `options.size` | icon box in GUI pixels, default `16` |
| `options.environment` | `UiEnvironment` (icon factory is required for real icons) |
| `options.tooltip` | `() => SlotTooltip \| null`, read on every hover |
| `options.ponderable` | `() => boolean`, read on hover and on keydown; default `true` (a slot opts *in* to pondering independently of the item registry) |
| `el` | the positioned element: icon, count label, hover highlight, `role="button"` |
| `setStack(stack)` / `setHighlight(on)` | repaint the icon and count / hover |
| `setTooltip(provider)` | replace the tooltip provider |
| `tooltip()` | current tooltip (falls back to the shown stack) |
| `ponderable()` / `setPonderable(provider)` | read / replace the ponderable predicate (e.g. disable pondering on a preview slot) |
| `setIconFactory(factory)` | swap the icon backend without rebuilding the slot |
| `dispose()` | stop painting and remove the element |

The subclass `ItemPickerSlotWidget` adds `setItem(stack)` / `getItemId()` for the
catalogue (the "fake item") case, and `DestroyItemSlotWidget` renders an empty slot
whose tooltip is the destroy description. Neither has a click handler: the screen
delegates pointer events to its menu, which is where the semantics live.

A slot created empty starts with a lightweight placeholder icon (the item id's
initials, or whatever the host factory returns for `null`). The first real stack
swaps it for an icon built from that stack by the host's `createIcon` factory;
later `setStack` calls reuse that icon. This is what lets a recycled scrolling grid
(the creative catalogue) show real item art instead of placeholders after its first
paint. The flag is internal to `SlotWidget`: a slot that never receives a stack
keeps whatever the factory drew for `null`, which is why the creative preset wraps
its environment so the destroy slot stays visually empty.

## Composing screens: GuiLayer

A vanilla page is rarely one screen: the crafting page puts the recipe book next
to the crafting table. Both have to share one scale so the textures line up and
one "GUI scale" setting moves everything. `GuiLayer` is that shared coordinate
system — several plain elements positioned in authored GUI pixels, scaled as a
unit.

```ts
import { createGuiLayer } from '@itemframe/ui';
import {
  createCraftingTablePreset,
  createFurnacePreset,
  createSharedInventory,
  craftingTableScreen,
  furnaceScreen,
} from '@itemframe/presets';

// One inventory for both screens: one cursor, and each preset menu routes
// shift-click with its own screen's rules.
const inventory = createSharedInventory([craftingTableScreen(), furnaceScreen('furnace')]);
const layer = createGuiLayer({ width: 352, height: 166, scale: 2 });
const environment = { createIcon, resolveImageUrl, locale };   // no `scale`!

// Screens inside a layer must be created at scale 1 (no environment.scale), and
// their bindings need to know the outer scale for the held item and tooltips.
const crafting = createCraftingTablePreset({
  inventory,
  environment,
  getScale: () => layer.scale,
  onInteraction: playClickSound,
});
const furnace = createFurnacePreset('furnace', {
  inventory,
  environment,
  getScale: () => layer.scale,
});

layer.add({ el: crafting.view.el, x: 0, y: 0 });
layer.add({ el: furnace.view.el, x: 176, y: 0 });
container.append(layer.el);
layer.fitTo(container);                      // returns the scale used
```

| Option / member | Meaning |
|---|---|
| `width`, `height` | authored size in GUI pixels; clamped to at least 1 |
| `scale` | initial scale, default `1` |
| `parts` | initial `{ el, x, y }[]` |
| `document` | document to create elements in |
| `el` | outer element; its footprint is computed by CSS as `calc(var(--if-layer-w) * var(--if-scale))` × `calc(var(--if-layer-h) * var(--if-scale))` |
| `layer` | inner authored layer, `var(--if-layer-w)` × `var(--if-layer-h)`, transformed by `--if-scale` |
| `scale` (getter) | current unified scale |
| `add({ el, x, y })` | position absolutely; re-adding the same element moves it |
| `remove(el)` | detach one part, keep the layer |
| `setScale(scale)` | scale every part as one unit; invalid values are ignored |
| `setSize(width, height)` | resize the authored composition area; invalid values are ignored |
| `fitTo(container, maxScale = 4)` | fit the authored box, clamped to `0.25 … maxScale` |
| `dispose()` | remove the outer element; parts are not disposed |

The layer writes `--if-layer-w`, `--if-layer-h` and `--if-scale` on its outer
element; the stylesheet derives both the scaled footprint and the inner
`transform: scale()`, so a layer occupies exactly the area it paints in normal
document flow. `setScale` only updates the variable.

`setSize(width, height)` exists for a composition that loses a part: opening a
recipe book next to the crafting table widens the layer, and closing it must shrink
the authored area back before the next `fitTo` call so the remaining screens are
centred as a group instead of staying off-centre in the old footprint. It writes
`--if-layer-w` / `--if-layer-h` only (the following `fitTo` uses the new size for
its fit calculation), so it never touches the scale of the parts.

Three rules make the composition behave like one GUI:

1. **Authored pixels everywhere.** Parts keep 176×166-style coordinates. The
   layer owns the only `scale()`, so adding a part never recomputes another; the
   outer footprint is computed by CSS from `--if-layer-w/h × --if-scale`, so the
   layer still participates in normal document flow.
2. **Screens at scale 1.** A `ScreenView` created at scale 3 inside a 2× layer
   would be 6×. Omit `scale` from the environment/preset options and let the
   layer scale `view.el`.
3. **Tell the binding the outer scale.** The held item and the tooltip are
   viewport-fixed, so `SlotBindingOptions.getScale` (forwarded from
   `ScreenPresetOptions.getScale`) feeds them `layer.scale`. Without it they
   stay at the view's own (1×) scale and look tiny.

A shared inventory keeps one cursor: the presets bind the same state and the
document-wide `CursorLayer` mirrors it once. Quick-move routing follows the active
**screen**: the presets' default `Menu` installs its screen's `definition.quickMove`
rules on the inventory only for the duration of a Shift-click, so a state built by
`createSharedInventory` (which has no rules) routes correctly without the host
doing anything. The result provider is still per state, so the host switches it
when the active container changes:

```ts
inventory.setResultProvider(furnace.resultProvider);
// closing the furnace: restore the crafting table's provider
inventory.setResultProvider(crafting.resultProvider);
```

A host that drives `inventory.quickMove` directly, or passes its own `Menu` via
`options.menu`, installs the rules itself with
`inventory.setQuickMoveRules(preset.quickMoveRules)` for the active screen.

See [presets.md](presets.md) for `createSharedInventory`, the borrowed-inventory
rules and `ScreenPreset.quickMoveRules` / `.resultProvider`.

## SlotBinding

`SlotBinding` is the only module that knows both DOM events and inventory
intents, and it keeps the rendered slots in sync.

```ts
import { SlotBinding } from '@itemframe/ui';

const binding = new SlotBinding({
  view,
  menu,                          // preferred: slots, pickers, destroy, quick-move
  getScale: () => layer.scale,   // optional; defaults to view.currentScale
  onInteraction: ({ slotId, kind }) => playClickSound(kind),
});
```

| Option | Meaning |
|---|---|
| `view` | the screen to bind |
| `menu` | the `Menu` that defines the slots and owns the click semantics; preferred over `inventory` |
| `inventory` | convenience: the binding builds a plain one-slot-per-definition menu over this state |
| `keyboard` | enable 1–9, F, Q shortcuts; default `true` |
| `ponder` | shared `PonderPrompt`; enables the hover prompt and the hold-to-ponder bar (see [Ponder](#ponder-ponderregistry--ponderprompt)) |
| `onInteraction` | called after every user action with `{ slotId?, kind }` (forwarded from `menu.events.action`) |
| `getScale` | effective GUI scale for the floating layers; default `() => view.currentScale` |

The binding owns no floating layers: it registers each slot element with the
document's `TooltipManager` (provider `() => menu.describe(slotId)`), attaches to
the document's ref-counted `CursorLayer` with `menu.cursor`, and forwards
`menu.events.on('action')` to `onInteraction`. Disposing the binding unregisters
those — the shared layers survive other screens.

| Input | Intent |
|---|---|
| left click | `menu.click(slot, { button: 'left' })` |
| right click | `menu.click(slot, { button: 'right' })` |
| middle click | `menu.click(slot, { middle: true })` |
| shift + left click | `menu.quickMove(slot)` |
| double click (within 320 ms) | `menu.click(slot, { doubleClick: true })` |
| press + drag | `menu.beginDrag` → `dragOver` → `endDrag` |
| `1`–`9` over a slot | `menu.swapWithHotbar(slot, n - 1)` |
| `F` over a slot | `menu.swapOffhand(slot)` |
| `Q` / `Ctrl+Q` | `menu.dropSlot(slot, all)` when hovered, else `menu.dropCursor(all)` |
| hold `W` over a ponderable, registered item | `ponder.start(item.id, slotId)`; the release/leave is `ponder.stop()` |

Keyboard handling is attached to **both** `view.el` and the owning document. The
document listener reacts when the pointer hovers one of this screen's slots, so
`W`/`Q`/`F`/number keys work straight after page load without clicking the GUI
first; a focused view keeps working for keyboard-only use. Keystrokes whose target
is a form field (`input`, `textarea`, `select`, `contenteditable`) are ignored, so
typing into a search box never starts a ponder. When two inventories are mounted,
only the hovered (or focused) screen responds, which keeps `Q` unambiguous. `bindSlots(options)` creates a binding and
returns `{ binding, dispose }`.

With a `ponder` prompt attached, the binding owns the key state and the
`TooltipManager` owns the drawing:

1. Hovering a slot calls `ponder.lineFor(item.id)` **only when** the slot's
   `ponderable()` is true and the item is registered; the resulting "Hold [W] to
   ponder" line is set as a tooltip extra line (`TooltipManager.setPrompt`).
2. Pressing `W` over that slot starts the prompt (keydown; `event.repeat` is
   ignored), which emits `start` and hides the prompt line.
3. While the hold fills, `progress` events replace the line with the segmented
   bar in the same tooltip (`TooltipManager.setHold`). The bar accelerates: the
   prompt runs `HoldPonder` with a quadratic `curve` (`raw²`, the original page's
   hold loop), so half the hold time is a quarter of the bar. The tooltip frame
   switches to `data-accent="true"` and the border colour follows the original
   ramp — dark purple `rgb(45, 10, 99)` → blue `rgb(63, 132, 255)` for the first
   72% of the bar, then blue → white — computed by `ponderAccentColor(progress)`
   and written into `--if-ponder-accent` every frame.
4. Completing only emits `registry.events.emit('complete', { itemId, slotId? })`;
   the binding clears the bar and prompt line, and the host decides what happens
   (open a link, a dialog, nothing). Completing **resets the bar at once**: the
   next hold starts from zero instead of resuming a hidden fill. Releasing early
   does not restore the prompt line immediately: the bar keeps decaying in place
   (linearly), forwarding progress events, and `drained` fires when it reaches
   zero — that is when the "hold to ponder" line comes back. **Any slot change
   resets the gesture**: hovering another slot, picking the stack up, placing it
   back, clicking, or an inventory change clears the bar and re-syncs the prompt,
   so a half-decayed bar can never survive next to the restored prompt line.
   Leaving the view resets too; Escape hides the tooltip.

## Floating layers

The held item and the tooltip live above the GUI, which means they must be
document-wide singletons: one binding per screen would otherwise create one held
layer per screen. `CursorLayer` and `TooltipManager` own those singletons and
ref-count their clients.

### The held-item layer (`CursorLayer`)

`CursorLayer` owns the single `.if-held-layer` element for a document and mirrors
whichever `Cursor` is active. `CursorLayer.for(document)` returns the shared
instance; `attach(cursor, iconFactory)` claims it (ref-counted) and returns a
disposable:

```ts
import { CursorLayer } from '@itemframe/ui';

const layer = CursorLayer.for(document);
const attachment = layer.attach(menu.cursor, environment.createIcon);

layer.move(event.clientX, event.clientY);
layer.setScale(2);
layer.currentScale;         // 2
layer.visible;              // true while something is carried

attachment.dispose();       // release this binding's claim
```

| Member | Meaning |
|---|---|
| `for(doc)` | the shared layer for a document (created on first use) |
| `attach(cursor, factory)` | mirror `cursor`; ref-counted, so several bindings can share one cursor; returns `{ dispose() }` |
| `move(x, y)` | follow the pointer, in viewport pixels |
| `setScale(scale)` | match the GUI scale the cursor belongs to |
| `currentScale` | the current scale |
| `visible` | `true` while something is carried |
| `dispose()` | remove the element; the next `for()` builds a fresh one |

The layer is fixed-position on `document.body`, not inside the screen, so it can
follow the pointer past the GUI; it carries the `if-root` class so it inherits the
palette variables outside any screen root; it shows its count in `if-held-count`
when `count > 1` (vanilla hides `1`); and the count element is a permanent child,
so a host without an icon renderer still reports the carried amount.

Position and scale are variables (`--if-held-x`, `--if-held-y`,
`--if-held-scale`): `move()` and `setScale()` only write those and the stylesheet
applies `translate(...) scale(...)`. Visibility is the `data-visible` attribute —
`data-visible="false"` is hidden by a CSS rule, not by an inline `display: none`.

The bug this removes is concrete: the old per-inventory implementation created one
layer per binding, so opening a furnace overlay and then picking something up
produced two `.if-held-layer` elements — the same stack painted twice. There is
now exactly one layer per document, and a second binding attaches to the same
cursor rather than adding a second mirror.

### Search field

`SearchInput` is the reusable single-line search box both presets use. An `<input>`
cannot draw Minecraft's split text shadow (ASCII glyphs take a 1px shadow, Unifont
0.5px), so the widget keeps the real input for focus/caret/selection but makes its
text transparent and paints a mirror layer above it:

```ts
const search = new SearchInput({
  document, fonts: environment.fonts,
  className: presetClass('search'),   // positioned BEM class, applied to the wrapper
  x: 25, y: 13, width: 81, height: 14, // authored box → --if-x/y/w/h
  placeholder: 'Search...',
  onInput: (value) => model.setQuery(value),
  onEscape: () => model.setQuery(''),
});
book.append(search.field);
```

- `field` is the wrapper to position (border, padding and background live there);
  `el` is the input, `value` reads/writes it, `focus()/blur()/setVisible()` are
  forwarded, and `dispose()` removes the field and the document-level measurer.
- The mirror re-renders on every keystroke (`.if-search-mirror`, muted
  `.if-search-mirror-placeholder` while empty) with one span per font run
  (`.if-search-run-ascii` / `.if-search-run-unicode`); the stylesheet owns the shadow
  widths, so a host theme can restyle them.
- Horizontal scrolling is mirrored: a hidden `.if-search-measure` node (created on
  demand, appended to `document.body` so its width is in unscaled CSS pixels) measures
  the prefix and `scrollLeft` is kept in sync with the painted text.

### Tooltips (`TooltipManager`)

`TooltipManager` is the widget-facing layer over `TooltipController`: one tooltip
per document, a registration per element, and a provider re-read on every hover so
a slot can change its description without re-registering.

```ts
import { TooltipManager } from '@itemframe/ui';

const tooltips = TooltipManager.for(document, locale, environment);
const registration = tooltips.register(slotEl, () => menu.describe('destroy'), {
  scale: () => layer.scale,     // read on every hover, not cached at registration
});

tooltips.setScale(2);       // match the GUI scale
tooltips.hide();            // e.g. on Escape
registration.dispose();     // unregister
```

| Member | Meaning |
|---|---|
| `for(document, locale?, environment?)` | the shared instance for a document; the first call's `locale`/`environment` (fonts) win, later calls return it |
| `register(el, provider, { scale? })` | hover/focus registration; `scale` is a `() => number` read on every hover so the tooltip uses the **owning screen's** current scale; returns `{ dispose() }`, because widgets come and go as tabs change |
| `unregister(el)` | drop a registration (idempotent) |
| `setScale(scale)` | scale the tooltip with the active GUI |
| `setCarrying(carrying)` | tell the manager a stack is on the cursor, so item tooltips hide while slot descriptions stay |
| `setPrompt(line \| null)` | set the single widget-contributed prompt line for the hovered slot (the Ponder line) |
| `setHold(segments \| null, accent?)` | draw the segmented hold bar (and switch the frame to the accent colour) or clear it |
| `hide()` | hide immediately |
| `dispose()` | forget every registration, dispose the controller and the element |

A registration's provider returns `SlotTooltip` (`{ stack, description? }`). Two
shapes follow from that:

- **With a stack**, the manager draws the item tooltip and appends the widget's
description as a dim hint line below it, so the destroy slot keeps explaining
itself **while the player carries an item** — a plain per-stack tooltip would
otherwise hide it.
- **Without a stack** (a creative tab, a recipe-book button, the destroy slot
itself) the description is the tooltip's **title**: white, like any other title,
not a gray line under an empty item name. `TooltipController.showContent(title,
lines)` is the same call, and an empty title row is omitted so a prompt-only
standalone tooltip stays one line tall.
Descriptions are localisation keys when the locale knows them; the built-in
destroy description uses vanilla's `inventory.binSlot` key and its localized
wording (`Destroy Item` / `摧毁物品`). Because there is one controller, hovering a
second slot reuses the same element instead of stacking a second tooltip; widgets
register on creation and unregister on disposal so a stale element cannot keep a
tooltip alive.

The scale is read from the registration at hover time, not cached when the widget
was created: a page with several screens at different scales shares one tooltip,
and hovering a slot after closing a zoomed overlay must not keep the overlay's
scale. `SlotBinding` passes `{ scale: () => this.scale() }`, which follows
`SlotBindingOptions.getScale` (the `GuiLayer`'s scale for presets placed inside a
layer).

A registration is hover- **and focus**-driven, and hover wins while the pointer is
on the widget: pressing a button (which also focuses it) must not move or hide the
tooltip, and a click that moves focus elsewhere (the search tab focuses its input)
leaves the hover tooltip in place. Only a **keyboard** focus (`:focus-visible`)
takes the tooltip over: it anchors at the element box, survives the pointer
leaving, and hides when focus moves again. When the hovered element's content changes without
the pointer moving (the craftable-only button flipping its label, a rotating recipe
slot), call `tooltips.refresh()`: it re-reads the provider and repaints in place.

After a click the binding re-reads the hovered slot (`afterChange` → `refresh()`), so
picking a stack up hides item tooltips while the cursor carries it and placing it
back **restores the tooltip and its ponder prompt without moving the mouse**.

`TooltipController.move` offsets the box by a 12px margin from the anchor and flips
it left/up when it would leave the viewport, so the pointer never sits under the
text.

A host can mount several screens on one document (a crafting page plus overlays)
and pass the same `PonderPrompt` to each; the bindings then share one gesture.
Every binding therefore tracks whether it *owns* the current gesture: only the
owner reacts to `progress`/`drained`/`reset`/`complete`, so an idle screen cannot
clear the prompt line the active one restores. Unrelated inventory changes (a
ticking furnace in the background) only re-read the prompt on the screen whose
pointer is over a slot.

The Ponder prompt is one of those widget-contributed lines: `setPrompt` publishes
it and `setHold` swaps it for the hold bar, so both appear in the same box as the
item tooltip. Extra lines are part of the controller's content key, which means a
prompt that changes while the same stack is hovered re-renders exactly once instead
of accumulating duplicate lines.

## TooltipController

One controller per document: a single element that is moved and refilled rather
than one tooltip per slot. Content order mirrors vanilla: custom name or item
name, the optional id/count line, durability, lore, then host-provided extra
lines. The id/count line is **off by default** (real tooltips show the name, not
`minecraft:black_dye`); pass `showItemId: true` to add it.

```ts
import { TooltipController, HoldPonder } from '@itemframe/ui';

const tooltip = new TooltipController({ locale, showItemId: false });

const hold = new HoldPonder(recipeButton, { holdMs: 1000, segments: 40 });
hold.events.on('progress', ({ segments }) => tooltip.setHold(segments));
hold.events.on('complete', () => openExplanation());
hold.events.on('interrupt', () => tooltip.setHold(null));

tooltip.show(stack, { x: event.clientX, y: event.clientY });
tooltip.setScale(2);                 // match the GUI's scale
tooltip.setHold(null);               // clear the bar
tooltip.hide();
```

| Member | Meaning |
|---|---|
| `show(stack, { x, y })` | render and place; idempotent for the same content, so `pointermove` stays cheap |
| `showContent(title, lines, { x, y })` | arbitrary components (search results, ponder text) |
| `move({ x, y })` / `hide()` / `isVisible` | reposition / hide / query |
| `setScale(scale)` | scale the whole tooltip; non-finite/`<= 0` becomes `1` |
| `setHold(segments \| null)` | draw one cell per segment under the content, or remove the bar |
| `setAccent(on)` | switch the frame to the Ponder accent colour (`data-accent="true"` on the element) |
| `dispose()` | remove the element |

Constructor options (`TooltipOptions`):

| Option | Meaning |
|---|---|
| `locale` | translations for item names and `translatable` content |
| `fonts` | `FontStack` for tooltip text; defaults to the vanilla pair (see [Fonts](#fonts)) |
| `iconFactory` | renders item icons inline when `showIcons` is set |
| `extraLines` | `(stack) => TextComponent[]` appended to every tooltip (host content such as a wiki note) |
| `maxWidth` | maximum width in CSS pixels, default `240` |
| `showIcons` | draw item icons inline at 16 px each |
| `showItemId` | draw the raw `id` / `id × count` line under the name; default `false` |

`setScale` exists because vanilla draws tooltips in GUI space: at 4× the text
really is four times bigger, and a fixed 10 px label next to 64 px slot icons
reads as a bug. `SlotBinding` calls it on hover from the effective scale. The
controller writes `--if-tooltip-x` / `--if-tooltip-y` / `--if-tooltip-scale` to a
fixed-position element; `move()` and `setScale()` never write `left`/`top`/
`transform` themselves, so a host can shift or rescale the tooltip with one rule.
Visibility is `data-visible` (`"false"` hides it), again not an inline `display`
declaration.

`setHold` takes a `HoldPonderSegment[]` — `{ index, filled }` entries, as
`HoldPonder` reports them — and paints a flex row of cells; a filled segment gets
the `if-tooltip-hold-cell-filled` class, which the stylesheet uses for the lit
colour. It is on the tooltip rather than a separate element because it has to
follow the same anchor as the text; the host decides whether to show it at all.
`setAccent(true)` sets `data-accent="true"` on the tooltip element and the
stylesheet paints the frame with `--if-ponder-accent` (default `#b06cff`), so a
theme can recolour the Ponder state by declaring that variable.

The tooltip and the held layer are appended to `document.body`, outside any
screen root. Their palette variables therefore come from the `:root` copy of the
`--if-*` set (and the `if-root` class they carry), which is why the tooltip has a
background even when there is no `.if-screen` ancestor to inherit from.

## HoldPonder

`HoldPonder` is the press-and-hold gesture from Create's ponder overlay, made
testable: rest the pointer on a target for one second, track a 40-segment bar
filling, and let it decay if released early. It is the low-level primitive;
[`PonderPrompt`](#ponder-ponderregistry--ponderprompt) is the ready-made
hover → hold → complete integration that most hosts should use instead of wiring
`HoldPonder` themselves.

```ts
import { HoldPonder } from '@itemframe/ui';

const hold = new HoldPonder(element, { holdMs: 1000, decayMs: 2000, segments: 40 });
hold.events.on('start', ({ segments }) => console.log(segments, 'segments'));
hold.events.on('progress', ({ value, segments }) => {});
hold.events.on('complete', () => {});
hold.events.on('interrupt', ({ value }) => {});

hold.begin();      // programmatic press (touch long-press, tests)
hold.release();    // start decaying from the current value
hold.progress;     // 0..1
hold.segments;     // [{ index: 1, filled: true }, ...]
hold.dispose();
```

| Option | Default | Meaning |
|---|---|---|
| `holdMs` | `1000` | resting time to fill the bar |
| `decayMs` | `2000` | time for a released bar to drain |
| `segments` | `40` | number of reported segments |
| `onProgress` | none | shortcut for the `progress` event |
| `document` | global | document whose `requestAnimationFrame`/`performance` drive the clock |

Events: `start({ segments })`, `progress({ value, segments })`,
`complete({})` once per full fill, and `interrupt({ value })` when released
before it filled. A `pointerdown` with the primary button starts the gesture;
`pointerup`, `pointerleave` and `pointercancel` release it. The class reports
progress instead of drawing it — feed `segments` to a tooltip with `setHold`, or
render your own bar. It does not capture the pointer, so a click listener on the
same element still works (click = act, hold = explain). The loop keeps running
after completion until the bar drains; `dispose()` cancels the pending frame.

## Ponder (`PonderRegistry` + `PonderPrompt`)

Ponder is the **tooltip** feature from Create: hovering an item whose scene is
registered shows "Hold [W] to ponder", and holding `W` fills a segmented bar in
the same tooltip. Completing the hold does **not** open a window by itself — it
emits an event, and the host decides what to do (open a link, show a dialog,
nothing). The step-through explanation dialog is a different feature — see
[InstructionPlayer](#instructionplayer).

Two things gate the prompt, exactly as the game does:

- the **slot** must be ponderable (`SlotWidget` carries a `ponderable` provider),
  so a wiki can leave a preview slot non-ponderable even when the item has a scene;
- the **item** must be registered in a `PonderRegistry`.

```ts
import { PonderPrompt, PonderRegistry, SlotBinding } from '@itemframe/ui';

const registry = new PonderRegistry();
registry.register('minecraft:chest', { title: 'Chest', /* … */ });  // payload is opaque
registry.events.on('complete', ({ itemId, slotId }) => openScene(itemId, slotId));

const ponder = new PonderPrompt({ registry, keyLabel: 'W', holdMs: 1000, locale });
const binding = new SlotBinding({ view, menu, ponder });
```

### PonderRegistry

| Member | Meaning |
|---|---|
| `register(itemId, scene?)` | register (or replace) the opaque scene payload for an item; returns a `Disposable` |
| `has(itemId)` / `scene(itemId)` | whether the item can be pondered / the registered payload |
| `clear()` | drop every registration |
| `events.on('complete', { itemId, slotId? })` | the only outcome: a hold finished |
| `dispose()` | clear and drop the emitter |

The library never interprets `PonderSceneData` (it is `unknown`): a host can store
a URL, a JSON animation or its own class instance.

### PonderPrompt

`PonderPrompt` owns one hover → hold → complete lifecycle. A binding creates one
from the shared registry and forwards input; the prompt itself only speaks
through events, so it never decides how a scene is shown.

| Option | Default | Meaning |
|---|---|---|
| `registry` | — | the `PonderRegistry` this prompt prompts for (required) |
| `keyLabel` | `'W'` | key printed in the prompt line |
| `holdMs` | `1000` | how long the key must be held to complete |
| `segments` | `40` | cells drawn in the bar |
| `locale` | none | picks the English/Chinese fallback for "Hold [%s] to ponder" |
| `document` | global | document whose clock drives the hold |

| Member / event | Meaning |
|---|---|
| `lineFor(itemId)` | `TextComponent` for the prompt line, or `null` when the item is not registered |
| `start(itemId, slotId?)` | begin holding; `false` when there is nothing to ponder or a hold is already running |
| `stop()` | release the hold (cancel; a bar that already filled completes first) |
| `active` | `true` while the key is held |
| `events` `start` / `progress` / `cancel` | `{ itemId }`, `{ itemId, value, segments }`, `{ itemId }` |
| `dispose()` | stop the hold and drop every listener |

The `SlotBinding` integration is described under [SlotBinding](#slotbinding); the
short version is that the hovered slot's `ponderable()` and the registry both need
to say yes, the prompt line becomes the hold bar while `W` is down, and the
tooltip frame switches to `--if-ponder-accent` via `data-accent="true"`. The bar
itself is drawn by the tooltip controller, so a host that does not use
`SlotBinding` can wire `lineFor` / `start` / `stop` and feed the progress events
to `TooltipController.setHold` / `setAccent` instead.

## InstructionPlayer

An instruction is an **in-game tutorial overlay**: a small modal that steps through
an animated explanation, one scene at a time. It is not the Create ponder UI, and
the recipe book no longer opens one — the host opens it explicitly, for example
from a "how does this machine work" link. The module was called `ponder.ts` before
commit `c82b046`; its exports were renamed to `Instruction*` to keep the two
features apart.

```ts
import { createInstructionScene, instruction } from '@itemframe/ui';

const scene = createInstructionScene({
  id: 'mymod:kiln',
  title: { text: 'Kiln' },
  inputs: [{ id: 'minecraft:iron_ore', count: 1 }],
  output: { id: 'minecraft:iron_ingot', count: 1 },
  station: { id: 'mymod:kiln', count: 1 },
});

const player = instruction(scene, { environment, scale: 2 });
player.events.on('complete', () => openStationScreen());
player.events.on('interrupt', ({ index }) => {});
```

| Export / option | Meaning |
|---|---|
| `InstructionScene` | `{ id, title, subtitle?, steps }`; a scene is a title plus ordered `InstructionStep`s |
| `InstructionStep` | `{ text, items?, duration? }` — text, optional item "actors", optional auto-advance delay in ticks (50 ms) |
| `InstructionPlayerOptions` | `{ scene, environment?, onClose?, startStep?, scale? }` |
| `InstructionPlayer` | the player: `open()`, `next()`, `previous()`, `setStep(index)`, `close()`, `events`, `scene`, `dispose()` |
| `instruction(scene, options?)` | build a player and open it in one call |
| `createInstructionScene({ id, title, inputs, output, station?, extraSteps? })` | derive the standard collect → use at the workstation → result steps |

Events are `start` (`{ sceneId, stepCount }`), `step` (`{ sceneId, index, count }`),
`complete` (`{ sceneId }`) and `interrupt` (`{ sceneId, index }`). Auto-advance
uses `step.duration` ticks and is disabled for single-step scenes and under
`prefers-reduced-motion`; the player can always use the `<` / `>` / `Done`
buttons. A scene counts as **complete** when the last step was visited, even if
the player then clicks "Done"; closing earlier is an **interrupt** carrying the
current step index. `createInstructionScene` emits the `itemframe.instruction.*`
translation keys (`collect`, `craft`, `result`) with English fallbacks.

## UI text (i18n)

Library-owned strings are not hard-coded: the recipe book's filter/pager/chrome
and the Ponder prompt come from a small table with English and Simplified Chinese
fallbacks, resolved per locale.

```ts
import { UI_TEXT, uiText } from '@itemframe/ui';

uiText(locale, UI_TEXT.ponderHold, ['W']);
// { translate: 'ponder.ui.hold_to_ponder', with: ['W'],
//   fallback: 'Hold [W] to ponder' }   or   '按 [W] 开始思索' for zh_*
```

`UiTextSpec` is `{ key, en, zh }`, and `UI_TEXT` contains the library's own keys:

| Entry | Key | English fallback |
|---|---|---|
| `ponderHold` | `ponder.ui.hold_to_ponder` | `Hold [%s] to ponder` |
| `recipeBookFilterOn` / `Off` | `itemframe.recipe_book.filter_on` / `filter_off` | `Showing craftable recipes only` / `Showing every recipe` |
| `recipeBookPrevious` / `Next` | `itemframe.recipe_book.previous_page` / `next_page` | `Previous page` / `Next page` |
| `destroyItem` | `inventory.binSlot` (vanilla's destroy-slot key) | `Destroy Item` (zh: `摧毁物品`) |

`uiText(locale, spec, values)` returns a `translate` component carrying the key,
the `%s` substitutions and the language-appropriate fallback. Resolution order is
**pack translation first**, then the language fallback (`zh_*` → Chinese, anything
else → English). To override a string, define its key in the pack's lang file — no
code change is needed — or call `uiText` with your own `{ key, en, zh }` specs for
host-only copy. The Ponder prompt and the recipe-book chrome are rendered through
`textElement` / `plainTextOf`, so a pack key wins there; the destroy-slot tooltip
description is currently flattened straight from the built-in fallback.

The recipe book's own chrome adds `itemframe.recipe_book.*` specs (title, search
placeholder/label, the multi-recipe count line) plus the vanilla
`gui.recipebook.moreRecipes` hint, and its tab labels use the
`itemframe.recipe_book.category.*` keys, so the whole panel is translatable. The
multi-recipe tooltip is two lore lines on the synthetic display stack: gray
`itemframe.recipe_book.recipe_count` (`共 X 个配方`) above white
`gui.recipebook.moreRecipes`; a single-recipe result adds neither.

## Modal

`Modal` is the centred dialog behind instruction scenes and any host-owned detail
view. Only one modal is tracked per document, so opening a second closes the
first instead of stacking backdrops; a backdrop click closes it unless
`dismissable: false` (Escape always closes it), and focus is restored to the
previously active element.

```ts
import { Modal } from '@itemframe/ui';

const modal = new Modal({
  title: { text: 'Recipe' },
  content: () => buildRecipePanel(),   // or an HTMLElement
  scale: 2,                            // panel only; the backdrop covers the viewport
  dismissable: true,
  onClose: () => {},
});
modal.close();
```

| Option | Meaning |
|---|---|
| `title` | `TextComponent` shown in the modal header |
| `content` | an element, or a factory called during construction |
| `onClose` | called by `close()` |
| `dismissable` | backdrop click closes; default `true` |
| `scale` | writes `--if-modal-scale`; the stylesheet applies `transform: scale()` to the panel, default `1`; the backdrop always covers the viewport |
| `environment` | document and locale |

`close()` is idempotent and does not depend on a global `HTMLElement`: focus is
restored through a duck-typed `focus()` call, so closing a modal works in a DOM
shim (and in tests) that defines elements but no `HTMLElement` constructor.

## Fonts

A Minecraft string is not drawn by a single font. ASCII goes through the bitmap
sheet, which is rasterised at one GUI pixel per glyph pixel and therefore gets
vanilla's fixed one-pixel shadow; everything the sheet lacks — CJK, most of
Unicode — falls through to Unifont, which is rasterised at **half** a GUI pixel
per glyph pixel, so the same one-font-pixel shadow offset is only `0.5` GUI
pixels. A single CSS `text-shadow` on the whole string cannot express that.

`FontSpec` + `FontStack` model the choice, and text is segmented into same-font
runs. The JS layer only groups the text: each span carries
`data-font="ascii"|"unicode"`, and the stylesheet owns the face and its shadow
offset (`itemframe.css`):

```ts
import { VANILLA_FONT_STACK, resolveFont, segmentByFont, type FontStack } from '@itemframe/ui';

const fonts: FontStack = {
  fonts: [
    {
      id: 'ascii',
      family: 'var(--if-font)',
      matches: (codePoint) => codePoint < 0x80,
      shadow: 1,
    },
    // No `matches` means "everything above": the fallback face.
    { id: 'unicode', family: 'var(--if-font-unicode)', shadow: 0.5 },
  ],
};

segmentByFont(fonts, 'TNT矿车');
// [ { font: ascii, text: 'TNT' }, { font: unicode, text: '矿车' } ]
resolveFont(fonts, 0x77ff);  // unicode ('矿')
```

| Type / export | Meaning |
|---|---|
| `FontSpec` | `{ id, family, matches?, shadow?, scale? }`: a CSS family list that claims code points and owns their shadow offset (and optional extra glyph scale) |
| `FontStack` | `{ fonts, fallback? }`: ordered specs, first match wins; `fallback` (or the last spec) covers unclaimed code points |
| `VANILLA_FONT_STACK` | the default pair: bitmap ASCII at a 1 px shadow, Unifont at 0.5 px |
| `resolveFont(stack, codePoint)` | the spec that renders one code point; throws `RangeError` if the stack is empty |
| `segmentByFont(stack, text)` | ordered `{ font, text }` runs; iterates by code point, so astral characters are never split |

`UiEnvironment.fonts` feeds every renderer the view owns (titles, labels, widget
text), and `TextRenderOptions.fonts` does the same for
`textElement(component, { fonts })` / `textToFragment(component, { fonts })`.
`TooltipOptions.fonts` does it for tooltips. Omitting `fonts` anywhere uses
`VANILLA_FONT_STACK`, so a host gets the split-shadow behaviour by upgrading
without configuring anything.

The two built-in ids are styled **entirely by CSS**, so nothing is written inline:

```css
.if-text[data-font="ascii"]   { font-family: var(--if-font); text-shadow: 1px 1px var(--if-shadow); }
.if-text[data-font="unicode"] { font-family: var(--if-font-unicode); text-shadow: 0.5px 0.5px var(--if-shadow); }
```

A host rethemes the faces through `--if-font`, `--if-font-unicode` and
`--if-shadow` (or by overriding the rules), and `text-plain` still suppresses the
shadow through CSS. Custom `FontStack` entries — ids other than `ascii`/
`unicode` — keep their inline `font-family`/`text-shadow`/`font-size`, because
their values are runtime objects the stylesheet cannot know. Every emitted span
carries `data-font="<id>"` as the stable hook for tests and host styling.

## Loading the stylesheet

The screen and widget rules are static CSS files, not template strings assembled
at runtime:

| File | Contents |
|---|---|
| `@itemframe/render/style.css` (built to `dist/icons.css`) | icon boxes and the CSS 3D faces; needed by any page that renders icons |
| `@itemframe/ui/style.css` (built to `dist/itemframe.css`) | every `@itemframe/ui` rule: screens, slots, layers, tooltips, modals, the palette |
| `@itemframe/presets/style.css` (built to `dist/presets.css`) | the creative inventory and recipe book chrome, on top of the UI sheet |

`import '@itemframe/ui/style.css'` — plus `@itemframe/render/style.css` for the
icons drawn inside slots and `@itemframe/presets/style.css` when those panels are
mounted — is the bundler path: each package's `exports` map resolves
`./style.css` to the built file. A host serving native ESM links the same files,
because a module script cannot `import` CSS:

```html
<link rel="stylesheet" href="/node_modules/@itemframe/render/dist/icons.css" />
<link rel="stylesheet" href="/node_modules/@itemframe/ui/dist/itemframe.css" />
<link rel="stylesheet" href="/node_modules/@itemframe/presets/dist/presets.css" />
```

A host that fetches or embeds the text attaches it with
`injectStylesheet(doc, cssText, key?)`, which appends one
`<style data-itemframe-styles="key">` per document and is idempotent;
`removeStylesheet(doc, key?)` detaches it again (tests, hot reload, tear-down).

Three properties come from shipping the UI CSS as real files. The browser caches
the stylesheet once instead of re-running JavaScript that assembles it; the CSS is
authored once, with no runtime template assembly; and a host overrides it through
the ordinary cascade, because the rules live in `@layer itemframe` (see below).
The packages export no CSS text: the files are the source of truth.

## Styling: the CSS contract

The static stylesheets — `@itemframe/ui/style.css`, `@itemframe/render/style.css`
for the icons, and `@itemframe/presets/style.css` for the presets — are the single
place visual rules live. For everything a page is expected to restyle — position,
size, scale, backgrounds, visibility — the runtime writes no inline
*declarations*: it writes
**custom properties** for values only it knows (authored coordinates, a resolved
sprite URL, the GUI scale, a progress fraction) and **classes / data attributes**
for state. The stylesheet reads those values:

| Runtime writes | Stylesheet owns |
|---|---|
| `style.setProperty('--if-x', '8px')` | `left: var(--if-x, 0px)` |
| `style.setProperty('--if-texture', 'url("…")')` | `background-image: var(--if-texture, none)` |
| `element.dataset.visible = 'false'` | `[data-visible="false"] { display: none }` |
| `element.classList.toggle('is-hover', on)` | `.is-hover > … { display: block }` |

The stylesheet lives in `@layer itemframe` and every class carries the fixed
`if-` prefix. The prefix is written into the static selectors, so it is part of
the package contract rather than a runtime setting: `getClassPrefix()` returns the
constant `'if-'` (`DEFAULT_CLASS_PREFIX` and `cls()` use the same constant), while
`setClassPrefix` was removed. A host that needs a different selector namespace
must post-process `itemframe.css` at build time. Because unlayered host CSS
outranks every layered rule, a page can override any of it without specificity
games and without `!important` — that is the override story below.

### The variables

Every value that varies at runtime is a custom property. The core set:

| Variable | Written by | Read as |
|---|---|---|
| `--if-x`, `--if-y` | `SlotWidget`, `ScreenView` widgets, `GuiLayer.add`, preset chrome | authored `left`/`top` in GUI pixels |
| `--if-w`, `--if-h` | slot/widget/part code, preset chrome | authored width/height; also the crop box of a `background-size` |
| `--if-screen-w`, `--if-screen-h` | `ScreenView` from `ScreenDefinition.size` (default `176`/`166`) | the `.if-screen` footprint and the `.if-gui` box |
| `--if-scale` | `ScreenView`, `GuiLayer`, `Modal`, the creative and recipe-book presets | the single transform multiplier; also the factor in the `.if-screen`/`.if-layer` footprint |
| `--if-texture` | screen background, image/progress widgets, preset chrome | sprite URL for a background, slot, tab or button |
| `--if-texture-size` | `ScreenView` from `ScreenDefinition.textureSize`, or measured from the loaded image; presets default to `256px 256px` | size of the source sheet before cropping |
| `--if-progress` | `ScreenView.setProgress` | visible fraction `0…1` of a progress widget (unitless) |
| `--if-held-x`, `--if-held-y` | `CursorLayer.move` | fixed position of the carried item, viewport pixels |
| `--if-held-scale` | `CursorLayer.setScale` | scale of the carried item |
| `--if-tooltip-x`, `--if-tooltip-y` | `TooltipController.move` | fixed position of the tooltip |
| `--if-tooltip-scale` | `TooltipController.setScale` | tooltip scale |
| `--if-ponder-accent` | the host / theme (the stylesheet falls back to `#b06cff`) | border colour of the tooltip while a Ponder hold is filling (`data-accent="true"`) |
| `--if-modal-scale` | `Modal` | panel `transform: scale()` |
| `--if-layer-w`, `--if-layer-h` | `GuiLayer` | authored layer size; its footprint is `calc(var(--if-layer-w) * var(--if-scale))` |
| `--if-icon-size` | `SlotWidget` (`options.size`, default `16`) and `IconElement` from `@itemframe/render` | icon box; also the recipe book's fallback icon |

Preset stylesheets add their own variables:

| Variable | Written by | Read as |
|---|---|---|
| `--if-scroller-top` | creative preset | scrollbar thumb travel in authored pixels |
| `--if-tab-index` | recipe book preset | tab index → `top: calc(3px + var(--if-tab-index) * 27px)` |
| `--if-filter-texture`, `--if-filter-texture-highlighted` | recipe book preset | craftable-filter button art, normal and hover |
| `--if-texture-selected` | creative tabs, recipe-book tabs | selected sprite variant |
| `--if-texture-hover`, `--if-texture-disabled`, `--if-texture-highlighted` | creative page buttons/scroller, recipe-book buttons | hover, disabled and highlighted sprite variants |
| `--if-mini-scale` | recipe book preset | scale of the alternatives popup's 3×3 mini icons |

The palette is a second family of variables (`--if-font`, `--if-shadow`,
`--if-text`, `--if-text-dim`, `--if-gui-bg`, `--if-gui-border-top`,
`--if-gui-border-bottom`, `--if-slot`, `--if-highlight`,
`--if-tooltip-bg-1`, `--if-tooltip-bg-2`, `--if-tooltip-border`), declared on
both `.if-root` and `:root`: the former lets a host theme one screen, the latter
covers floating layers that live on `document.body`.

### Overriding a screen or a preset

Every `ScreenView` root carries `.if-root .if-screen .if-preset` plus
`data-screen="<definition id>"`, so one station can be restyled without touching
another. The runtime wrote custom properties, not `left`/`width`/`background`, so
the host rule wins the cascade directly:

```css
/* Give the furnace station's slots a larger box and warm its title. */
.if-preset[data-screen="minecraft:furnace"] .if-slot {
  width: 18px;
  height: 18px;
}
.if-preset[data-screen="minecraft:furnace"] .if-title {
  color: #f2d9a0;
}

/* Swap the screen background. The runtime points --if-texture at the resolved
   URL; this rule replaces the declaration, no inline background-image to fight. */
.if-preset[data-screen="minecraft:furnace"] .if-background {
  background-image: url("/packs/my-furnace.png");
}

/* Move a screen inside a GuiLayer: the layer positioned it with --if-x/--if-y,
   so overriding left/top needs no !important. */
.if-layer-part[data-screen="minecraft:furnace"] {
  left: 180px;
}
```

Variables whose defaults are inherited from an ancestor are overridden by
declaring them on the element that consumes them. The recipe book's filter art is
the canonical case (see [presets-ui.md](presets-ui.md#styling-the-presets)): the
preset writes `--if-filter-texture` on the book root, so a declaration on the
button itself wins over the inherited default.

```css
.if-preset-recipe-book__filter {
  --if-filter-texture: url("/packs/my-flame.png");
  --if-filter-texture-highlighted: url("/packs/my-flame-hovered.png");
}
```

A custom property that the runtime writes **on the same element** is an inline
style, so a stylesheet declaration cannot beat it without `!important`; override
the property the rule computes instead (`width` rather than `--if-w`,
`transform` rather than `--if-scale`). That is a cascade fact, not a library
limitation: the value still only arrives through a variable, and the visual
decision (which property, which selector, which default) stays in CSS.

Why this beats the old model: with `style.left`, `style.width` and
`style.backgroundImage` written from JS, a host stylesheet lost before
specificity was even considered — only `!important` could win, and it then won
over *every* rule, including ones the page wanted to keep. Now the same values
travel as custom properties: a page overrides one selector, two pages can style
the same screen differently, and no JS has to be patched or forked.

### The scaled footprint

A scaled screen still has to occupy the space it paints. `.if-screen` (and
`GuiLayer`'s `.if-layer`) sizes the outer box as:

```css
width: calc(var(--if-screen-w, 176px) * var(--if-scale, 1));
height: calc(var(--if-screen-h, 166px) * var(--if-scale, 1));
```

while the inner `.if-gui` keeps the authored box and applies
`transform: scale(var(--if-scale, 1))` with `transform-origin: 0 0`. A transform
does not change the layout size of the element, so without the calc a screen
would be laid out at 1× and overlap whatever follows it as soon as the scale is
above 1. With it, a preset participates in normal document flow at any zoom: two
screens stack, a screen after a paragraph keeps its distance, and a container can
centre it with ordinary CSS. `ScreenView.setScale` only writes `--if-scale`; the
geometry follows from the stylesheet.

### State hooks

State is expressed as classes and data attributes, not inline styles, so CSS can
also express the states the browser knows better:

| Hook | Used by |
|---|---|
| `data-visible="true" \| "false"` | held layer, tooltip, creative grid/main/search/scroller/tabs, recipe-book popup |
| `data-accent="true"` | tooltip frame while a Ponder hold is filling (`--if-ponder-accent`) |
| `aria-selected="true"` | tabs (picks the selected sprite variant) |
| `data-locked`, `data-enabled`, `data-hovered`, `data-highlight`, `data-border`, `data-frame`, `data-sprite` | preset chrome |
| `[disabled]`, `:hover`, `:focus-visible` | native interaction states |
| `.is-hover` | explicit hover hook on creative slots |

Hiding a floating layer is a stylesheet rule keyed on `data-visible="false"`, not
a `display: none` written by the controller.

### Preset stylesheets

Presets extend the same contract instead of inlining declarations. All of their
rules live in the second static file, `@itemframe/presets/style.css`, still in
`@layer itemframe`, in one BEM block per panel (`.if-preset-creative__*`,
`.if-preset-recipe-book__*`). Import or link it once alongside the render and UI
sheets; the presets themselves no longer inject anything at runtime — there are no
`injectPresetStyles` / `removePresetStyles`, `ensureCreativeStyles` /
`ensureRecipeBookStyles`, `creativeCss` / `recipeBookCss` or `*_STYLES_KEY`
exports. The variables and examples are in
[presets-ui.md](presets-ui.md#styling-the-presets).

### What is still inline

A few content-level writes are deliberately not variables: text runs carry inline
`font-family` / `text-shadow` (and a component's `color`) because the font stack is
chosen per code point (see [Fonts](#fonts)); the fallback icon rendered without a
host `IconFactory` sizes itself inline, as do a `SearchBox`'s configured width and
a `TabBar`'s row break. These are renderer/content internals, not chrome defined
by a `ScreenDefinition` or a preset panel — the position, size, scale, sprites
and visibility of that chrome all come from the stylesheet. Two screen-level
fallbacks are inline too: a `custom` widget's element (the host owns its contents,
so the runtime positions it with `style.position`/`left`/`top`) and the bare grey
grid a screen paints when it declares no `texture` (give it a texture to
restyle the background through `--if-texture`).

## Disposal

A stylesheet is not part of a widget's lifecycle: an imported or linked CSS file
stays for as long as the document does. Disposal only applies to a sheet the host
attached itself with `injectStylesheet(doc, cssText, key?)`; call
`removeStylesheet(doc, key?)` to detach it for tests, hot reload or tear-down.

| Object | `dispose()` effect |
|---|---|
| `ScreenView` | removes `el`, disposes every slot widget/icon |
| `GuiLayer` | removes the outer `el`; parts are the caller's |
| `SlotBinding` | removes listeners and tooltip registrations, releases its `CursorLayer` attachment |
| `CursorLayer` | removes the held layer and drops every cursor subscription |
| `TooltipManager` | unregisters every element and disposes the tooltip |
| `TooltipController` | removes the tooltip element |
| `HoldPonder` | removes pointer listeners and cancels the pending frame |
| `PonderPrompt` | stops the hold, drops the progress subscriptions and the prompt emitter |
| `PonderRegistry` | clears every registration and drops the `complete` emitter |
| `InstructionPlayer` | clears the timer, disposes icons and the modal |
| `Modal` | removes the backdrop, restores focus, calls `onClose` |

## See also

- [Presets](presets.md) — `ScreenDefinition`, vanilla screens, shared inventories
- [UI presets](presets-ui.md) — the creative inventory and recipe book panels
- [Inventory](inventory.md) — the click matrix the binding drives; `Menu`, `Cursor`
