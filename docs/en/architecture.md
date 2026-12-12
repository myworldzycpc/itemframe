# Architecture

> Status: living document. It describes the design as implemented; when code and
> this page disagree, the code wins and this page gets fixed.

## 1. The shape of the problem

ItemFrame started from two complete sites. Between them they already did almost
everything a Minecraft-themed web page needs — item models, two renderers, a 1:1
inventory, a recipe book with cycle detection, a furnace, a creative inventory,
a ponder overlay. What they could not do is be *reused*.

The failure modes were consistent and structural, not incidental:

| Symptom | Root cause |
|---|---|
| copy the files, change five path constants | asset roots hard-coded at module scope |
| one inventory per page | `window.inventoryApp` singleton |
| can't render the same model twice at different angles | camera baked into geometry at load time |
| mods break the icon | `id`-only items, no component data |
| SPA remount leaks rAF loops and intervals | no lifecycle, timers created at module scope |
| host page CSS fights the GUI | global class names and `body.mode-css3d` |
| the data can't be regenerated | generators lived outside the repo |

Every design decision below exists to make one of those impossible.

## 2. Layers and dependency direction

```
            ┌───────────────────────────────────────────┐
            │                 itemframe                 │  umbrella: createItemFrame,
            │        (re-exports + custom elements)     │  presets wiring
            └───────────────┬───────────────────────────┘
                            │
            ┌───────────────▼───────────────────────────┐
            │            @itemframe/presets             │  vanilla screens + behaviour
            └───┬───────────┬───────────┬────────┬──────┘
                │           │           │        │
      ┌─────────▼──┐ ┌──────▼─────┐ ┌───▼─────┐ ┌▼──────────────┐
      │  ui        │ │  recipes   │ │inventory│ │  render       │
      └──┬──────┬──┘ └──┬─────────┘ └──┬──────┘ └──┬────────────┘
         │      │       │              │           │
         │      └───────┴──────────────┴───────────┘
         │                     │
         │           ┌─────────▼─────────┐
         │           │  @itemframe/model │
         │           └─────────┬─────────┘
         │                     │
         │           ┌─────────▼─────────┐
         │           │ @itemframe/assets │
         │           └─────────┬─────────┘
         │                     │
         └───────────┬─────────▼─────────┐
                     │   @itemframe/core │
                     └───────────────────┘
```

Rules that the build enforces (via TypeScript project references, so a violation
is a compile error rather than a review comment):

- dependencies point **downward only**; nothing below knows about anything above;
- `core` has no dependencies at all and no DOM;
- `inventory`, `recipes`, `model`, `assets` are DOM-free and run in Node;
- `render` and `ui` are the only packages that touch `document`;
- `presets` may depend on everything, but nothing may depend on `presets`;
- `itemframe-cli` never imports a browser-only module.

The one relationship worth calling out is `ui → inventory`: `@itemframe/ui`
imports the `Menu` and `Cursor` values (and the `InventoryState` type) from
`@itemframe/inventory`, so the input binding can route clicks without
re-implementing the click matrix. The dependency is one-way — `inventory`
never imports `ui` — and the renderer itself is still injected, so both packages
can be tested without a browser or a canvas.

## 3. The four contracts

Everything else is implementation. These four shapes are what make the pieces
composable, and they were frozen before the modules were written.

### 3.1 `ItemStack` (core)

```ts
type ItemStack = { id: ResourceLocation; count: number; components?: ItemComponents };
```

Identity includes component data. Two `diamond_sword` stacks with different
`minecraft:damage` are different items for rendering, merging and equality. This
single decision is what makes `overrides`, `custom_model_data`, dyed leather and
potion colours expressible at all.

### 3.2 `ModelIR` (model)

```ts
type ModelIR = {
  kind: 'model' | 'flat';
  quads: Quad[];              // model-space corners, UVs in 0..16, normal, tint slot, shade
  layers?: TextureRef[];      // flat sprites
  display: RawDisplay;        // per-context transform, unapplied
  guiLight: 'front' | 'side';
  bounds: { min, max } | null;
};
```

**No camera, no projection, no sorting, no culling.** The original renderers did
all four during "baking", which meant a model could only be drawn from the angle
it was baked for. `ModelIR` is instead the model *as the game describes it*; each
backend projects it per frame.

### 3.3 `PackReader` (assets)

A path-addressed, override-ordered view over N packs:

```ts
reader.model('minecraft:item/diamond_sword')      // assets/minecraft/models/item/diamond_sword.json
reader.texture('minecraft:block/stone')           // assets/minecraft/textures/block/stone.png
reader.language('minecraft', 'zh_cn')             // assets/minecraft/lang/zh_cn.json
reader.recipe('minecraft:oak_planks')             // data/minecraft/recipe/oak_planks.json
```

Callers never concatenate paths. That is what keeps `assets/` and `data/`
conventions in one place, and what lets the CLI swap a directory source under the
browser's `fetch` source without touching a single caller.

### 3.4 `ScreenDefinition` (ui)

A screen is data: id, background texture, size, slot placements in GUI pixels,
widgets, and quick-move routing. Presets are these objects; a host can override
one field without forking a class.

```ts
type ScreenDefinition = {
  id: string; title?: TextComponent;
  titleHidden?: boolean;           // skip the auto window title (in-GUI label names it)
  texture?: string; size?: [number, number];
  textureSize?: [number, number];  // measured from the image when omitted
  slots: SlotPlacement[];          // { id, x, y, role?, container? }
  widgets?: WidgetDefinition[];
  quickMove?: { sources: string[]; targets: string[][] }[];
};
```

The background fields are CSS inputs, not declarations: `ScreenView` publishes
`texture` as `--if-texture`, `size` as `--if-screen-w` / `--if-screen-h`,
`textureSize` as `--if-texture-size`, and the stylesheet crops the sheet at its
authored size (see the [styling contract](ui.md#styling-the-css-contract)).
`titleHidden` skips the auto-rendered window title; every built-in screen sets it
because the station name is already an in-GUI label widget.

## 4. Decisions worth explaining

### 4.1 Two renderers, one pipeline

The Canvas and CSS 3D backends disagree in interesting ways: Canvas is a
rasteriser with a painter sort, CSS 3D is a compositor with real depth ordering.
Keeping both is not redundancy — it is a correctness test. They share:

- the same `ModelIR`;
- the same projection (`projectQuads`) and culling rules;
- the same texture/animation timing.

They differ only in how a projected quad becomes pixels. When the two disagree
visually, one of them is wrong, and that has already caught two bugs during the
port.

A third backend lives inside the same abstraction: a pure-TypeScript
`SoftwareSurface`. It makes icon rendering possible in Node (the CLI's static
export) and makes the renderer unit-testable without a browser.

### 4.2 The inventory is a state machine, the menu is the interaction layer

`InventoryState` owns slots and click semantics; `Cursor` owns the stack the
pointer carries; `Menu` owns the slots a screen exposes, click routing
(bound/picker/destroy) and the active quick-move provider. None of the three
knows what a div is. `@itemframe/ui` translates pointer/keyboard input into menu
calls and paints the result, mirroring the cursor through one document-wide layer.

Splitting the carried stack out of the container is what makes "one held item per
scene" true even when several menus are mounted: in vanilla the carried stack is
`Menu.getCarried()`, and per-container cursors are how a furnace overlay ends up
with a second held item. Putting quick-move on the menu gives the same benefit for
routing: the creative screen's policy changes with the active tab, so a mutable
provider on the menu is the natural home — no re-installation on the shared
inventory when screens switch.

This split is why the click matrix can be tested exhaustively — hundreds of
assertions running in milliseconds with no browser — and why a host can drive the
same inventory from a keyboard, a gamepad, a script, or a network message.

Result slots are virtual: the inventory asks an injected `InventoryResultProvider`
for the stack, and calls `consume()` after a take. That seam is what keeps
`inventory` free of a dependency on `recipes`.

### 4.3 Recipes are data; the planner is a solver

`@itemframe/recipes` parses, matches and places. `recipes/planner` solves: given
targets and stock, produce base materials, steps in topological order, leftovers
and gaps. They are the same package because they share the index and the graph,
but separate modules because they answer opposite questions ("does this grid make
that?" vs "what do I need to make this?").

The planner replaced a 3-second time-boxed retry loop in the original calculator
with an SCC-aware memoised expansion and a deterministic tie-break. Same input,
same plan, no timeouts.

### 4.4 Data is built, never committed

The library contains no Minecraft assets. `itemframe-cli` turns a client jar, mod
jars and resource packs that *the user owns* into a `pack/` directory with a
manifest and indexes. That directory is git-ignored and reproducible. The generated
`index/` is the runtime source of truth for precomputed data — including
`index/creative-tabs.json`, the canonical `{ id, title?, icon?, items }` tab list
the creative inventory reads; a site-specific `data/creative-tabs.json` is only a
build-time input to `--creative-tabs`, not a runtime copy.

This is both the legal position (see [legal.md](legal.md)) and the practical one:
the original repos could not be updated to a new Minecraft version without the
original author's offline scripts.

### 4.5 Everything is disposable

`Disposable` is pervasive: emitters, icons, screens, bindings, providers, the
renderer. The acceptance test for the port is "mount two inventories, dispose
both, assert no rAF, timer or listener remains", which the original architecture
could not pass by construction.

### 4.6 CSS is scoped by construction

Every class carries the fixed `if-` prefix, every rule lives in `@layer itemframe`, every
custom property is `--if-*`. There is no `body.mode-css3d` equivalent: mode is
per-instance, not global state.

Scoping is only half of it: the stylesheet also owns the visuals. The runtime
writes no inline layout or appearance declarations for screen chrome — it writes
custom properties (coordinates, sizes, the resolved sprite URLs, the GUI scale, a
progress fraction) and classes/data attributes for state, so a page overrides a
rule instead of fighting `!important`. `@itemframe/render` ships its icon and
CSS 3D rules the same way (`@itemframe/render/style.css`), and presets extend the
contract in `@itemframe/presets/style.css`.
The scaled footprint — `calc(var(--if-screen-w) * var(--if-scale))` for a
screen and the matching calc for a `GuiLayer` — is CSS too, which is what keeps a
scaled GUI in normal document flow. The full variable table and override
examples are in the [styling contract](ui.md#styling-the-css-contract).

### 4.7 Stylesheets are build artifacts

The CSS is authored as ordinary files — `src/icons.css` in `render`,
`src/itemframe.css` in `ui` and `src/presets.css` in `presets` — and ships as
files, not as template strings:

- `tsc -b` emits the JavaScript and declaration output;
- `node scripts/copy-css.mjs` copies every `packages/*/src/*.css` into that
  package's `dist/`;
- the published `exports` map points `./style.css` at the copy:
  `@itemframe/render/style.css` → `dist/icons.css`,
  `@itemframe/ui/style.css` → `dist/itemframe.css`,
  `@itemframe/presets/style.css` → `dist/presets.css`.

The root `build` script is therefore `tsc -b && node scripts/copy-css.mjs`. Keeping
the stylesheet outside the module graph is what lets a host import or link it
directly, cache it once, and override it through the cascade; it is also why the
class prefix cannot be a runtime setting (see 4.6).

## 5. Error handling

Two audiences, two behaviours:

- **Build time (CLI)**: throw `ItemFrameError` with a stable code and the resource
  path; `pack validate` collects them into a report.
- **Runtime (browser)**: resolve to `null` and push a diagnostic. A missing model
  must not blank a wiki page; it must produce one visibly wrong icon and one
  console warning with `code`, `resource` and `source`.

`ItemFrameError.code` is public API; messages are not.

## 6. Testing strategy

| Layer | How it is tested |
|---|---|
| core | pure unit tests |
| assets | in-memory packs, a hand-built zip, override order |
| model | bake math against hand-computed geometry; end-to-end from a memory pack |
| render | `SoftwareSurface` snapshots; PNG round-trip; projection determinism |
| inventory | the full click matrix, no DOM |
| recipes | real vanilla recipe JSON shapes; matching, graphs, patches |
| planner | synthetic graphs: stock, leftovers, cycles, determinism |
| ui | jsdom-free logical tests where possible; structure tests with a minimal DOM shim |

Tests run with Node's built-in runner against the TypeScript sources directly
(`node --conditions=source --test`). There is no bundler in the test path, which
keeps the feedback loop under a second and removes a whole class of
"works in Vite, fails in CI" bugs.

## 7. What is deliberately out of scope

- Rendering worlds, entities or the player.
- The game's network protocol.
- Full game logic (world state, ticks, mobs).
- Bit-exact parity with a specific Minecraft version across all resource packs.
- Shipping assets.

The boundary is: **items and container interfaces, rendered in a web page.**
