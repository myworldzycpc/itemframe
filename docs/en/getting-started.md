# Getting started

This guide takes you from nothing to a rendered inventory in about five minutes.

## Requirements

- Node.js **22.6 or newer** (the test runner executes TypeScript directly).
- A Minecraft client jar, or an already-extracted version directory. ItemFrame
  does not download the game for you.
- No build tool required to try it; a bundler is only needed for production.

## 1. Install

```bash
npm install itemframe itemframe-cli
```

The umbrella package re-exports everything. Smaller bundles can import the
sub-packages directly:

```bash
npm install @itemframe/render     # icons only
npm install @itemframe/inventory  # inventory state only
```

The UI-facing packages ship their visual rules as static `.css` files rather than
injecting them from JavaScript. With a bundler, import the sheets you use:

```ts
import '@itemframe/render/style.css';    // icon boxes and CSS 3D faces
import '@itemframe/ui/style.css';        // screens, slots, tooltips, modals
import '@itemframe/presets/style.css';   // only for the creative inventory / recipe book
```

Without a bundler, link the built files — a native module script cannot import CSS
— e.g. `<link rel="stylesheet" href="/node_modules/@itemframe/render/dist/icons.css">`
(and `/node_modules/@itemframe/ui/dist/itemframe.css`,
`/node_modules/@itemframe/presets/dist/presets.css`). A page that fetches the text
itself can call `injectStylesheet(document, cssText)` from `@itemframe/ui`. The
rules live in `@layer itemframe` and every class carries the fixed `if-` prefix, so
the host's unlayered CSS overrides them without `!important`.

## 2. Build a pack

ItemFrame never ships Minecraft assets, so the first step is turning files you
own into a *pack*. A pack is a directory with the same layout as a resource pack
(`assets/`, `data/`) plus an `index/` folder and a `pack.json` manifest.

```bash
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --out ./public/packs/vanilla-1.21.5 \
  --locale zh_cn \
  --version 1.21.5
```

Expected output:

```
Resolved 1 source(s): 1.21.5.jar
  assets: 6120 files (48.2 MB)
  data: 2841 files (9.1 MB)
Building indexes...
  models: 4821
  items: 1408
  names (zh_cn): 6294
  tags: 214
  stack limits: 892
  recipes: 1407
Done: ./public/packs/vanilla-1.21.5
```

Add mods and resource packs by repeating the flags; later sources win:

```bash
npx itemframe-cli pack build \
  --client 1.21.5.jar \
  --mods ./mods \
  --resource-packs ./Faithful.zip \
  --out ./public/packs/mymodpack
```

Verify it:

```bash
npx itemframe-cli pack validate ./public/packs/vanilla-1.21.5
```

## 3. Render your first icon

```html
<!-- The icon box and CSS 3D rules are a static stylesheet; a native module
     script cannot import it, so the page links it. -->
<link rel="stylesheet" href="/node_modules/@itemframe/render/dist/icons.css" />
<div id="row"></div>
<script type="module">
  import { createItemFrame } from 'itemframe';

  const frame = await createItemFrame({
    packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }],
    renderer: 'canvas',
  });

  for (const id of ['diamond_sword', 'grass_block', 'clock', 'potion']) {
    const icon = frame.createIcon({ id: `minecraft:${id}` });
    document.querySelector('#row').append(icon.el);
  }
</script>
```

Things to notice:

- `clock` animates: the pack's `.png.mcmeta` is read and frames advance on a
  shared animation clock.
- `grass_block` is a 3D model, not a sprite — the icon is the real block geometry
  with Minecraft's GUI shading.
- Two icons cost one `requestAnimationFrame` loop, and disposing both stops it.

## 4. Open a screen

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import { createItemFrame } from 'itemframe';

const frame = await createItemFrame({
  packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }],
});

const screen = frame.openScreen('minecraft:crafting_table');

document.body.append(screen.el);

screen.on('slot:change', ({ slotId, stack }) => {
  console.log(slotId, stack?.id ?? 'empty');
});
```

The player inventory is created for you with 27 main slots, 9 hotbar slots and
the 2×2 crafting grid. Give it contents:

```ts
screen.inventory.set('main.0', ['minecraft:oak_planks', 32]);
screen.inventory.set('main.1', 'minecraft:diamond_sword');
```

## 5. Use it without a browser

Rendering, model resolution and recipes work in Node:

```ts
import { createPackReader, createResourcePack } from '@itemframe/assets';
import { createDirectorySource } from '@itemframe/assets/node';
import { ModelResolver } from '@itemframe/model';

const source = createDirectorySource({ root: './public/packs/vanilla-1.21.5' });
const reader = createPackReader({ packs: [await createResourcePack(source)] });
const resolver = new ModelResolver({ reader });

const ir = await resolver.bakeItem({ id: 'minecraft:diamond_sword', count: 1 });
console.log(ir?.quads.length); // 12
```

That is also how the CLI's static icon export works: resolve to `ModelIR`, draw
into the software surface, encode PNG.

## Choosing a renderer

| | Canvas | CSS 3D |
|---|---|---|
| Cost per icon | one canvas + texture | one div per face |
| Depth sorting | painter's algorithm in software | the compositor |
| Handles hundreds of icons | yes | better for dozens |
| Text selection / CSS effects | limited | full |
| Works in Node | yes (software surface) | no |

Use `canvas` for inventories and long lists, `css3d` for hero images and
interactive showcases, and `auto` to let ItemFrame pick based on icon count.

## Next steps

- [Architecture](architecture.md) — why the library is shaped this way
- [Rendering](rendering.md) — cameras, `ModelIR`, textures, animation
- [Inventory](inventory.md) — the click matrix and containers
- [Recipes and the planner](recipes.md) — matching and solving
- [CLI](cli.md) — every command and flag
