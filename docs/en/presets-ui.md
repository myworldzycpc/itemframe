# UI presets: creative inventory and recipe book

Two presets in `@itemframe/presets` are complete, standalone DOM panels rather
than screen factories: the **creative inventory** (`createCreativeInventoryPreset`)
and the **recipe book** (`createRecipeBookPreset`). Both are built on the DOM-free
models (`CreativeInventoryModel`, `RecipeBookModel`), both are authored at fixed
GUI pixels and scaled as one unit, and both are *interactive*: clicks are routed
through a `Menu` (from `@itemframe/inventory`), the carried stack lives on a
`Cursor`, and every tooltip goes through the document-wide `TooltipManager`.

That means they no longer merely report intent through callbacks. The creative
catalogue picks land on the cursor; the survival inventory and hotbar rows are
real bound slots; the recipe book can place recipes into a real inventory. The
callbacks (`onPick`, `onFill`) still exist, but as the seam for sounds, analytics
and host mirroring rather than as the only way to act.

The data models are covered in [presets.md](presets.md); the primitives under
them (slot widgets, tooltips, menu, cursor, fonts) in [ui.md](ui.md) and
[inventory.md](inventory.md).

## Creative inventory preset

`createCreativeInventoryPreset(options)` reconstructs the original site's
creative menu as one self-contained widget: a tab strip of five top + five bottom
item tabs, NeoForge-style page buttons for the **tab strip**, a right-hand
draggable scrollbar for the **item grid**, the survival/hotbar slot rows, a
search field, persistent tabs and the destroy slot.

```ts
import { createCreativeInventoryPreset } from '@itemframe/presets';

const creative = createCreativeInventoryPreset({
  tabs: [
    { id: 'building_blocks', title: { text: 'Building Blocks' }, items: ['minecraft:stone'] },
    { id: 'tools', title: { text: 'Tools' }, items: ['minecraft:diamond_pickaxe'] },
  ],
  environment: { createIcon, resolveImageUrl, locale },
  inventory: playerInventory,                 // optional; shares stacks and the cursor
  onPick: (stack, action) => {
    if (action === 'take') playPickSound();   // the click is already applied to the cursor
    else playDestroySound();
  },
});

document.body.append(creative.el);
creative.fitTo(container);
creative.menu.cursor.stack;                   // what the player is carrying
```

### Options

| Option | Meaning |
|---|---|
| `tabs` | item tabs in display order (`CreativeTab`: `id`, `title`, `icon?`, `items`); they fill the top row first, then the bottom |
| `environment` | `UiEnvironment`; `createIcon` falls back to a text placeholder and a missing `resolveImageUrl` means no sprites |
| `mode` | `'all'` (default, vanilla creative) or `'unlocked'` (draw every item, allow only `isUnlocked` picks) |
| `isUnlocked` | predicate for `mode: 'unlocked'`; default "everything is unlocked" |
| `showPersistentTabs` | ids of the persistent tabs to show; default every tab except `admin` |
| `inventory` | player `InventoryState` the hotbar row and survival-inventory tab bind to; omit it and the preset owns an empty one with the standard `main.0…26` / `hotbar.0…8` ids |
| `onPick` | `(stack \| null, 'take' \| 'destroy') => void`, fired after a catalogue or destroy-slot action has been applied to the cursor |
| `scale` | initial scale; default `environment.scale ?? 1` |
| `persistentTabs` | replace the four built-in persistent tabs wholesale |

`inventory` must expose the standard `main.N` / `hotbar.N` ids (the player
inventory layout helpers produce them); ids the inventory does not define simply
render as permanently empty slots. Passing the scene's state is what makes the
rows share stacks *and* the cursor with the other screens.

### Result

| Member | Meaning |
|---|---|
| `el` | root element; CSS reserves the `195×216 × --if-scale` footprint from `--if-scale` |
| `model` | the `CreativeInventoryModel`; `tab`, `page`, `setTab`, `setPage`, `setQuery` are available |
| `menu` | the `Menu` that decides what every click means; read `menu.cursor` for the carried stack |
| `inventory` | the player inventory behind the hotbar/survival rows (the host's instance when supplied) |
| `setScale(scale)` | scale the whole widget; invalid values are ignored |
| `fitTo(container, maxScale = 4)` | fit `195×216`, clamped to `0.5 … maxScale`; returns the scale used |
| `refresh()` | repaint from current model state (e.g. after `isUnlocked` changed) |
| `dispose()` | remove the DOM, dispose icons, tooltips, models and the owned inventory (idempotent) |

### Layout

`CREATIVE_LAYOUT` (exported as an alias of the module's `LAYOUT`) is the exact
grid from the original `styles.css`, with each group naming the rule it came
from; every number below is authored pixels at scale 1. The runtime publishes
those numbers as custom properties per part (`--if-x`, `--if-y`, `--if-w`,
`--if-h`, `--if-texture`); the boxes themselves live in
`.if-preset-creative__*` rules in the injected stylesheet.

| Part | Geometry |
|---|---|
| shell | `195 × 216` = pager `195×24` above a `195×192` stage |
| panel | `195 × 136` at `(0, 28)` |
| title / search | title `(8, 6)`; search field `(82, 6)`, `80 × 9` |
| item grid | 9×5 at `(9, 18)`, 18 px pitch, 16×16 cells |
| survival inventory | 9×3 at `(9, 54)` |
| hotbar | 9×1 at `(9, 112)` |
| scrollbar | track `(175, 18)`, `12 × 112`; the thumb is the native **12×15** sprite and never stretches — only its `top` travels the 97 px it does not occupy |
| destroy slot | `(173, 112)`, `16 × 16` |
| tabs | `26 × 32`, 27 px pitch; top row `y = 0`, bottom row `y = 160` |
| tab icons | `(5, 9)` on the top row, `(5, 7)` on the bottom |
| slot chrome | 18×18 sprite at −1, 24×24 highlight at −4 |
| panel sheets | 256×256, artwork in the top-left corner |

### Tabs

- **Item tabs page as a strip.** Ten item tabs are visible at a time; the page
  buttons above the stage page the strip (`n / m` label, disabled at the ends) and
  the tab strip itself is never scrolled by the wheel.
- **The scrollbar and the wheel page the selected tab's items.** The thumb keeps
  its native 12×15 size; `renderScroller` only changes `top` proportionally across
  the remaining 97 px, uses the `scroller_disabled` sprite when there is a single
  page, and drag/click maps the pointer back into authored space so it works at
  any scale.
- **Persistent tabs are preset chrome.** Four built-in tabs live in
  `DEFAULT_PERSISTENT_TABS`: `hotbar` (top row, column 5), `search` (top, 6),
  `admin` (bottom, 5) and `inventory` (bottom, 6). Their titles are translatable
  (`itemframe.creative.*` with the original Chinese fallbacks). They are not
  paged: whenever they are configured they are laid out (`display: block`) in
  their fixed slot. `showPersistentTabs` selects which ones exist; the default
  includes `hotbar`, `search` and `inventory`, and hides `admin` — the original
  removed the admin tab in commit `79a6341`.
- **The search tab** shows the search field (focused on entry, Escape clears it)
  and reuses `CreativeInventoryModel` over a synthetic catalogue that is the union
  of every supplied tab's items, so the ranked prefix-then-substring search, paging
  and changes are the model's, not a second implementation.
- **The survival-inventory tab** shows the `tab_inventory` panel sheet, the 27
  `main.*` slots, the always-visible hotbar row and the destroy slot; its title is
  empty because the vanilla sheet carries it.
- **The "saved hotbar" tab** shows the `tab_items` sheet and the always-visible
  hotbar row, with the grid and main layers hidden. It has no saved-hotbar data
  source of its own (see [Remaining gaps](#remaining-gaps)).
- **The admin tab**, when configured, is a 9×5 grid of empty picker slots with the
  disabled scrollbar; there is no admin item pool.

### Click semantics

Every catalogue slot is a `picker` slot in the menu and every survival/hotbar slot
is a bound `slot`; the destroy slot is a `destroy` slot. The menu implements the
vanilla creative rules:

| Held cursor | Input | Result |
|---|---|---|
| empty | left / right click | take one |
| empty | middle click / shift + left click | take a full stack, no routing |
| same item | left click | add one to the cursor (capped at 64) |
| same item | right click | destroy one from the cursor |
| different item | left click | destroy the whole cursor stack |
| different item | right click | destroy one from the cursor |
| any | number key `1`–`9` over a picker slot | set that hotbar slot to a full stack of the picker item |
| any | click on the destroy slot | throw away the carried stack |

The catalogue is never consumed. `onPick` fires *after* the click is applied, with
`'take'` for a pick and `'destroy'` for a destroy; hosts use it for sound and
analytics, and to mirror the cursor themselves.

### Quick move per tab

Shift-click behavior depends on the active tab, which is exactly what
`Menu.setQuickMove` exists for — the menu keeps its slots for its whole life, and
the preset swaps the provider when the tab changes (`syncMenu`):

| Active tab | Quick-moved slot | Result |
|---|---|---|
| survival inventory | hotbar item | moved into `main.*` |
| survival inventory | main item | moved into `hotbar.*` |
| every other tab | hotbar / main item | destroyed (creative has no inventory behind it) |
| every tab | catalogue picker | full stack onto the cursor, no routing |

The preset never installs quick-move rules on the host's inventory: the stack ids
belong to the host, but the policy ("the survival tab moves, every other tab
deletes") is the creative screen's, so it lives in the menu.

### Tooltips

Every slot — pickers, bound slots, the destroy slot — registers
`() => menu.describe(slotId)` with the document's `TooltipManager`, so the whole
page has one tooltip and the destroy slot keeps explaining itself while the player
carries an item. The preset calls `tooltips.setScale(next)` whenever the GUI scale
changes.

### Remaining gaps

The previous revision of this page listed the whole interaction model as missing;
that is no longer true. What is still true:

- **No saved-hotbar data source.** The `hotbar` persistent tab has no saved
  hotbar sets to read or write, so it renders its panel sheet, title and the
  always-visible hotbar row, but no grid of saved bars. (`hotbar.N` slots are the
  live player hotbar, shared with the survival tab.)
- **No admin item pool.** The admin tab, when shown, is an empty 9×5 picker grid.
- **No cursor mirror in the preset itself.** The preset applies picks to
  `menu.cursor` and reports them through `onPick`, but it does not paint a
  held-item layer. A host that wants the vanilla held item mounts the document's
  `CursorLayer` (or uses a `SlotBinding`) for the same cursor; `onPick` remains the
  hook for hosts that draw their own.
- **The survival rows are only as full as the inventory you give it.** Without an
  `inventory` option the preset owns an empty state, so the rows start empty.
- The admin icon is a `barrier` because the original's `command_block` is not in
  the 26.4 item catalogue.

## Recipe book preset

`createRecipeBookPreset(options)` is the vanilla recipe book as a host-agnostic
panel: a 147×166 book, five left-hanging category tabs, an 81×14 search field,
the craftable-only toggle, a 5×4 grid, the pager and the "other recipes for this
result" popup.

```ts
import { createRecipeBookPreset } from '@itemframe/presets';

const book = createRecipeBookPreset({
  index: app.recipes.index,
  environment: { createIcon, resolveImageUrl, locale: app.locale },
  station: 'minecraft:crafting_table',
  canCraft: (recipe) => canCraftFromInventory(recipe),
  // Host placement (the default): the preset has already called model.select(recipe).
  onFill: (recipe) => book.model.placeInto(inventory, gridSlots),
  onPonder: (recipe) => ponder.open(recipe),
});
document.body.append(book.el);
book.fitTo(container);
```

Or let the preset apply the original page's placement policy itself:

```ts
const book = createRecipeBookPreset({
  index: app.recipes.index,
  environment,
  placement: 'preset',
  inventory,
  gridSlots: ['craft.0', 'craft.1', 'craft.2', 'craft.3', 'craft.4',
    'craft.5', 'craft.6', 'craft.7', 'craft.8'],
});
```

### Options

| Option | Default | Meaning |
|---|---|---|
| `index` | — | `RecipeIndex` to browse (required) |
| `environment` | — | `UiEnvironment` (required); icons fall back to text, a missing `resolveImageUrl` means no sprites |
| `station` | `'minecraft:crafting_table'` | station whose recipes are shown; a furnace/smoker station uses the flame filter sprites |
| `columns` / `rows` | `5` / `4` | visible grid; larger grids keep the authored origin and 25 px pitch and overflow the 147 px frame |
| `tags` | `index.tags` | tag expansion for ingredient matching and the preset placement policy |
| `filter` | none | extra predicate applied before pagination |
| `canCraft` | always `true` | drives the craftable toggle and the slot frames; without it every recipe counts as craftable |
| `onFill(recipe)` | none | placement callback: every click in `'host'` mode, once per successful cycle in `'preset'` mode |
| `onPonder(recipe)` | none | pointer-rest callback |
| `placement` | `'host'` | who applies the placement policy, see below |
| `inventory` | — | inventory the `'preset'` policy reads/writes (required for `placement: 'preset'`) |
| `gridSlots` | — | row-major crafting-grid slot ids for the `'preset'` policy (required for it); length decides the shape (4 → 2×2, 9 → 3×3) |
| `storageSlots` | player-inventory slots | slots that count as storage for returning displaced grid items and counting ingredients |
| `stackLimit` | the inventory's resolver | per-item stack limit when adding another set to an occupied grid cell |
| `onOpenFurnace()` | none | accepted for compatibility; the preset **renders no furnace shortcut** (opening the furnace is the host's affordance) |
| `scale` | `environment.scale ?? 1` | initial uniform scale |
| `tabs` | `DEFAULT_RECIPE_BOOK_TABS` | five category tabs; keep it at five, the strip fits no more |
| `ponderHoldMs` | `900` | rest time that fires `onPonder` |

### Result

| Member | Meaning |
|---|---|
| `el` | root element; reserves the scaled `147×166` footprint (`calc(147px * var(--if-scale))`) while the inner `__book` element owns the transform |
| `model` | the `RecipeBookModel`; use it for `placeInto`, `select`, `setCategory`, `setQuery` |
| `setScale(scale)` | rescale; ignores non-finite/non-positive values |
| `fitTo(container, maxScale = 4)` | fit the book, clamped to `0.25 … maxScale` |
| `setCraftableOnly(on)` | toggle the craftable filter (green check); defaults to **on** |
| `craftableOnly` | current toggle state |
| `refresh()` | re-run `canCraft` (via `model.invalidateFilters()`) and repaint |
| `dispose()` | drop listeners, tooltip registrations, icons, timers and the root; the model is sealed |

### Layout

Every authored coordinate is in a private `LAYOUT` table that cites the original
CSS rule or `recipe-book-view.js` line it came from, so the port can be diffed
against the source page instead of trusted. As in the creative menu, the runtime
publishes the geometry as custom properties (`--if-x`, `--if-y`, `--if-w`,
`--if-h`, `--if-tab-index`, `--if-texture`, `--if-filter-texture`, …) and the
`.if-preset-recipe-book__*` rules own the pixels.

| Part | Geometry | Source |
|---|---|---|
| book | `147 × 166` | `.recipe-book` |
| tabs | `35 × 27`, first `y = 3`, 27 px pitch, `x = -30` (selected `-32`) | `.recipe-tab(.selected)`, `recipe-book-view.js:89` |
| tab icons | 16×16 at `y = 5`; single centred at `x = 9`, two at `3` and `14` | `.recipe-tab-icon(.single/.left/.right)` |
| search | `(25, 13)`, `81 × 14`, 3/1 padding, 1 px border | `.recipe-search` |
| craftable toggle | `(110, 12)`, `26 × 16` (native sprite size, never stretched) | `.recipe-filter` |
| grid | `(11, 31)`, 25 px pitch, 25×25 cells, icon `(4, 4)` 16×16 | `.recipe-button`, `.recipe-icon.front`, `recipe-book-view.js:117-118` |
| pager | previous `x = 38`, next `x = 93`, `y = 137`, 12×17; label `y = 141`, width 147 | `.recipe-page-button(.previous/.next)`, `.recipe-page-number` |
| alternatives popup | 24×24 buttons, 25 px pitch, 8 px padding, 4 px nine-slice border, 4 columns (5 above 16 entries); each button is a 3×3 ingredient preview (7 px mini-pitch, icons scaled 0.375) | `.recipe-overlay(-button)`, `recipe-book-view.js:498-515`, `appendMiniIcon` |

The root has `overflow: visible` because the category tabs hang off its left
edge, and `el` is `role="dialog"` with `data-preset="recipe-book"`.

### Behaviour

- **Tabs.** Five defaults: 搜索, 装备, 建筑方块, 杂项, 红石 (`DEFAULT_RECIPE_BOOK_TABS`).
  They are keyed by the model's category ids; the all-recipes tab
  (`category: null`) clears the category and focuses the search field. Clicking
  a category the station does not have is rejected and the previous tab stays
  selected. Labels stay Chinese because the legacy site is the reference and the
  library has no translation for tab names — pass `tabs` to relabel them. Hover
  uses a brightness filter, because the 26.4 pack ships `tab`/`tab_selected` but
  no `tab_highlighted` sprite.
- **Search.** Filters through the model (`setQuery`) across recipe id, group,
  category and output/byproduct ids.
- **Craftable toggle.** Calls `model.setFilter` (which clears the cache, rewinds
  to page 0 and re-pages) and swaps `filter_enabled` / `filter_disabled` (the
  `furnace_filter_*` variants on furnace/smoker stations). On hover it uses the
  26.4 `filter_enabled_highlighted` / `filter_disabled_highlighted` sprites, and
  falls back to a `brightness(1.12)` filter when the pack lacks them. It shows
  green check / grey X slot frames per recipe from `canCraft`.
- **Pager.** Label is `page+1 / maxPage+1`; arrows are hidden at the ends and the
  label hides for a single page. Hover swaps in
  `page_forward_highlighted` / `page_backward_highlighted` with the same
  brightness fallback.
- **Every tooltip goes through the document's `TooltipManager`.** Tab labels, the
  previous/next buttons, the craftable toggle, recipe cells (item name + count)
  and the alternatives options all register providers on the shared manager, so
  they draw the same box as an item slot instead of a second private tooltip.
- **Fill and ponder.** Left click selects the recipe (the preset calls
  `model.select`) and then either calls `onFill(recipe)` (host placement) or runs
  the placement policy (preset placement). Resting the pointer for `ponderHoldMs`
  (900 ms) calls `onPonder(recipe)` and suppresses the click that would otherwise
  follow.
- **Alternatives popup.** Right-clicking a recipe lists every recipe with the same
  output, craftable variants first, as 24×24 buttons. Each button is a **3×3
  ingredient-grid preview**: shaped recipes are cropped to their non-empty
  bounding box and centred only when smaller than half the grid (so a 2×2 sits
  top-left, as in vanilla), shapeless/cooking recipes lay ingredients out in
  order, and each ingredient contributes one mini icon. The button background is
  the `crafting_overlay` sprite, or `furnace_overlay` for cooking variants (a flat
  grey box when the pack lacks them). The popup is clamped inside the panel, uses
  the `overlay_recipe` nine-slice frame when available, and owns its icons and
  tooltip registrations until it closes (picking a variant, clicking away, Escape
  or the next render).
- **Refresh after inventory changes.** The model caches its filtered list; after
  moving items, call `refresh()` so a craftable-only view is re-evaluated.

### Placement policy

`placement: 'host'` (the default) keeps the original contract: the book selects
the recipe and calls `onFill(recipe)`; the host fills its own grid, usually with
`model.placeInto`.

`placement: 'preset'` moves the original page's crafting-grid policy into the
preset. It requires `inventory` and `gridSlots` (construction throws otherwise)
and works in this order:

1. **The grid already holds this recipe** → add **one more set**: every occupied
   cell is incremented by one, taking one item of each cell's own id from storage.
   The click is refused *before* mutating anything if any cell is at its stack
   limit or storage is short, so a repeated click means "prepare two crafts per
   cell", not a no-op.
2. **The grid holds something else** → return every grid stack to storage, then
   fill one fresh set of the clicked recipe.
3. **Fresh fill is all-or-nothing on shortage.** `canPlaceRecipe` is checked
   against storage *before* `placeInto` runs; if ingredients are missing, nothing
   is placed in the grid (the displaced items stay in storage).
4. `onFill(recipe)` fires **once per successful cycle**, never per internal step.

Returning the grid is best-effort: items that already moved into storage stay
there, and the cycle fails without dropping anything if a displaced stack does not
fit. The result grid, result/output slots and the grid itself are never used as
storage.

### Deviations

- **The furnace shortcut button is gone.** The legacy rewrite drew a 24×24 button
  in the panel's bottom-right; the original page has no such rule, so the preset
  no longer renders it. `onOpenFurnace` is accepted for API compatibility only —
  opening the furnace is the host's affordance now.
- **Hover sprites depend on the pack.** The preset prefers the real 26.4
  `*_highlighted` sprites and falls back to `brightness()` on older packs; tab
  hover never had a highlighted sprite and always uses the brightness filter.
- The five Chinese tab labels are the legacy reference; pass `tabs` to relabel.

## Styling the presets

Both panels ship their own stylesheet. The rules follow the same contract as
`@itemframe/ui` (see the [styling contract](ui.md#styling-the-css-contract)):
visual rules live in `@layer itemframe`, JS supplies custom properties for values
only it knows (coordinates, resolved sprite URLs, scroller travel, tab page) and
classes/data attributes for state (`data-visible`, `aria-selected`,
`[disabled]`, `data-locked`, `data-hovered`, `data-highlight`, …). The old inline
`style.left` / `style.width` / `style.backgroundImage` writes are gone, so a page
can restyle or reskin any part by loading one stylesheet after the library.

### Injection

Each preset injects its CSS once per document, keyed by a
`data-itemframe-preset` attribute:

| Export | Purpose |
|---|---|
| `injectPresetStyles(doc, key, css)` | append `<style data-itemframe-preset="key">` once; safe to call repeatedly (the key set is per document) |
| `removePresetStyles(doc, key)` | remove that `<style>` and forget the key — for hot reload and for re-injecting after `setClassPrefix` |
| `ensureCreativeStyles(doc)` | inject the creative stylesheet; called by the preset |
| `ensureRecipeBookStyles(doc)` | inject the recipe-book stylesheet; called by the preset |
| `creativeCss()` | build the creative CSS text with the current class prefix |
| `CREATIVE_STYLES_KEY` | `'creative-inventory'` — the `data-itemframe-preset` value |
| `RECIPE_BOOK_STYLES_KEY` | `'recipe-book'` |

The CSS text is rebuilt on every `ensure*Styles` call so the current class prefix
is respected. If the prefix changes after a preset was mounted, remove the old
sheet (`removePresetStyles(doc, CREATIVE_STYLES_KEY)`) and call the matching
`ensure*Styles` function again. That is also the hot-reload path: remove the
keyed sheet, re-ensure it, and the new rule text is injected.

### Class naming

One BEM block per panel, every selector scoped under it:

| Block | Parts |
|---|---|
| `.if-preset-creative` | `__layer`, `__shell`, `__pager`, `__page-label`, `__page-button`, `__stage`, `__panel`, `__title`, `__search`, `__grid`, `__main`, `__hotbar`, `__tab`, `__tab-icon`, `__scroller`, `__scroller-handle`, `__slot`, `__slot-highlight`, `__lock`, `__destroy` |
| `.if-preset-recipe-book` | `__book`, `__background`, `__icon-fallback`, `__tabs`, `__tab`, `__tab-icon`, `__search`, `__filter`, `__grid`, `__recipe`, `__recipe-icon`, `__recipe-count`, `__pager`, `__page-button`, `__page-label`, `__alternatives`, `__alternatives-option`, `__alternatives-grid`, `__alternatives-cell` |

Both roots also carry the shared `.if-preset` marker class; the recipe book sets
`data-preset="recipe-book"`, while the creative root is `.if-preset-creative`.
Creative part rules are two classes deep
(`.if-preset-creative .if-preset-creative__panel`) so they outrank the
single-class rules of the shared UI sheet; recipe-book parts are uniquely named
single-class elements of their block.

### Overriding

```css
/* Reskin the craftable-filter art. The preset writes the default URLs as custom
   properties on the book root; declaring them on the button wins over the
   inherited value, no !important. */
.if-preset-recipe-book__filter {
  --if-filter-texture: url("/packs/my-flame.png");
  --if-filter-texture-highlighted: url("/packs/my-flame-hovered.png");
}

/* Swap the creative panel sheet. The URL arrives as --if-texture; this rule
   replaces the declaration and leaves the variable defaults alone. */
.if-preset-creative__panel {
  background-image: url("/packs/my-panel.png");
  background-size: 512px 512px;
}

/* Move a recipe-book tab. The runtime wrote --if-x, not left, so left wins. */
.if-preset-recipe-book__tab {
  left: -24px;
}
```

The runtime positions parts with `--if-x`/`--if-y` and sizes them with
`--if-w`/`--if-h`. When such a variable is written inline on the same element,
override the computed property (`left`, `width`, `background-image`) rather than
the variable — a page-set variable cannot beat an inline custom property. Drive
the scale from JS (`scale` option, `setScale`, `fitTo`), not from CSS, for the
same reason.

## See also

- [Presets](presets.md) — `ScreenDefinition`, furnace simulation, the data models
- [The GUI system](ui.md) — `ScreenView`, `SlotWidget`, `TooltipManager`, `CursorLayer`, fonts
- [Inventory](inventory.md) — `Menu`, `Cursor`, the click matrix
