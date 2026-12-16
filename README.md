# ItemFrame

![itemframe](docs/img/itemframe.png)

[![CI](https://github.com/myworldzycpc/itemframe/actions/workflows/ci.yml/badge.svg)](https://github.com/myworldzycpc/itemframe/actions/workflows/ci.yml)

[简体中文](README.zh-Hans.md)

**Minecraft-style item icons and GUIs for the web.**

ItemFrame turns a Minecraft client jar, a resource pack and a handful of JSON files
into reusable web components: item icons rendered from real models, an inventory
that behaves like the real one, a recipe book, a furnace that actually smelts, and
a crafting planner.

It is built for **wikis, simulators and personal sites** — anything that needs the
look and feel of an item or a container screen without shipping the game.

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
import { createItemFrame } from 'itemframe';

const frame = await createItemFrame({
  packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }],
  locale: 'zh_cn',
  renderer: 'canvas',
});

document.body.append(frame.createIcon({ id: 'minecraft:diamond_sword' }).el);
```

Three packages ship a stylesheet: `@itemframe/render/style.css` (icon boxes and
CSS 3D faces), `@itemframe/ui/style.css` (screens, slots, tooltips, modals) and
`@itemframe/presets/style.css` (the creative inventory and recipe book panels).
With a bundler, import the ones you use; a native-ESM page links the built files
instead (a module script cannot import CSS), and a page that fetches the CSS
itself can call `injectStylesheet()` from `@itemframe/ui`. The rules live in
`@layer itemframe` and every class carries the fixed `if-` prefix, so unlayered
host CSS overrides them through the normal cascade. The stylesheets are not
assembled from JavaScript at runtime, so the browser caches them across page
loads.

> ItemFrame is not an official Minecraft product. It is not approved by or
> associated with Mojang Studios or Microsoft. No game assets are included or
> redistributed: you build a pack from files you already own. See
> [docs/en/legal.md](docs/en/legal.md).

---

## About [RandomMechanism's Personal Site](https://randommechanism.github.io/)

When I developed the [RandomMechanism's Personal Site](https://randommechanism.github.io/) with [RandomMechanism](https://github.com/RandomMechanism), he proposed the idea of simulating Minecraft's inventory and crafting in web pages, which also led me to try to implement complete code related to Minecraft item rendering and inventory interaction. Then, I felt that it seemed a bit regrettable to create a complete 3D object rendering system for only one webpage, so I started extracting and extending the code into a complete development library.

The inspiration comes from this website. It is precisely because of that website that this lib is possible. I have obtained [RandomMechanism](https://github.com/RandomMechanism)'s personal consent to transform it into a library.

---

## Preview

> Visual references [RandomMechanism's Personal Site](https://randommechanism.github.io/)

![preview](docs/img/preview.png)

| Creative Inventory | Furnace |
| --- | --- |
| ![creative](docs/img/creative.png) | ![furnace](docs/img/furnace.png) |

---

## Why another Minecraft UI library?

Because the two sites this grew out of proved the demand and exposed the seams.
Between them they had a working Canvas renderer, a CSS 3D renderer, a 1:1
inventory, a recipe book with dependency analysis, a furnace simulator, a creative
inventory and a ponder overlay — about 8,600 lines of JavaScript that could not be
reused anywhere without copying files and editing global variables.

ItemFrame rebuilds that as a typed library with the problems fixed at the root:

| The old sites | ItemFrame |
|---|---|
| `window.inventoryApp` singletons, load-order sensitive scripts | one instance per screen, explicit `createItemFrame()` |
| baked camera into geometry | camera-independent `ModelIR`, two interchangeable backends |
| `id`-only items | `ItemStack` with component data (damage, `custom_model_data`, dyes…) |
| hard-coded asset roots | a real resource-pack stack (dir / zip / URL / memory, override order) |
| 200 ms polling between modules | per-instance typed events |
| never unmounted, always leaking | `dispose()` everywhere; no listeners, timers or rAF survive |
| Chinese strings in code | locale bundles with a fallback chain |
| offline-generated data committed to the repo | a CLI that rebuilds every index from your own files |

---

## What is in the box

| Package | What it does | DOM? |
|---|---|---|
| `@itemframe/core` | resource locations, registries, events, disposables, locales, text components, `ItemStack`, stack limits, maths | no |
| `@itemframe/assets` | pack sources (directory, zip, memory, HTTP), override stack, JSON cache, manifest | no |
| `@itemframe/model` | `parent` chains, item definitions (1.21.4+), blockstates, `overrides`, tint sources → `ModelIR` | no |
| `@itemframe/render` | Canvas and CSS 3D backends, a pure-TS software rasteriser, texture animation, bitmap font, icons, static `style.css` | yes |
| `@itemframe/inventory` | DOM-free state machine + `Menu`/`Cursor`: slots, containers, carried stack, full click matrix, picker/destroy slots | no |
| `@itemframe/recipes` | parse, match (incl. mirroring), place, dependency graph, patches, deterministic planner | no |
| `@itemframe/ui` | declarative screens, slot widgets, shared tooltip/held layers, fonts, search, paging, tabs, modals, Ponder prompts and instruction dialogs | yes |
| `@itemframe/presets` | vanilla screens: inventory, crafting table, furnace, creative, recipe book, calculator | yes |
| `@itemframe/entity-models` | **optional**, opt-in geometry for entity-rendered items (chests, beds, banners, skulls) | no |
| `itemframe` | umbrella package: `createItemFrame()`, re-exports, custom elements | yes |
| `itemframe-cli` | build / merge / validate packs; pre-render icons to PNG | Node |

Only the packages you import end up in your bundle, and only the ones marked
"DOM? yes" need a browser.

---

## Quick start

### 1. Build a pack

```bash
# from a client jar, a mod jar and a resource pack you already own
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --mods ./mods \
  --resource-packs ./MyPack.zip \
  --version 1.21.5 \
  --out ./packs/vanilla-1.21.5
```

The output is a directory with `pack.json`, the trimmed `assets/` and `data/`
trees and precomputed indexes. It is git-ignorable and reproducible.

### 2. Render an icon

```ts
const frame = await createItemFrame({ packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }] });

// A static icon for a wiki page.
document.querySelector('#icon').append(frame.createIcon({ id: 'minecraft:grass_block' }).el);
// Or skip the canvas entirely: 'itemframe-cli icons --all' pre-renders the same
// pixels to PNG files at build time.
```

### 3. Open a screen

```ts
const screen = frame.openScreen('minecraft:crafting_table');
screen.inventory.set('main.0', ['minecraft:oak_planks', 32]);

document.body.append(screen.el);
screen.on('slot:change', ({ slotId, stack }) => console.log(slotId, stack));

// later
screen.dispose();
```

### 4. Plan a craft

```ts
import { planCrafting } from '@itemframe/recipes/planner';

const plan = planCrafting(recipeIndex, {
  targets: [{ id: 'minecraft:diamond_pickaxe', count: 1 }],
  stock: new Map([['minecraft:stick', 8]]),
});

console.log(plan.steps);     // topologically ordered
console.log(plan.missing);   // what you still need to gather
```

---

## Documentation

- [Documentation index](docs/en/README.md) — every page with a one-line description
- [Architecture](docs/en/architecture.md) — the layering, the contracts, why the boundaries are where they are
- [Getting started](docs/en/getting-started.md) — install, build a pack, render your first icon
- [Data packs](docs/en/packs.md) — manifest schema, index formats, merging and validation
- [Rendering](docs/en/rendering.md) — `ModelIR`, cameras, the two backends, texture animation
- [Inventory](docs/en/inventory.md) — the click matrix, containers, `Menu`/`Cursor`, quick-move routing
- [Recipes and the planner](docs/en/recipes.md) — matching, graphs, patches, the solver
- [Presets](docs/en/presets.md) — every vanilla screen and how to extend it
- [Entity models](docs/en/entity-models.md) — the opt-in overlay for chests, beds, banners and other entity-rendered items
- [CLI](docs/en/cli.md) — every command and flag
- [Migration](docs/en/migration.md) — porting from the original sites
- [Limitations](docs/en/limitations.md) — what is not implemented, and why
- [Legal](docs/en/legal.md) — assets, trademarks, licensing

## Development

```bash
npm install
npm run build       # tsc -b + copy static CSS (node scripts/copy-css.mjs)
npm run typecheck   # build + typecheck tests and examples
npm test            # node --test, no bundler required
npm run demo        # static server for examples/playground (run build first)
npm run verify      # typecheck + test, the CI gate
npm run verify:tarballs  # clean → pack every package (prepack builds dist) → check each tarball
npm run ci          # build + verify, exactly what GitHub Actions runs
```

`build` compiles JavaScript and declarations with `tsc -b`, then copies each
package's `src/*.css` into its `dist/`; the published `./style.css` subpaths point
at those copies (`@itemframe/render/style.css` → `dist/icons.css`,
`@itemframe/ui/style.css` → `dist/itemframe.css`,
`@itemframe/presets/style.css` → `dist/presets.css`).

Requires Node 22.6+ (the test runner executes TypeScript directly through Node's
type stripping). No runtime dependencies at all; `typescript` and `@types/node`
are the only devDependencies.

CI runs on every push to `master`/`main` and on pull requests
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): `npm ci`, `npm run build`,
then `npm run verify` on Node 22 and 24 (Ubuntu) plus Node 24 on Windows; a separate
packaging job runs `npm run verify:tarballs` from a clean tree.

`dist/` is gitignored, so publishing relies on `prepack`: every package's `prepack`
script runs [`scripts/prepack.mjs`](scripts/prepack.mjs), which builds all packages
(`tsc -b` plus the copied stylesheets) before npm collects `files`. From a clean
checkout the first pack is a full clean build, so tarballs contain `dist/` — without
it every `exports`/`bin` target would point at a missing file.

### Repository layout

```
packages/
  core/       ids, registries, events, disposables, locales, text, ItemStack
  assets/     pack sources (dir/zip/memory/http), override stack, manifest
  model/      model/item-definition/blockstate resolution → ModelIR
  render/     Canvas + CSS 3D backends, software rasteriser, textures, font, icons
  inventory/  DOM-free slot/container state machine and click matrix
  recipes/    parsing, matching, placement, graph, patches, planner
  ui/         declarative screens, widgets, tooltips, input binding
  presets/    vanilla screens + furnace, creative, recipe book, calculator
  itemframe/  umbrella: createItemFrame(), re-exports
  cli/        itemframe-cli: pack build/merge/validate
examples/
  playground/ runnable browser demo with a procedurally generated pack
scripts/      test runner, static server, clean
docs/         guides and design notes
```

### Tests

805 tests across 139 suites, executed by Node's built-in runner against the
TypeScript sources. There is no bundler in the test path, which keeps the feedback
loop under a second and removes a whole class of "works in Vite, fails in CI"
failures. `npm run typecheck` also typechecks the test files themselves.

## Licence

[MIT](LICENSE). Bundled code and original artwork only — no Minecraft assets.
