# itemframe

[简体中文](README.zh-Hans.md)

The umbrella package: **Minecraft-style item icons and GUIs for the web.**

```bash
npm install itemframe itemframe-cli
```

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
import { createItemFrame } from 'itemframe';

const app = await createItemFrame({
  packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }],
  renderer: 'canvas',
});

document.body.append(app.createIcon({ id: 'minecraft:diamond_sword' }).el);

const screen = app.openScreen('minecraft:crafting_table');
document.body.append(screen.el);
```

The umbrella package has no stylesheet of its own: the visual rules live in the
sub-packages, so import `@itemframe/render/style.css` for icons,
`@itemframe/ui/style.css` for screens, and `@itemframe/presets/style.css` when the
creative inventory or recipe book is used. A native-ESM page links the built files
instead of importing them.

It re-exports every `@itemframe/*` package, so `import { ModelResolver } from 'itemframe'`
works too. Sub-path imports (`itemframe/render`, `itemframe/inventory`,
`itemframe/presets`) keep the module graph small when a host only needs icons.

## What `createItemFrame` wires

| Piece | Package | Exposed as |
|---|---|---|
| pack stack | `@itemframe/assets` | `app.reader` |
| model resolution | `@itemframe/model` | `app.models` |
| textures + animation | `@itemframe/render` | `app.textures` |
| icon renderer (Canvas / CSS 3D) | `@itemframe/render` | `app.renderer` |
| locale | `@itemframe/core` | `app.locale` |
| stack limits | `@itemframe/core` | `app.limits` |
| recipes + planner | `@itemframe/recipes` | `app.recipes` |
| screens | `@itemframe/presets` | `app.screens`, `app.openScreen` |

Nothing is global: two apps on one page have separate readers, caches, locales and
inventories. The stylesheets are static files the host loads once
(`@itemframe/render/style.css`, `@itemframe/ui/style.css`, plus
`@itemframe/presets/style.css` for the panels) — not per-app state.

## Pack inputs

```ts
await createItemFrame({
  packs: [
    { type: 'dir', baseUrl: '/packs/base' },
    { type: 'url', baseUrl: 'https://cdn.example/mods' },
    { type: 'zip', data: fileFromInput },            // drag-and-drop resource pack
    { type: 'memory', files: { 'assets/...': bytes } }, // tests and demos
    { type: 'source', source: createDirectorySource('./packs/node') },
  ],
});
```

Later packs override earlier ones per file, exactly like the game.

## Lifecycle

```ts
const icon = app.createIcon({ id: 'minecraft:clock' });
icon.el.remove();
icon.dispose();     // stops its animation subscription

const screen = app.openScreen('minecraft:inventory');
screen.dispose();   // removes listeners, floating held item and DOM

app.dispose();      // disposes the renderer, textures, screens and inventories
```

`dispose()` is not optional bookkeeping: an icon owns a subscription to the shared
animation loop, and a screen owns pointer, keyboard and window listeners.

## Licence

MIT. ItemFrame is not an official Minecraft product and ships no game assets;
build a pack from files you own with `itemframe-cli`. See
[docs/en/legal.md](../../docs/en/legal.md).
