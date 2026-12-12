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
draggable scrollbar that scrolls the **item grid a whole row at a time**, the
survival/hotbar slot rows, a search field with an inset bevel, persistent tabs and
the destroy slot. An optional unlock mode adds the original's "只显示已有物品" filter
and gates picks through `isUnlocked`.

```ts
import { createCreativeInventoryPreset } from '@itemframe/presets';

const creative = createCreativeInventoryPreset({
  tabs: [
    { id: 'building_blocks', title: { text: 'Building Blocks' }, items: ['minecraft:stone'] },
    { id: 'tools', title: { text: 'Tools' }, icon: 'minecraft:iron_pickaxe', items: ['minecraft:diamond_pickaxe'] },
  ],
  environment: { createIcon, resolveImageUrl, locale },
  inventory: playerInventory,                 // optional; shares stacks and the cursor
  unlockable: true,                           // adds the "show only unlocked" toggle
  isUnlocked: (id) => unlockedItems.has(id),  // host owns the unlock list
  onPick: (stack, action) => {
    if (action === 'take') playPickSound();   // the click is already applied to the cursor
    else playDestroySound();
  },
});

document.body.append(creative.el);
creative.fitTo(container);
creative.menu.cursor.stack;                   // what the player is carrying
creative.scrollByRows(1);                     // row-based catalogue scrolling
```

### Options

| Option | Meaning |
|---|---|
| `tabs` | item tabs in display order (`CreativeTab`: `id`, `title`, `icon?`, `items`); they fill the top row first, then the bottom. `icon` wins over the first item |
| `environment` | `UiEnvironment`; `createIcon` falls back to a text placeholder and a missing `resolveImageUrl` means no sprites |
| `mode` | legacy: `'all'` (default) or `'unlocked'` (draw every item, gate picks on `isUnlocked`) |
| `isUnlocked` | `(id) => boolean`, default "everything is unlocked"; only consulted when the preset is `unlockable` (or legacy `mode: 'unlocked'`) |
| `unlockable` | `true` adds the "只显示已有物品" checkbox and makes items rejected by `isUnlocked` untakeable; default `false` (vanilla creative) |
| `columns` / `rows` | item-grid shape; default the authored `9` / `5`. Row arithmetic is `ceil(itemCount / columns) - rows` |
| `showPersistentTabs` | ids of the persistent tabs to show; default all of them, except that `admin` is laid out only when the canonical tab data contains `op` items |
| `inventory` | player `InventoryState` the hotbar row and survival-inventory tab bind to; omit it and the preset owns an empty one with the standard `main.0…26` / `hotbar.0…8` ids |
| `onPick` | `(stack \| null, 'take' \| 'destroy') => void`, fired after a catalogue or destroy-slot action has been applied to the cursor |
| `scale` | initial scale; default `environment.scale ?? 1` |
| `persistentTabs` | replace the four built-in persistent tabs wholesale |

`inventory` must expose the standard `main.N` / `hotbar.N` ids (the player
inventory layout helpers produce them); ids the inventory does not define simply
render as permanently empty slots. Passing the scene's state is what makes the
rows share stacks *and* the cursor with the other screens.

The `unlockable` / `showOnlyUnlocked` state is preset-local and starts off: a host
that keeps one preset alive across opens should call
`setShowOnlyUnlocked(false)` (or rebuild it, which resets anyway). `isUnlocked`
alone does not restrict anything — the `unlockable` switch is the opt-in.

### Tab data

The preset takes `CreativeTab[]` and does not read a data file itself. The
canonical creative-tab list is the pack's `index/creative-tabs.json`, written by
`itemframe-cli pack build` (optionally from a curated `data/creative-tabs.json`
passed with `--creative-tabs <file>`). Its entries are `{ id, title?, icon?, items }`
and the host maps them to the preset's runtime `CreativeTab`:

| Index field | `CreativeTab` field |
|---|---|
| `id` | `id` |
| `title` — translation key, default `itemGroup.<id>` | `title` as `{ translate: title, fallback: <humanised id> }` |
| `icon` — item id, default the tab's first item | `icon` (item id; omit to fall back to the first item) |
| `items` — item ids | `items` |

The CLI normalises the whole list, so the index format is identical whether the
data was curated or classified heuristically:

- **Array order is display order.** The preset fills the top row, then the bottom
  row, then paginates the overflow with the tab-strip pager. There are no
  row/column or `alignedRight` fields.
- **`title` defaults to `itemGroup.<id>`** and **`icon` defaults to the tab's first
  item**; bare item ids are normalised to `minecraft:`.
- **`op` is a reserved id.** The CLI collects every operator item (`isOpItem`:
  command blocks, barrier, light, structure block/void, jigsaw, debug stick and
  test blocks) into the `op` tab, removes them from every other tab, and appends
  that tab last. The preset maps it to its fixed “管理员用品” admin persistent tab and
  lays that tab out only when the canonical data contains op items; `admin` is
  accepted as an alias for `op` on the runtime side.
- **The search tab searches the union of every player tab**, deduped in tab order,
  in the order the tabs are listed (the preset's `searchPool()`). The admin/op
  catalogue is not part of that union.
- **Unknown item ids are dropped and empty tabs are dropped** (including an empty
  `op` tab).

Without `--creative-tabs` the CLI's pattern classifier runs and emits the same
canonical shape, so a pack built without a curated list keeps the same index
format; its bucket ids and defaults are the classifier's approximation, not
vanilla's in-code tabs.

### Result

| Member | Meaning |
|---|---|
| `el` | root element; CSS reserves the `195×216 × --if-scale` footprint from `--if-scale` |
| `model` | the `CreativeInventoryModel`; `tab`, `page`, `setTab`, `setPage`, `setQuery` are available |
| `menu` | the `Menu` that decides what every click means; read `menu.cursor` for the carried stack |
| `inventory` | the player inventory behind the hotbar/survival rows (the host's instance when supplied) |
| `scrollRow` / `maxScrollRow` | first visible item row (0-based) and its clamp; `maxScrollRow` is 0 when everything fits |
| `scrollByRows(rows)` | scroll by whole rows; clamped, negative scrolls up. Reset to 0 on tab/query change |
| `showOnlyUnlocked` | `true` while the "show only unlocked" filter is active |
| `setShowOnlyUnlocked(on)` | set the filter (mirrors the checkbox; no-op when not `unlockable`) |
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
`.if-preset-creative__*` rules in the static `@itemframe/presets/style.css`.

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
- **Tab buttons describe themselves on hover.** Each item and persistent tab
  registers its translated name with the document's `TooltipManager`, so hovering a
  tab shows the hidden label (the tabs only paint an icon).
- **A single tab page hides the pager.** When every item tab fits in one page, the
  pager (label + arrows) is removed instead of showing a dead `1 / 1`.
- **Each tab draws its own `icon`.** A canonical tab's `icon` field (an item id)
  wins over the tab's first catalogue item; a tab without one falls back to its
  first item. The icon is built at one slot size and lives inside the tab button.
- **Persistent tabs are preset chrome.** Four built-in tabs live in
  `DEFAULT_PERSISTENT_TABS`: `hotbar` (top row, column 5), `search` (top, 6),
  `admin` (bottom, 5) and `inventory` (bottom, 6). Their titles are translatable
  (`itemframe.creative.*` with the original Chinese fallbacks). They are not
  paged: whenever they are configured they are laid out (`display: block`) in
  their fixed slot. `showPersistentTabs` selects which ones exist; by default all
  four are laid out, except that `admin` appears only when the canonical tab data
  contains an `op` catalogue (the original page's `79a6341` removed a hardcoded
  admin tab; now the data decides).
- **The search tab** shows the shared `SearchInput` field (mirrored text with the
  Minecraft split shadow, focused on entry, Escape clears it)
  and reuses `CreativeInventoryModel` over a synthetic catalogue that is the union
  of every **player** tab's items (admin/`op` excluded), deduped in tab order, so
  the ranked prefix-then-substring search, row window and changes are the model's,
  not a second implementation.
- **The survival-inventory tab** shows the `tab_inventory` panel sheet, the 27
  `main.*` slots, the always-visible hotbar row and the destroy slot; its title is
  empty because the vanilla sheet carries it.
- **The "saved hotbar" tab** shows the `tab_items` sheet and the always-visible
  hotbar row, with the grid and main layers hidden. It has no saved-hotbar data
  source of its own (see [Remaining gaps](#remaining-gaps)).
- **The admin tab** is the canonical `op` tab's home: it is laid out only when the
  data has op items, as a 9×5 grid of picker slots with a disabled scrollbar when
  there is nothing to scroll. The op catalogue currently only decides whether the
  tab is shown; the picker grid itself has no admin item pool yet (same gap as
  before).
- **The destroy slot stays empty.** The vanilla sheet already paints the X, so the
  preset wraps the icon environment so a factory that draws a fallback for `null`
  cannot put an item there; clicking it still discards the carried stack.

### Row scrolling

The item grid scrolls a whole row at a time, exactly like the original page —
there is no item pager. `scrollRow` is the first visible row and the grid renders
the window starting at `scrollRow * columns`. The row count follows the view's
item list (the active tab, the search union, or the unlocked-only filter):

```
maxScrollRow = max(0, ceil(itemCount / columns) - rows)
```

so the last partial row is reachable and the wheel/scrollbar clamp at both ends.
`scrollByRows(n)` (and the wheel, one row per notch) is the API; a tab switch or a
query change resets the row to 0. The scrollbar thumb keeps its native 12×15 size:
only `--if-scroller-top` travels the 97 px the thumb does not occupy, and
`scroller_disabled` is used when `maxScrollRow` is 0. `columns`/`rows` let a host
with a differently shaped panel sheet keep the arithmetic correct.

### Unlock mode

`unlockable: true` mirrors the original page's "只显示已有物品" filter. The host
owns the unlock list through `isUnlocked(id)`; the preset:

- marks items the predicate rejects with the dimmed `__lock` overlay
  (`data-locked="true"`, `is-locked`) and refuses every pick path on them (left,
  right, middle, shift and number keys);
- adds a checkbox to the chrome (left of the title, beside the search field on the
  search tab) that hides locked items from the grid entirely when checked;
- resets the row to 0 when the filter changes and reports the state through
  `showOnlyUnlocked` / `setShowOnlyUnlocked` (the latter mirrors the checkbox and
  is a no-op when the preset is not unlockable).

`isUnlocked` is never consulted when `unlockable` is false; legacy
`mode: 'unlocked'` implies the same gating (but not the checkbox).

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

With `unlockable` on, a picker showing a locked item is inert: every take path
(left, right, middle, shift, number keys) is refused until `isUnlocked` accepts
it. A double-click on a bound survival/hotbar slot collects matching player
stacks as vanilla does; the virtual result/output slots are excluded from that
scan and picker slots are not inventory slots, so nothing is ever conjured.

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
- **The unlock list is host data.** There is no persisted unlock store in the
  preset; `isUnlocked` is a predicate you own, and the show-only filter is
  preset-local session state.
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
  // No inventory/gridSlots: placement defaults to 'host', so onFill does the fill.
  onFill: (recipe) => book.model.placeInto(inventory, gridSlots),
});
document.body.append(book.el);
book.fitTo(container);
```

Or let the preset apply the original page's placement policy itself — supplying
`inventory` **and** `gridSlots` selects `placement: 'preset'` without naming it:

```ts
const book = createRecipeBookPreset({
  index: app.recipes.index,
  environment,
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
| `canCraft` | always `true` | drives the craftable toggle, the slot frames and the uncraftable ghost; without it every recipe counts as craftable |
| `onFill(recipe)` | none | placement callback: every click in `'host'` mode, once per successful cycle in `'preset'` mode |
| `showCounts` | `false` | draw the result count as a badge on recipe icons; the original book shows only the icon, so this is opt-in |
| `placement` | `'preset'` when `inventory` and at least one `gridSlots` id are supplied, else `'host'` | who applies the placement policy, see below |
| `inventory` | — | inventory the `'preset'` policy reads/writes; supplying it together with `gridSlots` selects `'preset'` |
| `gridSlots` | — | row-major crafting-grid slot ids for the `'preset'` policy; length decides the shape (4 → 2×2, 9 → 3×3) |
| `storageSlots` | player-inventory slots | slots that count as storage for returning displaced grid items and counting ingredients |
| `stackLimit` | the inventory's resolver | per-item stack limit when adding another set to an occupied grid cell |
| `onOpenFurnace()` | none | accepted for compatibility; the preset **renders no furnace shortcut** (opening the furnace is the host's affordance) |
| `scale` | `environment.scale ?? 1` | initial uniform scale |
| `tabs` | `DEFAULT_RECIPE_BOOK_TABS` | five category tabs, labelled through the `itemframe.recipe_book.category.*` keys; keep it at five, the strip fits no more |

The book's text is localised through [`uiText`](ui.md#ui-text-i18n): the filter
and pager strings come from the library's `UI_TEXT` table, the book's title, search
field and multi-recipe count line from its own `itemframe.recipe_book.*` specs, the
vanilla `gui.recipebook.moreRecipes` hint, and the five default tab names from
`itemframe.recipe_book.category.*` (English/Chinese fallbacks; a pack can override
any key). A host that supplies its own `tabs` may pass plain labels, in which case
they are used verbatim.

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

- **Tabs.** Five defaults: search, equipment, building, misc, redstone
  (`DEFAULT_RECIPE_BOOK_TABS`). They are keyed by the model's category ids; the
  all-recipes tab (`category: null`) clears the category and focuses the search
  field. Clicking a category the station does not have is rejected and the
  previous tab stays selected. The default labels are resolved through
  `uiText()` from the `itemframe.recipe_book.category.*` keys (English/Chinese
  fallbacks, overridable from a pack), so the legacy site's Chinese-only labels are
  now just the `zh` fallback; pass `tabs` to replace the strip entirely. Hover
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
  previous/next buttons, the craftable toggle, recipe cells and the alternatives
  options all register providers on the shared manager, so they draw the same box
  as an item slot instead of a second private tooltip. A result produced by more
  than one recipe gets two extra lore lines: a gray
  `itemframe.recipe_book.recipe_count` (`共 X 个配方`) and a white
  `gui.recipebook.moreRecipes` hint. A single-recipe result shows neither. The
  alternatives popup options describe the same result and carry the same two
  lines.
- **Uncraftable recipes are dimmed in the list, and the *grid* shows the ghost.**
  With the craftable-only filter off, cells whose `canCraft` is `false` stay
  visible with the static `__recipe-uncraftable` class (`data-craftable="false"`);
  the stylesheet dims them. That dimming is only an indicator. The actual ghost
  preview (the original page's `showGhost`) happens on click: when placement fails
  for want of materials, the preset calls `onGhostRecipe(placements)` with the
  slot/item list of the recipe (grid slots plus `resultSlot`), and `null` when a
  later placement succeeds or the preview must be dropped. The host paints it with
  `ScreenPreset.showGhostRecipe`, which uses `ScreenView.setDisplayStack(...)`:
  the slot keeps its real contents, shows the previewed item and gets
  `.if-slot.is-ghost` (red + white wash). Any pointer-down on the screen clears
  every ghost (`clearGhostRecipe`).
- **Recipes sharing a `group` share one rotating slot.** The pack's `group` field
  (`boat`, `planks`, `wooden_door`, …) aggregates recipes into one collection per
  category, in first-seen order; the slot shows one entry at a time and rotates
  every `cycleMs` (default 1500 ms, clock injectable via `now`). The cell tooltip's
  "共 X 个配方" line counts the whole group, and with the craftable-only filter on
  the rotation only cycles the entries that pass. `RecipeBookModel.collections` /
  `visibleCollections` / `pageCollections` / `displayedRecipe` expose the model
  behind it; `pageRecipes` stays the flat recipe view.
- **Click to place.** Left click selects the recipe (the preset calls
  `model.select`) and then either calls `onFill(recipe)` (host placement) or runs
  the placement policy (preset placement). There is **no long-press gesture** and
  no ponder timer: holding the pointer down does nothing, and a click places
  immediately. Explaining a recipe is the host's affordance (for example opening
  an `InstructionPlayer`).
- **Count badges are opt-in.** With `showCounts: false` (the default) a recipe
  cell shows only the result icon, exactly like the original page; the cell
  tooltip still reports the stack count. `showCounts: true` adds the
  `__recipe-count` badge and nothing else changes.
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

`placement` defaults to **`'preset'` when both `inventory` and at least one
`gridSlots` id are supplied**, which reproduces the original page out of the box,
and to **`'host'` otherwise** (without a grid there is nothing to place into).

`placement: 'host'` keeps the original contract: the book selects the recipe and
calls `onFill(recipe)`; the host fills its own grid, usually with `model.placeInto`.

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
- **The long-press gesture is gone.** The legacy rewrite fired `onPonder` after
  a 900 ms rest and suppressed the click that followed. The original page only
  places a recipe on click, so the preset has no timer and no `onPonder` /
  `ponderHoldMs` options; use an `InstructionPlayer` from the host if you want an
  explanation.
- **Default tab labels are translated.** The legacy Chinese labels remain as the
  `zh` fallback of the `itemframe.recipe_book.category.*` keys; pass `tabs` for a
  different strip.

## Styling the presets

All preset rules ship in one static stylesheet,
`@itemframe/presets/style.css`. They follow the same contract as
`@itemframe/ui` (see the [styling contract](ui.md#styling-the-css-contract)):
visual rules live in `@layer itemframe`, JS supplies custom properties for values
only it knows (coordinates, resolved sprite URLs, scroller travel, tab page) and
classes/data attributes for state (`data-visible`, `aria-selected`,
`[disabled]`, `data-locked`, `data-hovered`, `data-highlight`, …). The old inline
`style.left` / `style.width` / `style.backgroundImage` writes are gone, so a page
can restyle or reskin any part by loading one stylesheet after the library.

### Loading the stylesheet

The presets do not inject CSS: every rule for both panels lives in
`@itemframe/presets/style.css` (built from `src/presets.css` to
`dist/presets.css`). Load it alongside the render and UI sheets, once per
document:

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
```

A native-ESM host links `dist/presets.css` with `<link rel="stylesheet">` (a
module script cannot import CSS), and a host that fetches the text calls
`injectStylesheet(document, cssText)` from `@itemframe/ui`; `removeStylesheet`
detaches it again.

There are no preset style exports: `injectPresetStyles`, `removePresetStyles`,
`ensureCreativeStyles`, `ensureRecipeBookStyles`, `creativeCss`, `recipeBookCss`,
`CREATIVE_STYLES_KEY` and `RECIPE_BOOK_STYLES_KEY` were removed with the runtime
assembly. Because the file is static, hot reload means swapping the linked
stylesheet — or calling `removeStylesheet` and then `injectStylesheet` again if
you attached the text yourself. There is no class-prefix hook to re-inject after:
the prefix is the fixed `if-`.

### Class naming

One BEM block per panel, every selector scoped under it:

| Block | Parts |
|---|---|
| `.if-preset-creative` | `__layer`, `__shell`, `__pager`, `__page-label`, `__page-button`, `__stage`, `__panel`, `__title`, `__search`, `__grid`, `__main`, `__hotbar`, `__tab`, `__tab-icon`, `__scroller`, `__scroller-handle`, `__slot`, `__slot-highlight`, `__lock`, `__destroy`, `__only-toggle`, `__only-label`, `__only-input` |
| `.if-preset-recipe-book` | `__book`, `__background`, `__icon-fallback`, `__tabs`, `__tab`, `__tab-icon`, `__search`, `__filter`, `__grid`, `__recipe`, `__recipe-icon`, `__recipe-count`, `__recipe-uncraftable`, `__pager`, `__page-button`, `__page-label`, `__alternatives`, `__alternatives-option`, `__alternatives-grid`, `__alternatives-cell` |

The creative search field's sunken bevel is a static `box-shadow: inset …` rule
(and a stronger one on `:focus`), not an inline style, so a host can remove or
retheme it. The unlock checkbox/toggle is likewise CSS-sized and positioned
(`data-mode` moves it beside the search field), while JS only owns `checked` /
`data-visible` state.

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
