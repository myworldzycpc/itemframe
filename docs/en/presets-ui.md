# UI presets: creative inventory and recipe book

Two presets in `@itemframe/presets` are complete, standalone DOM panels rather
than screen factories: the **creative inventory** (`createCreativeInventoryPreset`)
and the **recipe book** (`createRecipeBookPreset`). Both are built on the DOM-free
models (`CreativeInventoryModel`, `RecipeBookModel`), both are authored at fixed
GUI pixels and scaled as one unit, and neither imports `@itemframe/inventory` —
they report what the user picked through callbacks and let the host decide what
that means.

The data models are covered in [presets.md](presets.md); the primitives under
them (icons, tooltips, hold gesture, modal) in [ui.md](ui.md).

## Creative inventory preset

`createCreativeInventoryPreset(options)` reconstructs the original site's
creative menu as one self-contained widget: a tab strip of five top + five bottom
item tabs, NeoForge-style page buttons for the **tab strip**, a right-hand
draggable scrollbar for the **item grid**, the survival/hotbar slot rows, a
search field and the destroy slot.

```ts
import { createCreativeInventoryPreset } from '@itemframe/presets';

const creative = createCreativeInventoryPreset({
  tabs: [
    { id: 'building_blocks', title: { text: 'Building Blocks' }, items: ['minecraft:stone'] },
    { id: 'tools', title: { text: 'Tools' }, items: ['minecraft:diamond_pickaxe'] },
  ],
  environment: { createIcon, resolveImageUrl, locale },
  mode: 'all',
  onPick: (stack, action) => {
    if (action === 'take') give(stack!);       // the catalogue itself is never consumed
    else clearHeld();                          // shift-click / destroy slot
  },
});

document.body.append(creative.el);
creative.fitTo(container);
```

### Options

| Option | Meaning |
|---|---|
| `tabs` | item tabs in display order (`CreativeTab`: `id`, `title`, `icon?`, `items`); they fill the top row first, then the bottom |
| `environment` | `UiEnvironment`; `createIcon` falls back to a text placeholder and a missing `resolveImageUrl` means no sprites |
| `mode` | `'all'` (default, vanilla creative) or `'unlocked'` (draw every item, allow only `isUnlocked` picks) |
| `isUnlocked` | predicate for `mode: 'unlocked'`; default "everything is unlocked" |
| `showPersistentTabs` | ids of the persistent tabs to show; default every tab except `admin` |
| `onPick` | `(stack \| null, 'take' \| 'destroy') => void` for a catalogue slot or the destroy slot |
| `scale` | initial scale; default `environment.scale ?? 1` |
| `persistentTabs` | replace the four built-in persistent tabs wholesale |

### Result

| Member | Meaning |
|---|---|
| `el` | root element, already sized for the current scale |
| `model` | the `CreativeInventoryModel`; `tab`, `page`, `setTab`, `setPage`, `setQuery` are available |
| `setScale(scale)` | scale the whole widget; invalid values are ignored |
| `fitTo(container, maxScale = 4)` | fit `195×216`, clamped to `0.5 … maxScale`; returns the scale used |
| `refresh()` | repaint from current model state (e.g. after `isUnlocked` changed) |
| `dispose()` | remove the DOM, dispose icons and both models (idempotent) |

### Layout

`CREATIVE_LAYOUT` (exported as an alias of the module's `LAYOUT`) is the exact
grid from the original `styles.css`, with each group naming the rule it came
from; every number below is authored pixels at scale 1.

| Part | Geometry |
|---|---|
| shell | `195 × 216` = pager `195×24` above a `195×192` stage |
| panel | `195 × 136` at `(0, 28)` |
| title / search | title `(8, 6)`; search field `(82, 6)`, `80 × 9` |
| item grid | 9×5 at `(9, 18)`, 18 px pitch, 16×16 cells |
| survival inventory | 9×3 at `(9, 54)` |
| hotbar | 9×1 at `(9, 112)` |
| scrollbar | track `(175, 18)`, `12 × 112`; handle 12×15, proportional |
| destroy slot | `(173, 112)`, `16 × 16` |
| tabs | `26 × 32`, 27 px pitch; top row `y = 0`, bottom row `y = 160` |
| tab icons | `(5, 9)` on the top row, `(5, 7)` on the bottom |
| slot chrome | 18×18 sprite at −1, 24×24 highlight at −4 |
| panel sheets | 256×256, artwork in the top-left corner |

### Behaviour

- **Tabs page as a strip.** Ten item tabs are visible at a time; the page
  buttons above the stage page the strip (`n / m` label, disabled at the ends).
  The scrollbar and the mouse wheel page the selected item tab instead.
- **Persistent tabs.** Four built-in tabs are preset-owned chrome (`DEFAULT_PERSISTENT_TABS`):
  `hotbar` (top row, column 5), `search` (top, 6), `admin` (bottom, 5) and
  `inventory` (bottom, 6). Their titles are translatable components
  (`itemframe.creative.*` with the original Chinese fallbacks). `admin` is
  hidden by default — the original removed it in commit `79a6341` — and
  `showPersistentTabs` is how to bring it back.
- **Search tab.** Shows the search field (Escape clears it) and filters a pool
  of every item in every supplied tab through `CreativeInventoryModel`, so the
  ranked prefix-then-substring search is the model's, not a second
  implementation.
- **Click semantics.** Left click takes the full stack (`max_stack_size` or 64),
  right click takes one, shift + click is `'destroy'`; the catalogue is never
  consumed.
- **`mode: 'unlocked'`.** Every catalogue item is still drawn, but locked items
  get a lock overlay and report no pick.
- **Destroy slot.** Rendered only on the survival-inventory tab; clicking it
  calls `onPick(null, 'destroy')`.
- **Deliberate deviations.** The survival inventory and hotbar rows are empty,
  non-interactive placeholder slots: the preset has no player inventory to read.
  The admin tab is an empty grid. Slots have `aria-label`s for accessibility but
  there are **no hover tooltips**, and there is **no held item or drag** — a
  pick is reported through `onPick`, not painted on a cursor. The catalogue is
  infinite, and the original's `command_block` admin icon is a `barrier`
  because `command_block` is not in the 26.4 item catalogue.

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
  // The preset has already called model.select(recipe) when this runs.
  onFill: (recipe) => book.model.placeInto(inventory, gridSlots),
  onPonder: (recipe) => ponder.open(recipe),
});

document.body.append(book.el);
book.fitTo(container);
```

### Options

| Option | Default | Meaning |
|---|---|---|
| `index` | — | `RecipeIndex` to browse (required) |
| `environment` | — | `UiEnvironment` (required); icons fall back to text, a missing `resolveImageUrl` means no sprites |
| `station` | `'minecraft:crafting_table'` | station whose recipes are shown |
| `columns` / `rows` | `5` / `4` | visible grid; larger grids keep the authored origin and 25 px pitch and overflow the 147 px frame |
| `tags` | — | accepted but deliberately unread; `placeInto` already defaults to `index.tags` |
| `filter` | none | extra predicate applied before pagination |
| `canCraft` | always `true` | drives the craftable toggle and the slot frames; without it every recipe counts as craftable |
| `onFill(recipe)` | none | click callback, after `model.select(recipe)` |
| `onPonder(recipe)` | none | pointer-rest callback |
| `onOpenFurnace()` | none | renders the rewrite-only furnace shortcut when supplied |
| `scale` | `environment.scale ?? 1` | initial uniform scale |
| `tabs` | `DEFAULT_RECIPE_BOOK_TABS` | five category tabs; keep it at five, the strip fits no more |
| `ponderHoldMs` | `900` | rest time that fires `onPonder` |

### Result

| Member | Meaning |
|---|---|
| `el` | root element, authored 147×166 and `transform: scale()`d as one unit |
| `model` | the `RecipeBookModel`; use it for `placeInto`, `select`, `setCategory`, `setQuery` |
| `setScale(scale)` | rescale; ignores non-finite/non-positive values |
| `fitTo(container, maxScale = 4)` | fit the book, clamped to `0.25 … maxScale` |
| `setCraftableOnly(on)` | toggle the craftable filter (green check); defaults to **on** |
| `craftableOnly` | current toggle state |
| `refresh()` | re-run `canCraft` (via `model.invalidateFilters()`) and repaint |
| `dispose()` | drop listeners, icons, timers and the root; the model is sealed |

### Layout

Every authored coordinate is in a private `LAYOUT` table that cites the original
CSS rule or `recipe-book-view.js` line it came from, so the port can be diffed
against the source page instead of trusted.

| Part | Geometry | Source |
|---|---|---|
| book | `147 × 166` | `.recipe-book` |
| tabs | `35 × 27`, first `y = 3`, 27 px pitch, `x = -30` (selected `-32`) | `.recipe-tab(.selected)`, `recipe-book-view.js:89` |
| tab icons | 16×16 at `y = 5`; single centred at `x = 9`, two at `3` and `14` | `.recipe-tab-icon(.single/.left/.right)` |
| search | `(25, 13)`, `81 × 14`, 3/1 padding, 1 px border | `.recipe-search` |
| craftable toggle | `(110, 12)`, `26 × 16` (native sprite size, never stretched) | `.recipe-filter` |
| grid | `(11, 31)`, 25 px pitch, 25×25 cells, icon `(4, 4)` 16×16 | `.recipe-button`, `.recipe-icon.front`, `recipe-book-view.js:117-118` |
| pager | previous `x = 38`, next `x = 93`, `y = 137`, 12×17; label `y = 141`, width 147 | `.recipe-page-button(.previous/.next)`, `.recipe-page-number` |
| alternatives popup | 24×24 buttons, 25 px pitch, 8 px padding, 4 px nine-slice border, 4 columns (5 from 16 entries) | `.recipe-overlay(-button)`, `recipe-book-view.js:498-515` |
| furnace shortcut | `(119, 137)`, 24×24 | **rewrite-only, not vanilla geometry** |

The root has `overflow: visible` because the category tabs hang off its left
edge, and `el` is `role="dialog"` with `data-preset="recipe-book"`.

### Behaviour

- **Tabs.** Five defaults: 搜索, 装备, 建筑方块, 杂项, 红石 (`DEFAULT_RECIPE_BOOK_TABS`).
  They are keyed by the model's category ids; the all-recipes tab
  (`category: null`) clears the category and focuses the search field. Clicking
  a category the station does not have is rejected and the previous tab stays
  selected. Labels stay Chinese because the legacy site is the reference and the
  library has no translation for tab names — pass `tabs` to relabel them.
- **Search.** Filters through the model (`setQuery`) across recipe id, group,
  category and output/byproduct ids.
- **Craftable toggle.** Calls `model.setFilter` (which clears the cache, rewinds
  to page 0 and re-pages), and swaps `filter_enabled` / `filter_disabled` (the
  `furnace_filter_*` variants on furnace/smoker stations). It shows green check /
  grey X slot frames per recipe from `canCraft`.
- **Pager.** Label is `page+1 / maxPage+1`; arrows are hidden at the ends and
  the label hides for a single page.
- **Fill and ponder.** Left click selects the recipe (the preset calls
  `model.select`) and then calls `onFill(recipe)`; the preset never places items
  itself. Resting the pointer for `ponderHoldMs` (900 ms) calls `onPonder(recipe)`
  and suppresses the click that would otherwise follow.
- **Alternatives popup.** Right-click a recipe to list other recipes for the same
  result; picking one selects it and calls `onFill`. The popup owns and disposes
  its own icons, and closes when the set changes.
- **Furnace shortcut.** `onOpenFurnace` renders a 24×24 overlay button in the
  panel's bottom-right; it is an affordance added by the rewrite, not vanilla
  geometry.
- **Refresh after inventory changes.** The model caches its filtered list; after
  moving items, call `refresh()` so a craftable-only view is re-evaluated.

## See also

- [Presets](presets.md) — `ScreenDefinition`, furnace simulation, the data models
- [The GUI system](ui.md) — `ScreenView`, `GuiLayer`, tooltips, hold gesture, modal
- [Inventory](inventory.md) — the state the host fills and reads
