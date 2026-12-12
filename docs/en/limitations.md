# Known limitations

An honest inventory of what ItemFrame does not do, why, and what it would take.
Nothing here is a bug report *against* the library — each item is a deliberate
boundary or a documented gap in a specific Minecraft feature.

If a limitation blocks you, the workaround column is the intended path.

## Rendering

| Limitation | Impact | Workaround / plan |
|---|---|---|
| `element.rotation.rescale` is parsed and carried on the IR but **not applied** | Angled elements in a few models keep their unrotated apparent size, so they look marginally thin | None yet; tracked as the next geometry fix. Affects ~100 vanilla models, none of them common inventory items |
| `builtin/entity` models (chests, beds, banners, heads, shields) have no vanilla geometry, so a pack alone renders them blank or flat | Icons for ~44 entity-rendered items are empty without extra content | Install the opt-in [`@itemframe/entity-models`](entity-models.md) overlay; it is a fallback layer, so your pack still wins wherever it has real geometry |
| Transparent and cutout materials are blended with painter's sorting, not per-pixel depth | Two intersecting translucent surfaces can render in the wrong order | Rare for GUI item icons; the software and Canvas backends share the same limitation as the original implementation |
| CSS 3D cannot interpolate animated textures | `interpolate: true` animations step instead of cross-fading in that backend | Use the Canvas backend when smooth animation matters |
| `gui_light: 'front'` uses a documented approximation (`0.4 + 0.6·clamp(viewNormal.z, 0, 1)`) | Front-lit models are shaded plausibly but not pixel-identically to the game; lighting is camera-relative, so rotation stays consistent | Override the shade via a custom backend if exact parity is required |
| Canvas rasterisation is not tested in CI | No browser in the test environment; the software surface covers the same pipeline | `npm run demo` for manual verification |

## Models and data

| Limitation | Impact | Workaround / plan |
|---|---|---|
| `minecraft:select` / `range_dispatch` cover the properties an icon can know (`custom_model_data`, `damage`, `count`, `time`, `display_context` → `gui`) | Properties that need live game context (score, entity, dimension) always take the `fallback` model | Pass `properties` in `ItemModelContext` to inject values |
| Blockstate support picks a *representative* variant, it does not evaluate world state | A block item shows its default appearance, not its placed state | Correct for inventory icons; use a full blockstate evaluator for world rendering |
| Multi-part composite definitions that mix sprites and geometry keep only the geometry | A composite of a flat sprite over a 3D model loses the sprite | Rare; split the item into one model |
| Creative-inventory tabs are pattern-classified by the CLI when no curated list is supplied | Tab membership is approximate versus vanilla's in-code tabs | Pass a canonical `data/creative-tabs.json` to `itemframe-cli pack build --creative-tabs <file>`; the CLI normalises it into `index/creative-tabs.json` (see [presets-ui.md](presets-ui.md#creative-inventory-preset)) |
| Item names without a language entry fall back to a title-cased path | `minecraft:foo_bar` becomes `Foo Bar` | Provide `lang/en_us.json` in the pack |

## Inventory

| Limitation | Impact | Workaround / plan |
|---|---|---|
| A shared inventory must contain every slot the screen declares | Borrowing a state that lacks one of the screen's slots is rejected with `ItemFrameError` (`core/invalid-argument`); a static screen borrowed without a provider also has no result slot | Build the union with `createSharedInventory(definitions)`, then pass it to every screen's `inventory` option (see [presets.md](presets.md#sharing-one-inventory-between-screens)) |
| Armour slots accept any item | No equipment-slot component predicates yet | Use `SlotDefinition.canPlace` |
| No experience, durability repair, anvil naming or enchanting mechanics | Those screens are layout + inventory only | Implement the mechanic in the host and write results through `set()` |
| Touch long-press and gamepad input are not implemented | Desktop pointer + keyboard only | Feed `click()`/`quickMove()` from your own input layer |

## UI presets

| Limitation | Impact | Workaround / plan |
|---|---|---|
| The creative inventory's "saved hotbar" tab has no saved-hotbar data source | It shows the panel sheet, title and the always-visible hotbar row, but no grid of saved bars | Use `inventory` to share the live hotbar; persisted hotbar sets are host-side data |
| The creative inventory applies picks to `menu.cursor` but does not paint a held item | No held item appears unless the host mirrors the cursor | `CursorLayer.for(document).attach(preset.menu.cursor, createIcon)`, or draw your own from `onPick` |
| The recipe book's `onOpenFurnace` is accepted but renders no button | There is no built-in "open the furnace" affordance in the book | Provide the button/gesture in the host; the callback is retained for compatibility |
| The recipe book's placement policy requires `inventory` + `gridSlots` when `placement: 'preset'` | Construction throws without them | Pass the crafting screen's state and its row-major grid slot ids |

## Recipes and planner

| Limitation | Impact | Workaround / plan |
|---|---|---|
| The planner is a deterministic **greedy** solver, not an optimiser | It may choose a feasible-but-not-cheapest recipe when alternatives are close | Pass `chooseRecipe` to impose your own policy |
| Probabilistic byproducts are excluded from plans (a warning is emitted) | Expected-value planning is not modelled | Treat them as guaranteed if that is acceptable |
| `classify()` can report `cycle` for items whose only recipes are storage-block loops (e.g. `raw_iron` ↔ block) | Vanilla has no "this drops from mining" data to break the loop | Add a base-material list to your pack, or treat the id as a base material in the planner's `stock` |
| Special crafting types (`map`, `firework`, `banner`, `book cloning`) are parsed as `special` but not solved | The recipe book can show them; the planner cannot plan them | Handle them in the host |
| Shapeless ingredients with `count > 1` place one item per grid cell | A recipe needing two of one item in one cell is not expressible | Vanilla recipes do not do this; modded ones might |

## Packaging

| Limitation | Impact | Workaround / plan |
|---|---|---|
| Only `@itemframe/assets`, `inventory`, `recipes`, `model`, `ui`, `render`, `cli`, `itemframe` are published with `source`+`dist` exports | Consuming the workspace requires Node 22.6+ or a bundler that honours the `source` condition | Build first (`npm run build`); the `import` condition then points at `dist/` |
| The CLI writes `items`, `models`, `tags` and `creative-tabs` indexes that not every consumer reads | `items` and `tags` are not read by `createItemFrame`; they are build artifacts/tooling inputs | `models` feeds `knownModels`, and `creative-tabs` is the canonical list the creative overlay reads; pass `items`/`tags` into preset models yourself |
| `itemframe-cli atlas` is not implemented | Texture atlases are not packed, so a page with many icons issues many requests | Icons can be pre-rendered with `itemframe-cli icons` instead (see [cli.md](cli.md)) |
| `--include-id` matches file names, not dependencies | A model that references an aliased texture or a shared `lang/*.json` does not pull it in | Add an `--include-path` for the shared files (see [cli.md](cli.md)) |
| No WebGL backend | Very large icon grids are CPU-rasterised | The CSS 3D backend offloads compositing to the browser |

## Deliberately out of scope

World rendering, entities, the network protocol, full game logic, shader support,
and bit-exact parity with a specific Minecraft version across arbitrary resource
packs. The boundary is **items and container interfaces in a web page**; see
[architecture.md](architecture.md) for why.
