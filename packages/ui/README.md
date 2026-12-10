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

## Example

```ts
import { ScreenView, SlotBinding, TooltipController } from '@itemframe/ui';

const view = new ScreenView({
  definition,                       // a ScreenDefinition (see below)
  environment: { createIcon },      // from @itemframe/render
  getStack: (slotId) => inventory.get(slotId),
});

const binding = new SlotBinding({ view, inventory });
document.body.append(view.el);

// later
binding.dispose();
view.dispose();
```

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
whole grid is scaled as one unit.

## Input binding

`SlotBinding` is the only place that knows both about DOM events and inventory
intents:

| Input | Intent |
|---|---|
| left click | `click(slot, { button: 'left' })` |
| right click | `click(slot, { button: 'right' })` |
| shift + left | `quickMove(slot)` |
| double click | `click(slot, { doubleClick: true })` |
| press + drag | `beginDrag` → `dragOver` → `endDrag` |
| `1`–`9` over a slot | `swapWithHotbar(slot, n - 1)` |
| `F` over a slot | `swapOffhand(slot)` |
| `Q` / `Ctrl+Q` | `drop` / `dropHeld` |

Keyboard handling is scoped to the screen element while it is focused, so two
inventories on one page do not make `Q` ambiguous.

## Widgets

| Widget | Notes |
|---|---|
| `SearchBox` | debounced, `Escape` clears, `Enter` flushes |
| `Pagination` | clamps instead of wrapping; exposes `page`/`maxPage` |
| `TabBar` | supports a second row for the creative inventory |
| `Modal` | one per document; restores focus on close |
| `PonderPlayer` | step-through scenes with auto-advance in ticks |
| `createButton` | the vanilla two-tone border |

## Tooltips

`TooltipController` is one element per document that is moved and refilled, not
one per slot: fast pointer movement otherwise creates DOM churn and orphan nodes
when a screen unmounts. Content order mirrors vanilla: custom name or item name,
then id/count, durability, lore, then host-provided extra lines.

## Styling

Every class is prefixed (`if-` by default) and every rule lives in
`@layer itemframe`, so a host page can override anything without `!important`.
`setClassPrefix()` changes the prefix before the first element is created.

## Licence

MIT. No Minecraft assets are included.
