# @itemframe/ui

[简体中文](README.zh-Hans.md)

Declarative screens, widgets, tooltips and input binding for [ItemFrame](../../README.md).

The package is **renderer-agnostic**: it draws item icons through an injected
`IconFactory` and reads GUI backgrounds through an `ImageUrlResolver`. That keeps
its test suite free of canvases and packs, and lets the same screen run on Canvas,
CSS 3D, pre-rendered images or a stub in a test.

```bash
npm install @itemframe/ui @itemframe/inventory
```

The visual rules ship separately as a static stylesheet; import it once in the
host (a bundler resolves the subpath to `dist/itemframe.css`):

```ts
import '@itemframe/ui/style.css';
```

A native-ESM host links `dist/itemframe.css` with `<link rel="stylesheet">` — a
module script cannot import CSS — or fetches the text and calls
`injectStylesheet(document, cssText)`; the helper is idempotent and
`removeStylesheet(document)` detaches the sheet. Icons are drawn by
`@itemframe/render`, whose own sheet (`@itemframe/render/style.css`) sizes the icon
box — import it too; presets add a third file:
`@itemframe/presets/style.css`.

## Example

```ts
import { ScreenView, SlotBinding } from '@itemframe/ui';
import { Menu } from '@itemframe/inventory';

const view = new ScreenView({
  definition,                       // a ScreenDefinition (see below)
  environment: { createIcon },      // from @itemframe/render
  getStack: (slotId) => menu.get(slotId),
});

// The menu owns the slot semantics (bound / picker / destroy, quick-move).
const menu = new Menu({ slots: definition.slots.map(({ id }) => ({ id })), inventory });
const binding = new SlotBinding({ view, menu });
document.body.append(view.el);

// later
binding.dispose();
view.dispose();
```

## Slot widgets

A slot is a widget before it is an inventory. `SlotWidget` owns the icon, the count
label, the hover highlight and the tooltip; the DOM-free `Menu` decides what a
click means. Two subclasses cover the vanilla non-container cases:
`ItemPickerSlotWidget` (a fake, infinite catalogue item) and
`DestroyItemSlotWidget` (empty, self-describing).

```ts
import { SlotWidget, ItemPickerSlotWidget, DestroyItemSlotWidget } from '@itemframe/ui';

const slot = new SlotWidget({
  id: 'main.0', x: 8, y: 8, environment,
  tooltip: () => ({ stack: inventory.get('main.0') }),   // read on every hover
});
slot.setStack(inventory.get('main.0'));
slot.setHighlight(true);
slot.tooltip();
```

`ScreenView` builds these for you, or takes a `widgetFactory`; its
`widgetFor(slotId)` reads one back, and `tooltipFor` provides the tooltip
provider. `options.ponderable` (and `setPonderable(provider)`) opts a slot in or
out of the Ponder prompt regardless of the item registry. A slot created empty
starts with a placeholder (or the factory's `null` icon); the first real stack
swaps it for a host icon and later `setStack` calls reuse that icon, which is what
makes a recycled scrolling grid show real item art. See the slots section of
`docs/en/ui.md` for the full surface.

## A screen is data

```ts
const definition: ScreenDefinition = {
  id: 'my:machine',
  title: { text: 'Compressor' },
  texture: 'minecraft:gui/container/furnace',
  size: [176, 166],
  slots: [
    { id: 'machine.input', x: 56, y: 17, role: 'input', container: 'machine' },
    { id: 'machine.fuel', x: 56, y: 53, role: 'fuel', container: 'machine' },
    { id: 'machine.output', x: 116, y: 31, role: 'result', readOnly: true, container: 'machine' },
    ...playerSlots,
  ],
  quickMove: [
    { sources: mainSlotIds, targets: [['machine.input'], hotbarSlotIds] },
  ],
};
```

Coordinates are authored GUI pixels on the vanilla 176×166 grid, so a slot overlay
lines up with the GUI texture pixel for pixel regardless of the host's zoom: the
whole grid is scaled as one unit. `size` and the optional `textureSize` are
published as CSS variables (`--if-screen-w`/`--if-screen-h` and
`--if-texture-size`); omit `textureSize` and the sheet is measured when it loads.

## Composing several screens

`GuiLayer` / `createGuiLayer({ width, height, scale?, parts? })` positions several
elements in authored GUI pixels and scales them as one unit. The outer element
reserves the scaled footprint (`calc(var(--if-layer-w) * var(--if-scale))`), so a
layer participates in normal document flow. Screens placed inside it must be
created at scale 1, and their `SlotBinding` gets `getScale: () => layer.scale` so
the floating held item and tooltip follow the outer scale.

```ts
const layer = createGuiLayer({ width: 352, height: 166, scale: 2 });
const screen = createCraftingTablePreset({ inventory, getScale: () => layer.scale });
layer.add({ el: screen.view.el, x: 0, y: 0 });
layer.fitTo(container);
```

`add/remove/setScale/setSize/fitTo/dispose` are the whole surface; `el` is the
outer sized element, `layer` the authored box and `scale` the current unified
scale. `setSize(width, height)` resizes the authored composition area (e.g. the
recipe book toggled off) before `fitTo`, so the remaining screens stay centred as
a group.

## Progress widgets

`ScreenDefinition.widgets` includes `{ type: 'progress', id, x, y, width, height,
texture, direction: 'right' | 'up' }`, a cropped-sprite bar like the furnace
flame and cook arrow. Update it with `view.setProgress(id, 0..1)` (clamped,
non-finite → 0) and read it with `view.progress(id)`; `view.widget(id)` returns
the element. `setProgress` writes `--if-progress`, `direction` becomes
`data-direction`, and the stylesheet clips the **full sprite** with
`clip-path: inset(...)` — `right` removes the right part, `up` reveals it from the
bottom — so the authored box never resizes and the art is never stretched. Hosts
may still drive `--if-progress` (0..1) on the widget themselves; the stylesheet
consumes the variable.

## Input binding

`SlotBinding` is the only place that knows both about DOM events and menu intents.
Pass it a `Menu` (preferred); the `inventory` option is a convenience that builds a
plain one-slot-per-definition menu over the state.

| Input | Intent |
|---|---|
| left click | `menu.click(slot, { button: 'left' })` |
| right click | `menu.click(slot, { button: 'right' })` |
| middle click | `menu.click(slot, { middle: true })` (picker: a full stack) |
| shift + left | `menu.quickMove(slot)` |
| double click | `menu.click(slot, { doubleClick: true })` |
| press + drag | `beginDrag` → `dragOver` → `endDrag` |
| `1`–`9` over a slot | `menu.swapWithHotbar(slot, n - 1)` |
| `F` over a slot | `menu.swapOffhand(slot)` |
| `Q` / `Ctrl+Q` | `menu.dropSlot` / `menu.dropCursor` |
| hold `W` over a ponderable registered item | `PonderPrompt.start` / `stop` |

Keyboard handling is scoped to the screen element while it is focused, so two
inventories on one page do not make `Q` ambiguous. The binding owns no floating
layers: it registers each slot with the document's `TooltipManager` and attaches
to the `CursorLayer`, so several screens share one tooltip and one held item.

Pass a `PonderPrompt` as `ponder` to enable the Create-style tooltip feature: the
hovered slot's `ponderable()` and the shared `PonderRegistry` both have to accept
the item, hovering then shows "Hold [W] to ponder", and holding `W` fills a
segmented bar in the same tooltip (the frame switches to `--if-ponder-accent`).
Completing only emits `registry.events.on('complete', { itemId, slotId? })`; the
host decides what to open.

## Floating layers

There is exactly one held-item layer and one tooltip element per document, no
matter how many bindings are mounted:

- `CursorLayer.for(document)` mirrors a `Cursor` and is ref-counted:
  `attach(cursor, iconFactory)` returns a disposable. This removes the
  duplicate-held-item bug where each binding created its own `.if-held-layer`.
  `move(x, y)` follows the pointer and `setScale(scale)` matches the active GUI by
  writing `--if-held-x`/`--if-held-y`/`--if-held-scale`; the layer is shown and
  hidden through `data-visible`, which CSS turns into `display`.
- `TooltipManager.for(document, locale?, environment)` returns the shared tooltip;
  `register(el, provider)` returns a disposable so widgets that come and go (tabs)
  do not leave stale registrations. Providers are re-read on every hover, and a
  widget's description line stays visible while an item is carried (the destroy
  slot). Position, scale and visibility travel as `--if-tooltip-x`,
  `--if-tooltip-y`, `--if-tooltip-scale` and `data-visible`.

## Widgets

| Widget | Notes |
|---|---|
| `SearchBox` | debounced, `Escape` clears, `Enter` flushes |
| `Pagination` | clamps instead of wrapping; exposes `page`/`maxPage` |
| `TabBar` | supports a second row for the creative inventory |
| `Modal` | one per document; `scale` scales the panel while the backdrop covers the viewport; restores focus on close |
| `InstructionPlayer` | step-through explanation dialog (`InstructionScene`/`InstructionStep`, `createInstructionScene`, `instruction()`); auto-advance in ticks; `start`/`step`/`complete`/`interrupt` events; explicitly opened by the host (the recipe book does not open it) |
| `PonderRegistry` | item id → opaque scene payload (`register`/`has`/`scene`/`clear`); `events.on('complete', { itemId, slotId? })` |
| `PonderPrompt` | the hover → hold → complete prompt over a registry: `lineFor`, `start`/`stop`, `active`, `start`/`progress`/`cancel` events; options `keyLabel` (W), `holdMs` (1000), `segments`, `locale`, `document` |
| `HoldPonder` | 1000 ms default hold, 40 segments, decays after release; `start`/`progress`/`complete`/`interrupt` |
| `createButton` | the vanilla two-tone border |

## Tooltips

`TooltipController` is one element per document that is moved and refilled, not
one per slot: fast pointer movement otherwise creates DOM churn and orphan nodes
when a screen unmounts. Content order mirrors vanilla: custom name or item name,
the optional id/count line, durability, lore, then host-provided extra lines. The
id/count line is off by default — pass `showItemId: true` for the wiki/debug case;
a widget can still add its own lines through `extraLines` or the manager's
`setPrompt`/`setExtraLines`.

`setScale(scale)` matches the tooltip to the GUI's scale (vanilla draws tooltips
in GUI space), and `setHold(segments | null)` paints the segmented hold-to-ponder
bar under the content — filled cells carry `if-tooltip-hold-cell-filled`.
`setAccent(on)` switches the frame to `--if-ponder-accent` via
`data-accent="true"` (themeable from CSS), and the manager's `setPrompt(line)`
publishes the single widget-contributed Ponder line. `TooltipOptions.fonts` gives
tooltip text the same font stack as the rest of the UI. Both the tooltip and the
held item are appended to `document.body`, outside any screen root, so the palette
is declared on `:root` as well as `.if-root` to keep their backgrounds painted.

Widgets go through `TooltipManager` (one shared tooltip per document, one
registration per element); `SlotBinding` registers every slot with
`() => menu.describe(slotId)` and `{ scale: () => this.scale() }`, so the tooltip
uses the **owning screen's** scale at hover time (a hover after closing a zoomed
overlay is not left at the overlay's scale). The held item is mirrored by
`CursorLayer` rather than by the binding, so several screens share one layer. Pass
`getScale` when an outer `GuiLayer` owns the scale.

## UI text

Strings the library adds to a screen are not hard-coded. `UiTextSpec` is
`{ key, en, zh }`, `UI_TEXT` holds the built-in table (`ponderHold` =
`ponder.ui.hold_to_ponder`, `recipeBookFilterOn`/`Off`, `recipeBookPrevious`/`Next`,
`destroyItem` = `inventory.binSlot`), and `uiText(locale, spec, values)` returns a
`translate` component with `%s` substitution:

```ts
import { UI_TEXT, uiText } from '@itemframe/ui';

uiText(locale, UI_TEXT.ponderHold, ['W']);
// { translate: 'ponder.ui.hold_to_ponder', with: ['W'], fallback: 'Hold [W] to ponder' }
```

Resolution is **pack translation first**, then the language fallback (`zh_*` →
Chinese, else English). Override a string by defining its key in a pack's lang
file — no code change — or pass your own `{ key, en, zh }` specs to `uiText` for
host-only copy.

## Styling

Every class carries the fixed `if-` prefix, every rule in
`@itemframe/ui/style.css` lives in `@layer itemframe`, and every dynamic value is
a custom property (`--if-x`, `--if-w`, `--if-scale`, `--if-texture`,
`--if-progress`, …). For screen chrome the
runtime sets custom properties and classes/data attributes; it does not write
layout or background declarations inline. Unlayered host CSS therefore beats the
library rules with no `!important`:

```css
/* Enlarge every slot; the runtime wrote --if-w, not width. */
.if-slot { width: 18px; height: 18px; }

/* Replace a screen background; the URL arrives as --if-texture. */
.if-background { background-image: url("/packs/my-furnace.png"); }

/* Restyle one station: its root carries data-screen. */
.if-preset[data-screen="minecraft:furnace"] .if-title { color: #f2d9a0; }
```

`.if-screen` and `.if-layer` reserve their scaled footprint with
`calc(var(--if-screen-w) * var(--if-scale))`, so a scaled screen stays in normal
document flow. The full variable table — screen/layer footprint, held item,
tooltip, modal, preset hooks — plus the override caveats are in
[docs/en/ui.md](../../docs/en/ui.md#styling-the-css-contract) (Chinese:
[docs/zh-Hans/ui.md](../../docs/zh-Hans/ui.md#样式css-契约)).
`getClassPrefix()` returns the constant `'if-'` (`DEFAULT_CLASS_PREFIX`);
`setClassPrefix` was removed because the static selectors depend on the prefix — a
host that needs a different namespace must post-process `itemframe.css` at build
time.

## Fonts

`UiEnvironment.fonts` gives text a font stack, and each entry in the stack
carries its own shadow offset — the reason a mixed name looks vanilla. The
bitmap ASCII face draws at one GUI pixel per glyph pixel and gets a 1px shadow;
Unifont glyphs are half that resolution, so they get 0.5px. `textElement()`
splits a string at font boundaries and emits one span per segment with a
`data-font` id, so "TNT矿车" shows a crisp shadow on "TNT" and a thinner one on
"矿车".

The two built-in ids (`ascii`, `unicode`) are styled **entirely by CSS** —
`itemframe.css` owns their family and shadow through `[data-font]`, using
`--if-font`, `--if-font-unicode` and `--if-shadow`. Nothing is written inline, so
a host can retheme the faces with CSS. Custom stack entries (other ids) still
write their inline declarations, because their values are runtime objects.

```ts
import { ScreenView, type FontStack } from '@itemframe/ui';

const fonts: FontStack = {
  fonts: [
    {
      id: 'custom-ascii',
      family: '"Minecraft", ui-monospace, monospace',
      matches: (codePoint) => codePoint < 0x80,
      shadow: 1,
    },
    { id: 'custom-unicode', family: '"Unifont", monospace', shadow: 0.5 },
  ],
};

new ScreenView({ definition, environment: { fonts } });
```

`fonts` is optional everywhere: omitting it uses `VANILLA_FONT_STACK`. The same
stack can be passed to `textElement(component, { fonts })` and
`textToFragment(component, { fonts })`, and `resolveFont` / `segmentByFont` are
exported for hosts that need the segmentation themselves. The default ASCII spec
points at `--if-font` and the shadow colour stays `--if-shadow`, so existing
themes keep working.

## Licence

MIT. No Minecraft assets are included.
