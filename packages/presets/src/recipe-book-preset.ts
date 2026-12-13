/**
 * Recipe-book preset: the vanilla book as a host-agnostic DOM panel.
 *
 * `recipe-book.ts` owns the data half (categories, search, paging, placement);
 * this module is the other half: the 147×166 panel, its tabs, the 5×4 grid, the
 * pager, the craftable filter, the recipe-alternatives popup and one gesture
 * (click a recipe to fill the grid).
 *
 * Six decisions shaped the code:
 *
 * 1. **Placement is a policy the preset can own, and it is the default.** When
 *    the caller passes an `inventory` and `gridSlots`, `placement` defaults to
 *    `'preset'`: the book applies the original page's crafting-grid policy —
 *    clicking the recipe already in the grid adds *another set* on top of it,
 *    clicking a different recipe first returns the grid to storage, and a cycle
 *    that cannot place everything is refused without consuming materials.
 *    `placement: 'host'` keeps the older contract where the book only selects
 *    the recipe and calls `onFill(recipe)`, leaving "fill" to the host. Without
 *    an inventory there is nothing to place into, so `'host'` is the default.
 *    The policy lives here because it is the same for every host and was
 *    previously re-derived (and subtly mis-derived) by each one.
 * 2. **Pixels come from the original stylesheet, not from this file.** Every
 *    authored coordinate lives in {@link LAYOUT} with the selector it came from.
 *    The legacy page guessed several of these (a 24×24 filter box around a 26×16
 *    sprite, a 100px search field at 2,2); this preset uses the real values.
 * 3. **One scaled unit.** The authored 147×166 layer is transformed by a single
 *    `scale()`, exactly like `ScreenView`'s GUI layer. Shapes and inline labels
 *    therefore stay pixel-aligned at every zoom. The root *around* that layer is
 *    only the scaled footprint, so normal document flow reserves the space the
 *    book actually paints.
 * 4. **Tooltips are the document's, not the book's.** Hover text for tabs, pager,
 *    filter, recipe cells and alternatives goes through the shared
 *    `TooltipManager`, so the book draws the same box as an item slot. A private
 *    tooltip element would be a second, differently styled tooltip on screen.
 *    Multi-recipe items need two extra lines (a gray count and a white
 *    right-click hint); both travel as `minecraft:lore` TextComponents on the
 *    synthetic display stack, the manager's one multi-line channel, so the box
 *    still belongs to the shared manager.
 * 5. **CSS owns every visual rule.** All static chrome lives in
 *    `presets.css`; this file only writes custom properties
 *    (`--if-x`, `--if-w`, `--if-texture`, ...) and `data-*` state, so a host page
 *    can restyle or re-skin the book from a class selector instead of fighting
 *    inline styles. A recipe the player cannot craft carries a static
 *    `__recipe-uncraftable` class (plus `data-craftable="false"`) that the
 *    stylesheet dims into the original page's ghost.
 * 6. **Text is translated, never hard-coded.** Filter and pager labels come from
 *    the library's `UI_TEXT` table, the book's own copy (title, search field,
 *    tab names, recipe-count line) from a `UiTextSpec` table in this file, and
 *    `uiText(locale, …)` picks the English or Chinese fallback for the active
 *    locale. The count badge is opt-in: the original book shows only the result
 *    icon, and a host that wants the number passes `showCounts: true`.
 *
 * ```ts
 * // The original behaviour is the default once a grid is supplied:
 * const gridSlots = ['craft.0', 'craft.1', 'craft.2', 'craft.3', 'craft.4',
 *   'craft.5', 'craft.6', 'craft.7', 'craft.8'];
 * const book = createRecipeBookPreset({
 *   index: app.recipes.index,
 *   environment: { createIcon, resolveImageUrl, locale: app.locale },
 *   inventory,
 *   gridSlots,
 *   canCraft: (recipe) => canCraftFromInventory(recipe),
 *   onFill: (recipe) => playClick(recipe), // optional: placement already ran
 * });
 *
 * // Or leave placement to the host:
 * const hostPlaced = createRecipeBookPreset({
 *   index: app.recipes.index,
 *   environment,
 *   placement: 'host',
 *   onFill: (recipe) => hostPlaced.model.placeInto(inventory, gridSlots),
 * });
 * ```
 */

import {
  humanizePath,
  idPath,
  type ItemStack,
  type TextComponent,
  type TextComponentObject,
} from '@itemframe/core';
import type { InventoryState, SlotId } from '@itemframe/inventory';
import {
  canPlaceRecipe,
  matchRecipe,
  placeRecipe,
  type Ingredient,
  type Recipe,
  type RecipeGrid,
  type RecipeIndex,
  type TagMap,
} from '@itemframe/recipes';
import {
  SearchInput,
  TooltipManager,
  UI_TEXT,
  cls,
  plainTextOf,
  uiText,
  type IconHandle,
  type UiEnvironment,
  type UiTextSpec,
} from '@itemframe/ui';

import { RecipeBookModel, inferRecipeGrid, type RecipeCollection } from './recipe-book.ts';

// --------------------------------------------------------------- geometry

/**
 * Authored geometry the DOM half must hand over at runtime.
 *
 * Numbers that JavaScript has to compute with (the grid pitch, the pager x
 * positions, the popup pitch) live here; numbers that only CSS consumes (static
 * paddings, the 27px tab pitch, the 4px overlay border) live in `presets.css`
 * next to the rule they style. That split means each authored pixel has exactly
 * one source, so the table and the stylesheet cannot drift apart.
 *
 * Every group names the original selector so a future reader can diff it against
 * the source page instead of trusting the port.
 */
const LAYOUT = {
  /** `.recipe-book` — the authored panel box. */
  book: { width: 147, height: 166 },

  /**
   * `.recipe-tab` / `.recipe-tab.selected` and `recipe-book-view.js:89`
   * (`top = 3 + 27 * index`). Tabs hang off the panel's left edge; the selected
   * one slides 2px further out (its sprite has the wider border). The uniform
   * 35×27 size and the 27px pitch are applied by the stylesheet.
   */
  tab: { x: -30, selectedX: -32, width: 35, height: 27 },

  /**
   * `.recipe-tab-icon` plus `.recipe-tab-icon.single` / `.left` / `.right`.
   * The original draws one icon centred, or two side by side (equipment and
   * misc tabs in the legacy page): one 16×16 sprite centred in the 35×27 tab
   * (`(35 - 16) / 2 = 9`), two flanking it with a 3px outer margin each
   * (`3` and `35 - 16 - 5 = 14`), both 5px down so they sit on the sprite's
   * icon row.
   */
  tabIcon: { singleX: 0, leftX: 3, rightX: -4, y: 0, size: 16 },

  /**
   * `.recipe-search` — the real 81×14 box at 25,13. The legacy rewrite used a
   * 100×14 box at 2,2, which is why its search field stuck out of the sprite
   * frame. Its 1px border and 1px 3px padding are static stylesheet rules.
   */
  search: { x: 25, y: 13, width: 81, height: 14 },

  /**
   * `.recipe-filter` — the craftable-only toggle, drawn at its native 26×16
   * sprite size. The legacy rewrite forced a 24×24 box onto the 26×16 sprite,
   * squashing it.
   */
  filter: { x: 110, y: 12, width: 26, height: 16 },

  /**
   * `.recipe-button` and `recipe-book-view.js:117-118`
   * (`left = 11 + 25 * column`, `top = 31 + 25 * row`). The legacy rewrite had
   * the grid at 11,28 — one row too high, which read as a misaligned search box.
   */
  grid: { x: 11, y: 31, pitch: 25, size: 25 },

  /** `.recipe-icon.front` — the 16×16 output icon centred in a 25×25 button. */
  recipeIcon: { x: 0, y: 0, size: 16 },

  /**
   * `.recipe-page-button` / `.recipe-page-button.previous` / `.next` and
   * `.recipe-page-number`. The stylesheet is authoritative here: previous is at
   * x=38 and next at **x=93** (the legacy rewrite's 97 was a guess).
   */
  pager: { previousX: 38, nextX: 93, y: 137, width: 12, height: 17, labelY: 141, labelWidth: 147 },

  /**
   * `.recipe-overlay` / `.recipe-overlay-button` — the "other recipes for this
   * result" popup. Buttons are native 24×24; `recipe-book-view.js:498-515` adds
   * the 25px pitch, 8px padding (4px border on each side) and 1px first-row
   * offset. The panel is the `overlay_recipe` nine-slice (26.4 `.mcmeta`: 32×32
   * source, 4px border); that static 4px border is a stylesheet rule.
   */
  overlay: {
    buttonSize: 24,
    pitch: 25,
    padding: 8,
    maxColumns: 4,
    maxColumnsLarge: 5,
    largeThreshold: 16,
    buttonY: 1,
    /**
     * `.recipe-overlay-button .mini-icon` and `recipe-book.js:817`
     * (`appendMiniIcon`). The original removes the option's single output icon and
     * draws one mini icon per ingredient, so each alternative reads as a crafting
     * grid preview. A 16px icon is scaled to 6px around its centre, which puts its
     * visible top-left 5px inside its box; the original positions the box at
     * `5 + 7*cell - 8 = 7*cell - 3`, i.e. the visible 6px icon at `2 + 7*cell`.
     */
    miniGrid: 3,
    miniPitch: 7,
    miniScale: 0.375,
    miniOrigin: -3,
    miniIconSize: 16,
  },
} as const;

/** Authored grid defaults: the original book is 5 wide and 4 tall. */
// Five columns by four rows, twenty recipes per page: `left = 11 + 25*(i % 5)`,
// `top = 31 + 25*floor(i / 5)` in the original implementation, which is also where
// the pager at y=137 stops colliding with the grid.
const DEFAULT_COLUMNS = 5;
const DEFAULT_ROWS = 4;

/**
 * The recipe-book sheet is 256×256 in 26.4; the 147×166 panel occupies its
 * top-left corner, so the background is cropped at the sheet size.
 */
const BOOK_SHEET_SIZE = 256;

/** 26.4 texture ids. Sprite names are used directly so a pack override applies. */
const SPRITES = {
  /** 256×256 sheet whose top-left 147×166 is the panel (`.recipe-book`). */
  background: 'minecraft:gui/recipe_book',
  tab: 'minecraft:gui/sprites/recipe_book/tab',
  tabSelected: 'minecraft:gui/sprites/recipe_book/tab_selected',
  slotCraftable: 'minecraft:gui/sprites/recipe_book/slot_craftable',
  slotUncraftable: 'minecraft:gui/sprites/recipe_book/slot_uncraftable',
  slotManyCraftable: 'minecraft:gui/sprites/recipe_book/slot_many_craftable',
  slotManyUncraftable: 'minecraft:gui/sprites/recipe_book/slot_many_uncraftable',
  pageForward: 'minecraft:gui/sprites/recipe_book/page_forward',
  pageBackward: 'minecraft:gui/sprites/recipe_book/page_backward',
  /**
   * 26.4 ships `*_highlighted` variants for the pager and the filter (verified in
   * the 26.4 pack), and that is what the original stylesheet's `:hover` rules
   * swap in. Packs that lack them fall back to a brightness filter, the original
   * `.recipe-tab:hover` treatment.
   */
  pageForwardHighlighted: 'minecraft:gui/sprites/recipe_book/page_forward_highlighted',
  pageBackwardHighlighted: 'minecraft:gui/sprites/recipe_book/page_backward_highlighted',
  filterEnabled: 'minecraft:gui/sprites/recipe_book/filter_enabled',
  filterDisabled: 'minecraft:gui/sprites/recipe_book/filter_disabled',
  filterEnabledHighlighted: 'minecraft:gui/sprites/recipe_book/filter_enabled_highlighted',
  filterDisabledHighlighted: 'minecraft:gui/sprites/recipe_book/filter_disabled_highlighted',
  /** Furnace-family stations get the flame icon variant, as in 26.4. */
  furnaceFilterEnabled: 'minecraft:gui/sprites/recipe_book/furnace_filter_enabled',
  furnaceFilterDisabled: 'minecraft:gui/sprites/recipe_book/furnace_filter_disabled',
  furnaceFilterEnabledHighlighted:
    'minecraft:gui/sprites/recipe_book/furnace_filter_enabled_highlighted',
  furnaceFilterDisabledHighlighted:
    'minecraft:gui/sprites/recipe_book/furnace_filter_disabled_highlighted',
  /** Recipe-alternatives button backgrounds, one per recipe family. */
  craftingOverlay: 'minecraft:gui/sprites/recipe_book/crafting_overlay',
  craftingOverlayDisabled: 'minecraft:gui/sprites/recipe_book/crafting_overlay_disabled',
  furnaceOverlay: 'minecraft:gui/sprites/recipe_book/furnace_overlay',
  overlayRecipe: 'minecraft:gui/sprites/recipe_book/overlay_recipe',
  /** 26.4 name first, legacy name second (older packs only had the latter). */
  textField: ['minecraft:gui/sprites/widget/text_field', 'minecraft:gui/widget/text_field'],
  textFieldHighlighted: [
    'minecraft:gui/sprites/widget/text_field_highlighted',
    'minecraft:gui/widget/text_field_highlighted',
  ],
} as const;

/** Cooking recipes get the furnace alternatives sprite; everything else the crafting one. */
const COOKING_KINDS: ReadonlySet<string> = new Set([
  'smelting',
  'blasting',
  'smoking',
  'campfire_cooking',
]);

// -------------------------------------------------------------------- text

/**
 * Book-chrome strings the library does not own.
 *
 * `UI_TEXT` covers the strings the library shares with other widgets (the pager
 * and the filter); the book's own copy — its title, search field, multi-recipe
 * tooltip and alternatives hint — lives here. Every entry is an ordinary
 * `UiTextSpec`, so a host can translate the whole panel by shipping the same keys
 * in its language pack, and `uiText()` falls back to English or Chinese for the
 * active locale. `%s` placeholders are replaced left to right.
 */
const BOOK_TEXT = {
  /** Dialog label announced by assistive technology. */
  title: { key: 'itemframe.recipe_book.title', en: 'Recipe Book', zh: '配方书' },
  /** Placeholder of the filter/search field. */
  searchPlaceholder: {
    key: 'itemframe.recipe_book.search_placeholder',
    en: 'Search...',
    zh: '搜索...',
  },
  /** Accessible name for the search field. */
  searchLabel: {
    key: 'itemframe.recipe_book.search_label',
    en: 'Search recipes',
    zh: '搜索配方',
  },
  /**
   * Gray first line of a multi-recipe tooltip: how many recipes produce the item.
   *
   * Not a vanilla key — the game has no per-item recipe count — so the preset
   * owns the key; `%s` is the number of displayed recipes.
   */
  recipeCount: {
    key: 'itemframe.recipe_book.recipe_count',
    en: '%s recipes',
    zh: '共 %s 个配方',
  },
  /**
   * White second line of a multi-recipe tooltip.
   *
   * This is the vanilla key (and the shipped `en_us` / `zh_cn` values), so a pack
   * that already localises `gui.recipebook.moreRecipes` overrides the fallback
   * here; the fallbacks only matter for a bare host or a locale-less test.
   */
  moreRecipes: {
    key: 'gui.recipebook.moreRecipes',
    en: 'Right-Click for more',
    zh: '单击鼠标右键获取更多信息',
  },
} satisfies Record<string, UiTextSpec>;

/**
 * Default tab labels.
 *
 * Tab names are part of the book's own chrome, so they get their own table
 * instead of a library entry: the keys follow the `category.<id>` form and
 * {@link DEFAULT_RECIPE_BOOK_TABS} attaches each spec to its tab. A host that
 * replaces the strip can keep using plain `label` strings (see
 * {@link RecipeBookTab.text}).
 */
const TAB_TEXT = {
  search: { key: 'itemframe.recipe_book.category.search', en: 'Search', zh: '搜索' },
  equipment: {
    key: 'itemframe.recipe_book.category.equipment',
    en: 'Equipment',
    zh: '装备',
  },
  building: {
    key: 'itemframe.recipe_book.category.building',
    en: 'Building Blocks',
    zh: '建筑方块',
  },
  misc: { key: 'itemframe.recipe_book.category.misc', en: 'Miscellaneous', zh: '杂项' },
  redstone: {
    key: 'itemframe.recipe_book.category.redstone',
    en: 'Redstone',
    zh: '红石',
  },
} satisfies Record<string, UiTextSpec>;

// ------------------------------------------------------------------- tabs

/**
 * One tab of the book.
 *
 * `category: null` is the "everything / search" tab; the others mirror the
 * model's category ids. `icons` holds one or two item ids: the legacy page drew
 * two 16×16 icons on the equipment and misc tabs, and the tab sprite is wide
 * enough for both.
 */
export interface RecipeBookTab {
  /** Stable id used as `data-tab` and as the `tabs` option key. */
  readonly id: string;
  /**
   * Accessible label; also used as the button tooltip.
   *
   * Used verbatim for host-supplied tabs. The default tabs additionally carry
   * {@link RecipeBookTab.text}, in which case this is only the English fallback.
   */
  readonly label: string;
  /**
   * Translation spec for {@link RecipeBookTab.label}.
   *
   * Optional: a host passing its own strip can omit it and keep `label` as
   * literal text, while the preset resolves the default tabs for the active
   * locale through `uiText()`.
   */
  readonly text?: UiTextSpec;
  /** Item ids drawn inside the tab (one or two; extra entries are ignored). */
  readonly icons: readonly string[];
  /** Model category id, or `null` for the all-recipes tab. */
  readonly category: string | null;
}

/**
 * The original page's tabs, in its order: search / equipment / building /
 * misc / redstone.
 *
 * Labels are English fallbacks with a {@link TAB_TEXT} spec attached, so the
 * preset can render them in the active locale (the legacy site hard-coded the
 * Chinese ones). Icons are the original item choices, including the two-icon
 * tabs.
 */
export const DEFAULT_RECIPE_BOOK_TABS: readonly RecipeBookTab[] = [
  { id: 'search', label: TAB_TEXT.search.en, text: TAB_TEXT.search, icons: ['minecraft:compass'], category: null },
  {
    id: 'equipment',
    label: TAB_TEXT.equipment.en,
    text: TAB_TEXT.equipment,
    icons: ['minecraft:iron_axe', 'minecraft:golden_sword'],
    category: 'equipment',
  },
  {
    id: 'building',
    label: TAB_TEXT.building.en,
    text: TAB_TEXT.building,
    icons: ['minecraft:bricks'],
    category: 'building',
  },
  {
    id: 'misc',
    label: TAB_TEXT.misc.en,
    text: TAB_TEXT.misc,
    icons: ['minecraft:lava_bucket', 'minecraft:apple'],
    category: 'misc',
  },
  {
    id: 'redstone',
    label: TAB_TEXT.redstone.en,
    text: TAB_TEXT.redstone,
    icons: ['minecraft:redstone'],
    category: 'redstone',
  },
];

// ---------------------------------------------------------------- options

/**
 * One slot of a ghost preview.
 *
 * The host paints `item` over `slotId` and marks the slot as a ghost; the real
 * grid contents stay untouched, so the preview disappears on the first click.
 */
export interface GhostPlacement {
  readonly slotId: SlotId;
  readonly item: ItemStack;
}

/** Options for {@link createRecipeBookPreset}. */
export interface RecipeBookPresetOptions {
  /** Recipe data to browse. */
  readonly index: RecipeIndex;
  /** Host services: icon factory, texture URL resolver and locale. */
  readonly environment: UiEnvironment;
  /** Station whose recipes are shown; defaults to the crafting table. */
  readonly station?: string;
  /**
   * Visible grid width; defaults to 5 (the original book's layout).
   *
   * Larger grids keep the authored origin and 25px pitch and only add cells, so
   * e.g. a 9-wide grid overflows the 147px sprite frame — that is the host's
   * choice; the 5×4 default reproduces the original page exactly.
   */
  readonly columns?: number;
  /** Visible grid height; defaults to 4 (see {@link RecipeBookPresetOptions.columns}). */
  readonly rows?: number;
  /**
   * Tag expansion for ingredient matching and `RecipeBookModel.placeInto`.
   *
   * Defaults to `index.tags` (which `placeInto` also defaults to). Kept as an
   * option so a host building one options object for the preset and its own
   * placement call does not have to pass tags twice.
   */
  readonly tags?: TagMap;
  /** Extra predicate applied before pagination, in addition to the craftable toggle. */
  readonly filter?: (recipe: Recipe) => boolean;
  /** Rotation period for grouped recipes (vanilla `group`), in ms. Defaults to 1500. */
  readonly cycleMs?: number;
  /** Clock for the rotation; defaults to `Date.now`. Injectable for tests. */
  readonly now?: () => number;
  /** Whether the player can craft a recipe; drives the toggle and the slot frames. */
  readonly canCraft?: (recipe: Recipe) => boolean;
  /**
   * Called after a placement cycle, with the recipe that was clicked.
   *
   * In `'host'` placement mode this fires on every click, because the host is the
   * one doing the filling. In `'preset'` mode it fires only when the cycle
   * actually placed items — so a host can play a sound or refresh its widgets
   * without guessing whether placement succeeded — and it fires once per cycle,
   * not once per internal step.
   */
  onFill?(recipe: Recipe): void;

  /**
   * Ghost preview of a recipe the player cannot craft.
   *
   * Called with the slot/item list when placement fails for want of materials, and
   * with `null` whenever the preview should be cleared (a successful placement, a
   * different recipe, or disposal). The host paints it over its own crafting screen
   * (`ScreenPreset.showGhostRecipe`); clicking a slot clears it.
   */
  onGhostRecipe?(placements: readonly GhostPlacement[] | null): void;
  /**
   * Draw the output count as a badge on recipe icons.
   *
   * Defaults to `false` because the original book shows only the result icon:
   * a count badge is information the vanilla page deliberately leaves to the
   * tooltip, so a host that wants it opts in. With the option off the preset
   * creates no badge element at all, so neither the class nor a stray number
   * ends up in the DOM; the cell tooltip still reports the stack count.
   */
  readonly showCounts?: boolean;
  /**
   * Who applies the placement policy.
   *
   * **Defaults to `'preset'` when both {@link RecipeBookPresetOptions.inventory}
   * and {@link RecipeBookPresetOptions.gridSlots} are supplied**, reproducing the
   * original page out of the box; otherwise it defaults to `'host'`. This is why
   * the site passes both options and gets the preset's own placement without
   * naming it.
   *
   * `'preset'` moves the original page's crafting-grid policy into the book:
   *
   * - clicking the recipe already in the grid adds **one more set** on top of it,
   *   so clicking twice prepares two crafts per cell;
   * - clicking a recipe that does not match the grid first returns the grid
   *   contents to the player inventory, then fills the new recipe;
   * - if storage cannot take the returned items, the cycle fails and nothing is
   *   lost or placed; a recipe whose materials are short leaves the grid empty
   *   and storage untouched (all-or-nothing, like the original);
   * - {@link RecipeBookPresetOptions.onFill} fires once per successful cycle.
   *
   * This requires {@link RecipeBookPresetOptions.inventory} and
   * {@link RecipeBookPresetOptions.gridSlots}; the preset never guesses a grid,
   * so naming `'preset'` without them throws at construction.
   *
   * `'host'` preserves the preset's original contract: the book selects the
   * recipe and calls {@link RecipeBookPresetOptions.onFill}, and the host fills
   * its own grid (usually `model.placeInto`). Pass it explicitly to keep that
   * behaviour while still handing the book an inventory for `canCraft`.
   */
  readonly placement?: 'host' | 'preset';
  /**
   * Inventory the `'preset'` placement policy reads and writes.
   *
   * Supplying this **together with {@link RecipeBookPresetOptions.gridSlots}**
   * selects `placement: 'preset'` by default; pass `placement: 'host'` to keep
   * the host-owned contract. The preset does not bind the inventory to a screen
   * or own its lifecycle: the host still creates the `SlotBinding`, paints the
   * slots and calls {@link RecipeBookPreset.refresh} after external changes.
   * This option exists so the *policy* can be shared, not the binding.
   */
  readonly inventory?: InventoryState;
  /**
   * Row-major crafting-grid slot ids used by the `'preset'` placement policy.
   *
   * Its length decides the grid shape (see `inferRecipeGrid`: 4 → 2×2, 9 → 3×3),
   * so it must match the screen the book is attached to. The result slot is not
   * part of this list. Supplying this together with
   * {@link RecipeBookPresetOptions.inventory} selects `placement: 'preset'` by
   * default.
   */
  readonly gridSlots?: readonly SlotId[];
  /**
   * The crafting result slot.
   *
   * Included in the ghost preview when the recipe cannot be crafted; the real
   * result slot is unaffected.
   */
  readonly resultSlot?: SlotId;
  /**
   * Slots that count as storage when the `'preset'` policy consumes ingredients
   * or returns displaced grid items.
   *
   * Defaults to every non-grid slot with role `player-inventory`; when the
   * inventory has no such slot, every non-grid, non-result slot qualifies. Grid,
   * result and output slots are never storage, matching
   * `RecipeBookModel.placeInto`.
   */
  readonly storageSlots?: readonly SlotId[];
  /**
   * Per-item stack limit used when the `'preset'` policy adds another set to an
   * occupied grid cell.
   *
   * Defaults to the inventory's own `StackLimitResolver`, so a stack of 16
   * snowballs stops at 16 like it does in game. `RecipeBookModel.placeInto`
   * defaults to 64 because it does not know the inventory's limits.
   */
  readonly stackLimit?: number | ((id: string) => number);
  /**
   * Opens the host's furnace view.
   *
   * Kept for API compatibility with the legacy rewrite, which drew its own
   * shortcut button in the book's bottom-right corner. That button was never part
   * of the original page (its stylesheet has no rule for it), so the preset no
   * longer renders it: opening the furnace is the host's affordance now.
   */
  onOpenFurnace?(): void;
  /** Initial uniform scale; defaults to `environment.scale ?? 1`. */
  readonly scale?: number;
  /**
   * GUI scale for tooltips, when it differs from the preset's own scale.
   *
   * The book is often dropped into a scaled layer (`GuiLayer`) and keeps `scale: 1`
   * because the layer's CSS transform does the scaling. Tooltips live on
   * `document.body`, outside that transform, so they need the host's effective
   * scale — otherwise the first hover after a reload draws a 1× tooltip over a 4× GUI.
   */
  readonly getTooltipScale?: () => number;
  /**
   * Custom tab strip; defaults to {@link DEFAULT_RECIPE_BOOK_TABS}.
   *
   * The authored strip fits five 27px tabs (y = 3…138); more tabs would run into
   * the pager, so hosts that customise the strip should keep it at five.
   */
  readonly tabs?: readonly RecipeBookTab[];
}

/** The mounted recipe book. */
export interface RecipeBookPreset {
  /**
   * Root element. It reserves the *scaled footprint* of the authored 147×166
   * panel (`calc(147px * var(--if-scale))`), while the panel itself lives on an
   * inner layer that carries the `scale()` transform.
   */
  readonly el: HTMLElement;
  /** The DOM-free model, exposed so the host can call `placeInto` on fill. */
  readonly model: RecipeBookModel;
  /** Rescale the whole panel as one unit. */
  setScale(scale: number): void;
  /** Fit the panel into `container`, never above `maxScale`; returns the scale used. */
  fitTo(container: HTMLElement, maxScale?: number): number;
  /** Toggle the craftable-only filter (green check) and re-page the model. */
  setCraftableOnly(on: boolean): void;
  /** Current state of the craftable-only toggle. */
  readonly craftableOnly: boolean;
  /** Re-run the craftable predicate (after the host inventory changed) and repaint. */
  refresh(): void;
  /** Drop every listener, tooltip registration, icon and the root element. */
  dispose(): void;
}

// --------------------------------------------------------------- utilities

/**
 * Structural copy of `@itemframe/ui`'s tooltip contract.
 *
 * `SlotTooltip` is the type `TooltipManager.register` expects, but the UI package
 * does not export it yet, so this local shape keeps the preset honest without
 * reaching for an internal import. It is structurally assignable both ways.
 */
interface RecipeTooltip {
  readonly stack: ItemStack | null;
  readonly description?: string;
}

/** No predicate supplied means "everything is craftable" — documented default. */
const ALWAYS_CRAFTABLE = (): boolean => true;

/** Display name for a recipe: its first output, localised when a locale exists. */
function recipeTitle(recipe: Recipe, environment: UiEnvironment): string {
  const output = recipe.outputs[0];
  if (!output) return recipe.id;
  const name = environment.locale?.itemName(output.id) ?? humanizePath(idPath(output.id));
  return output.count > 1 ? `${name} ×${output.count}` : name;
}

/** True for the furnace-family kinds, which use the furnace alternatives sprite. */
function isCookingRecipe(recipe: Recipe): boolean {
  return COOKING_KINDS.has(recipe.kind);
}

/** Walk up the DOM tree; `Node.contains` is not available in every test shim. */
function isInside(node: Node | null, container: HTMLElement): boolean {
  let current: Node | null = node;
  while (current) {
    if (current === container) return true;
    current = current.parentNode;
  }
  return false;
}

/** One prebuilt recipe button; the model swaps what it shows on each page. */
interface RecipeCell {
  readonly button: HTMLButtonElement;
  readonly icon: IconHandle;
  /** Badge element, or `null` when the book was created without `showCounts`. */
  readonly count: HTMLSpanElement | null;
  readonly left: number;
  readonly top: number;
}

/** A mounted tab, kept so tab switching can restyle the whole strip. */
interface TabView {
  readonly definition: RecipeBookTab;
  readonly button: HTMLButtonElement;
}

/**
 * Build a recipe book panel.
 *
 * The returned root reserves the scaled footprint of the vanilla 147×166 panel
 * and the panel itself is scaled as one unit on an inner layer, so the host can
 * put it in normal document flow next to other content and drop the scale into
 * any `aspect-ratio: 147 / 166` frame.
 */
export function createRecipeBookPreset(options: RecipeBookPresetOptions): RecipeBookPreset {
  const environment = options.environment;
  const doc = environment.document ?? document;
  const station = options.station ?? 'minecraft:crafting_table';
  const columns = Math.max(1, Math.floor(options.columns ?? DEFAULT_COLUMNS));
  const rows = Math.max(1, Math.floor(options.rows ?? DEFAULT_ROWS));
  const tabs = options.tabs && options.tabs.length > 0 ? options.tabs : DEFAULT_RECIPE_BOOK_TABS;
  const canCraft = options.canCraft ?? ALWAYS_CRAFTABLE;
  const baseFilter = options.filter ?? null;
  const onFill = options.onFill;
  const showCounts = options.showCounts === true;
  // 26.4 ships station-specific filter icons; the legacy page only ever showed
  // the crafting variant because it only ever opened a crafting book.
  const furnaceStation = /furnace|smoker/.test(idPath(station));

  // The original page's placement beats the old "ask the host" contract, so a
  // caller that hands the book both halves of a grid gets the preset policy by
  // default. Naming `'host'` opts out; naming `'preset'` without a grid throws
  // below instead of silently doing nothing on the first click.
  const hasPlacementTargets = Boolean(
    options.inventory && options.gridSlots && options.gridSlots.length > 0,
  );
  const placementMode = options.placement ?? (hasPlacementTargets ? 'preset' : 'host');
  if (placementMode !== 'host' && placementMode !== 'preset') {
    throw new Error(`recipe-book placement must be "host" or "preset", got "${String(placementMode)}"`);
  }
  if (placementMode === 'preset') {
    // Fail at construction instead of silently doing nothing on the first click:
    // a misconfigured self-placing book would otherwise look like a broken button.
    if (!options.inventory) {
      throw new Error('recipe-book placement "preset" needs an inventory');
    }
    if (!options.gridSlots || options.gridSlots.length === 0) {
      throw new Error('recipe-book placement "preset" needs at least one grid slot id');
    }
  }
  const placementInventory = placementMode === 'preset' ? options.inventory : undefined;
  const placementGridSlots = placementMode === 'preset' ? options.gridSlots : undefined;
  const placementGridSet = new Set<SlotId>(placementGridSlots ?? []);

  // Every tooltip in the book comes from the document's single manager, so the
  // hover box is the same one item slots use.
  const tooltips = TooltipManager.for(doc, environment.locale, environment);
  const tooltipRegistrations: { dispose(): void }[] = [];
  function registerTooltip(el: HTMLElement, provider: () => RecipeTooltip | null): void {
    tooltipRegistrations.push(
      tooltips.register(el, provider, {
        scale: () => options.getTooltipScale?.() ?? currentScale,
      }),
    );
  }

  /**
   * Resolve one of the book's strings for the active locale.
   *
   * `uiText` supplies the component and the English/Chinese fallback, then
   * `plainTextOf` resolves its `translate` key against the host's locale first.
   * That order matters: a pack that defines the key wins, and a pack that does
   * not falls back to the language the fallback was chosen for, never to the
   * bare key.
   */
  function bookText(spec: UiTextSpec, values: readonly string[] = []): string {
    return plainTextOf(uiText(environment.locale, spec, values), environment.locale);
  }

  /**
   * Label for one tab: the translation spec when the tab has one (the default
   * strip always does), else the host's literal `label`.
   */
  function tabLabel(definition: RecipeBookTab): string {
    return definition.text ? bookText(definition.text) : definition.label;
  }

  let craftableOnly = true;
  let disposed = false;
  let currentScale = 1;
  let activeTabId = tabs[0].id;

  /**
   * The model predicate: the host's `filter` plus, when enabled, "only recipes
   * the player can craft". Both are re-created per call so `setFilter` gets a
   * fresh closure after a toggle.
   */
  function combinedFilter(): ((recipe: Recipe) => boolean) | null {
    if (!craftableOnly) return baseFilter;
    if (baseFilter === null) return canCraft;
    return (recipe) => baseFilter(recipe) && canCraft(recipe);
  }

  /**
   * The recipes a visible slot offers right now.
   *
   * This is the same predicate the model applies to decide what a grouped slot
   * rotates through: with "only craftable" on, a group is narrowed to its craftable
   * entries, and the count, the tooltip and the right-click popup all follow that
   * narrowed list. A group that narrows to one entry behaves like a single recipe.
   */
  function visibleEntries(collection: RecipeCollection | null | undefined): readonly Recipe[] {
    if (!collection) return [];
    const filter = combinedFilter();
    if (filter === null) return collection.entries;
    const passing = collection.entries.filter((candidate) => filter(candidate));
    return passing.length > 0 ? passing : collection.entries;
  }

  const model = new RecipeBookModel({
    index: options.index,
    station,
    columns,
    rows,
    ...(options.cycleMs !== undefined ? { cycleMs: options.cycleMs } : {}),
    ...(options.now ? { now: options.now } : {}),
    // `RecipeBookOptions.filter` is optional, not nullable; `null` is the
    // model's "no predicate" sentinel only on `setFilter`.
    filter: combinedFilter() ?? undefined,
  });

  // -------------------------------------------------------------- helpers

  /**
   * BEM class inside the preset block.
   *
   * The book is one block (`.if-preset-recipe-book`) and every part is an
   * element of it (`.if-preset-recipe-book__tab`), which is what lets a page
   * target one piece of chrome without guessing at structural selectors.
   */
  function presetClass(name: string): string {
    return cls(`preset-recipe-book__${name}`);
  }

  /** Create a chrome element carrying one of the preset's BEM classes. */
  function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
  ): HTMLElementTagNameMap[K] {
    const el = doc.createElement(tag);
    el.className = className;
    return el;
  }

  /**
   * Write one authored pixel value as a custom property.
   *
   * The stylesheet owns the pixel (`left: var(--if-x, 0px)`); JS only hands over
   * the number. That is what makes the geometry overridable: an inline `left`
   * could only be beaten with `!important`, a custom property cannot be beaten at
   * all unless the page means to.
   */
  function setPx(el: HTMLElement, name: string, value: number): void {
    el.style.setProperty(name, `${value}px`);
  }

  /** Write a raw custom property (URLs, unitless values such as a tab index). */
  function setVar(el: HTMLElement, name: string, value: string): void {
    el.style.setProperty(name, value);
  }

  /** Point a positioned part at authored coordinates. */
  function place(el: HTMLElement, x: number, y: number): void {
    setPx(el, '--if-x', x);
    setPx(el, '--if-y', y);
  }

  /** Resolve a texture id through the host, treating failure as "no texture". */
  function imageUrl(id: string): Promise<string | null> {
    const resolve = environment.resolveImageUrl;
    if (!resolve) return Promise.resolve(null);
    return Promise.resolve(resolve(id)).then(
      (url) => url ?? null,
      () => null,
    );
  }

  /** First id that resolves; lets one code path support 26.4 and legacy pack names. */
  async function resolveFirst(ids: readonly string[]): Promise<string | null> {
    for (const id of ids) {
      const url = await imageUrl(id);
      if (url) return url;
    }
    return null;
  }

  const ownedIcons: IconHandle[] = [];

  /**
   * Create an item icon through the host.
   *
   * `UiEnvironment.createIcon` is optional (a headless host may not draw icons),
   * so fall back to a text placeholder instead of failing to build the panel. The
   * placeholder is built in the preset's own document and sized through
   * `--if-icon-size`, so it needs no inline width/height and follows the same
   * stylesheet contract as the rest of the chrome.
   *
   * The `className` is the styling hook: the class positions the icon and the
   * stylesheet owns the rest. `owned` icons are tracked for `dispose()`; the
   * alternatives popup owns its icons itself and disposes them on close.
   */
  function createIcon(itemId: string, size: number, className?: string, owned = true): IconHandle {
    const factory = environment.createIcon;
    let handle: IconHandle;
    if (factory) {
      handle = factory({ id: itemId, count: 1 }, className ? { size, className } : { size });
    } else {
      const el = doc.createElement('div');
      const fallback = presetClass('icon-fallback');
      el.className = className ? `${className} ${fallback}` : fallback;
      setPx(el, '--if-icon-size', size);
      const render = (stack: ItemStack | null): void => {
        el.textContent = stack ? (stack.id.split(':').pop() ?? '').slice(0, 2) : '';
      };
      render({ id: itemId, count: 1 });
      handle = {
        el,
        setStack: render,
        setSize: (next) => setPx(el, '--if-icon-size', next),
        animated: false,
        dispose: () => el.remove(),
      };
    }
    if (owned) ownedIcons.push(handle);
    return handle;
  }

  /** Place a 16×16 icon at authored coordinates inside `parent`. */
  function placeIcon(handle: IconHandle, parent: HTMLElement, x: number, y: number): void {
    place(handle.el, x, y);
    parent.append(handle.el);
  }

  /**
   * Place a scaled-down ingredient icon on an alternatives button.
   *
   * The original used a 16px icon at `scale(0.375)`, so its visible 6px box sits
   * 5px inside the element box; positioning the cell at `-3 + 7*cell` puts the
   * visible icon at `2 + 7*cell`, exactly as `appendMiniIcon` did.
   *
   * The scale lives on the cell wrapper rather than on the host's icon element: a
   * CSS 3D icon already owns its `transform`, and overwriting it would flatten
   * the icon instead of shrinking the preview.
   */
  function placeMiniIcon(handle: IconHandle, parent: HTMLElement, x: number, y: number): void {
    const { miniPitch, miniOrigin } = LAYOUT.overlay;
    const cell = element('div', presetClass('alternatives-cell'));
    place(cell, miniOrigin + x * miniPitch, miniOrigin + y * miniPitch);
    cell.append(handle.el);
    parent.append(cell);
  }

  // ------------------------------------------------------- placement policy
  //
  // `RecipeBookModel.placeInto` fills *one set* and leaves anything already in
  // the grid alone (or fails when it does not match). The original page's
  // `placeRecipe` is more than that:
  //
  //   1. if the grid already holds this recipe, add one more set on top of it;
  //   2. otherwise, return the grid to storage, then fill one fresh set;
  //   3. never consume the grid's own items as "storage".
  //
  // `placeInto` has no option for (1) or (2), so the preset implements those two
  // steps here and delegates the actual one-set layout algorithm to the model.
  // That keeps the per-cell layout/offset/tag logic in one place while the
  // cross-click policy moves into the preset, where every host gets it for free.

  /** Stack limit the policy applies to an occupied grid cell. */
  function stackLimitFor(id: string): number {
    const override = options.stackLimit;
    const resolved =
      typeof override === 'function'
        ? override(id)
        : (override ?? placementInventory?.limits.forId(id) ?? 64);
    return Number.isFinite(resolved) && resolved >= 1 ? Math.floor(resolved) : 1;
  }

  /** Everything outside the grid and the virtual result/output slots. */
  function isStorageSlot(slotId: SlotId): boolean {
    if (placementGridSet.has(slotId)) return false;
    const role = placementInventory?.getSlot(slotId)?.role;
    return role !== 'result' && role !== 'output';
  }

  /**
   * Slots displaced grid items are returned to.
   *
   * The original returned the grid to `storageSlots`, i.e. the player inventory.
   * If the host's inventory has no `player-inventory` slot (a machine-only
   * inventory, for instance), every storage slot is a target instead of refusing
   * to return anything.
   */
  const returnSlots: readonly SlotId[] = (() => {
    const inventory = placementInventory;
    if (!inventory) return [];
    if (options.storageSlots && options.storageSlots.length > 0) {
      return options.storageSlots.filter((slotId) => isStorageSlot(slotId));
    }
    const playerSlots = inventory.slotIds.filter(
      (slotId) => isStorageSlot(slotId) && inventory.getSlot(slotId)?.role === 'player-inventory',
    );
    if (playerSlots.length > 0) return playerSlots;
    return inventory.slotIds.filter(isStorageSlot);
  })();

  /** Total amount of `id` available outside the grid. */
  function storageCount(id: string): number {
    const inventory = placementInventory;
    if (!inventory) return 0;
    let total = 0;
    for (const slotId of inventory.slotIds) {
      if (!isStorageSlot(slotId)) continue;
      const stack = inventory.get(slotId);
      if (stack?.id === id) total += stack.count;
    }
    return total;
  }

  /** Remove up to `count` of `id` from storage; returns how many were removed. */
  function consumeFromStorage(id: string, count: number): number {
    const inventory = placementInventory;
    if (!inventory) return 0;
    let remaining = Math.max(0, Math.floor(count));
    let taken = 0;
    for (const slotId of inventory.slotIds) {
      if (remaining <= 0) break;
      if (!isStorageSlot(slotId)) continue;
      const stack = inventory.get(slotId);
      if (!stack || stack.id !== id) continue;
      const take = Math.min(stack.count, remaining);
      inventory.set(slotId, take >= stack.count ? null : { id: stack.id, count: stack.count - take });
      remaining -= take;
      taken += take;
    }
    return taken;
  }

  /** Capacity of one slot for `id`, honouring both the item and slot limits. */
  function slotCapacity(id: string, maxStack: number | undefined): number {
    return Math.max(1, Math.min(stackLimitFor(id), maxStack ?? Number.POSITIVE_INFINITY));
  }

  /**
   * Add `count` of `id` to the return-target slots; returns the leftover.
   *
   * Matching partial stacks are topped up before empty slots are opened, which is
   * what the original `addToTargets` did. Each write is read back so a slot's
   * `canPlace` predicate or a per-slot `maxStack` cannot make us count items that
   * never landed.
   */
  function addToStorage(id: string, count: number): number {
    const inventory = placementInventory;
    if (!inventory) return count;
    let remaining = Math.max(0, Math.floor(count));
    for (const slotId of returnSlots) {
      if (remaining <= 0) break;
      const definition = inventory.getSlot(slotId);
      if (!definition || definition.readOnly) continue;
      const current = inventory.get(slotId);
      if (!current || current.id !== id) continue;
      const room = Math.max(0, slotCapacity(id, definition.maxStack) - current.count);
      if (room <= 0) continue;
      const put = Math.min(room, remaining);
      inventory.set(slotId, { id, count: current.count + put });
      const after = inventory.get(slotId)?.count ?? current.count;
      remaining -= Math.max(0, after - current.count);
    }
    for (const slotId of returnSlots) {
      if (remaining <= 0) break;
      if (inventory.get(slotId)) continue;
      const definition = inventory.getSlot(slotId);
      if (!definition || definition.readOnly) continue;
      const put = Math.min(slotCapacity(id, definition.maxStack), remaining);
      if (put <= 0) continue;
      inventory.set(slotId, { id, count: put });
      const after = inventory.get(slotId);
      remaining -= after && after.id === id ? after.count : 0;
    }
    return remaining;
  }

  /** Snapshot the crafting grid in the shape `@itemframe/recipes` matches against. */
  function readGrid(): RecipeGrid {
    const slots = placementGridSlots ?? [];
    const shape = inferRecipeGrid(slots.length);
    const rows: (string | null)[][] = [];
    for (let y = 0; y < shape.height; y++) {
      const row: (string | null)[] = [];
      for (let x = 0; x < shape.width; x++) {
        row.push(placementInventory?.get(slots[y * shape.width + x])?.id ?? null);
      }
      rows.push(row);
    }
    return { width: shape.width, height: shape.height, slots: rows };
  }

  function gridHasItems(grid: RecipeGrid): boolean {
    return grid.slots.some((row) => row.some((id) => id !== null));
  }

  /**
   * Move every grid stack back to storage (the original's `clearGridToStorage`).
   *
   * Partial moves are kept where they landed and the caller fails the whole
   * cycle, exactly like the original: a click that cannot make room must not
   * silently drop items.
   */
  function returnGridToStorage(): boolean {
    const inventory = placementInventory;
    if (!inventory || !placementGridSlots) return false;
    let movedAll = true;
    for (const slotId of placementGridSlots) {
      const stack = inventory.get(slotId);
      if (!stack) continue;
      const leftover = addToStorage(stack.id, stack.count);
      if (leftover > 0) {
        inventory.set(slotId, { id: stack.id, count: leftover });
        movedAll = false;
      } else {
        inventory.set(slotId, null);
      }
    }
    return movedAll;
  }

  /**
   * Add one more set to a grid that already matches `recipe`.
   *
   * This is the original's `addOneSetToGrid`: every occupied cell is incremented
   * by one (cells are never merged or moved), one item of the cell's own id is
   * taken from storage per cell, and the click fails without touching the grid
   * when any cell is at its stack limit or storage is short. That is why clicking
   * the same recipe twice prepares two crafts per cell instead of a no-op.
   */
  function addOneSet(recipe: Recipe): boolean {
    const inventory = placementInventory;
    if (!inventory || !placementGridSlots) return false;
    if (!matchRecipe(recipe, readGrid(), options.tags ?? options.index.tags)) return false;
    const cells: { slotId: SlotId; stack: ItemStack }[] = [];
    for (const slotId of placementGridSlots) {
      const stack = inventory.get(slotId);
      if (stack) cells.push({ slotId, stack });
    }
    if (cells.length === 0) return false;
    // Refuse before mutating anything: a full cell means "no more sets fit", not
    // "clear the grid and start over".
    for (const cell of cells) {
      if (cell.stack.count >= stackLimitFor(cell.stack.id)) return false;
    }
    const needed = new Map<string, number>();
    for (const cell of cells) needed.set(cell.stack.id, (needed.get(cell.stack.id) ?? 0) + 1);
    for (const [id, count] of needed) {
      if (storageCount(id) < count) return false;
    }
    for (const [id, count] of needed) consumeFromStorage(id, count);
    for (const cell of cells) {
      inventory.set(cell.slotId, { id: cell.stack.id, count: cell.stack.count + 1 });
    }
    return true;
  }

  /** Options passed through to `RecipeBookModel.placeInto`. */
  function placementOptions(): { tags?: TagMap; stackLimit?: number | ((id: string) => number) } {
    return {
      ...(options.tags ? { tags: options.tags } : {}),
      ...(options.stackLimit ? { stackLimit: options.stackLimit } : {}),
    };
  }

  /**
   * Apply the original placement policy; reports whether the cycle placed items.
   *
   * Order matters: trying to add a set first is what makes a repeated click
   * craft more, while returning the grid first is what lets a click switch
   * recipes without dropping the old ingredients.
   *
   * The fresh-fill step pre-checks `canPlaceRecipe` instead of relying on
   * `placeInto`'s best-effort partial fill: the original computed a complete
   * assignment and showed a ghost preview when ingredients were missing, so it
   * never left a half-filled grid behind. The grid has already been emptied at
   * that point, so a shortage leaves the returned items in storage and nothing in
   * the grid — the same end state as the original's failed placement.
   */
  /**
   * Slot-by-slot plan of a recipe, ignoring what the player owns.
   *
   * Replays `placeRecipe` on a virtual grid with unlimited availability: placement
   * then resolves tags and multi-option ingredients exactly like a real fill would,
   * and the writes are the ghost preview.
   */
  function ghostPlan(recipe: Recipe): GhostPlacement[] | null {
    if (!placementGridSlots || placementGridSlots.length === 0) return null;
    const shape = inferRecipeGrid(placementGridSlots.length);
    const cells = new Map<string, ItemStack>();
    const tags = options.tags ?? options.index.tags;
    placeRecipe({
      recipe,
      grid: shape,
      getStack: (x, y) => cells.get(`${x},${y}`) ?? null,
      setStack: (x, y, stack) => {
        const key = `${x},${y}`;
        if (stack) cells.set(key, { id: stack.id, count: stack.count });
        else cells.delete(key);
      },
      tags,
      // Everything "exists" so the plan is the ideal layout, not the shortfall.
      countItem: () => 64,
      consume: (id, count) => count,
      ...(options.stackLimit ? { stackLimit: options.stackLimit } : {}),
    });
    const entries: GhostPlacement[] = [];
    for (const [key, item] of cells) {
      const [x, y] = key.split(',').map(Number) as [number, number];
      const slotId = placementGridSlots[y * shape.width + x];
      if (slotId) entries.push({ slotId, item });
    }
    const output = recipe.outputs?.[0];
    const resultSlot = options.resultSlot;
    if (output && resultSlot) entries.push({ slotId: resultSlot, item: { id: output.id, count: output.count } });
    return entries.length > 0 ? entries : null;
  }

  function placeThroughPolicy(recipe: Recipe): boolean {
    const inventory = placementInventory;
    if (!inventory || !placementGridSlots) return false;
    const grid = readGrid();
    if (gridHasItems(grid)) {
      if (matchRecipe(recipe, grid, options.tags ?? options.index.tags)) return addOneSet(recipe);
      if (!returnGridToStorage()) return false;
    }
    const shape = inferRecipeGrid(placementGridSlots.length);
    const tags = options.tags ?? options.index.tags;
    const canPlace = canPlaceRecipe({
      recipe,
      grid: shape,
      getStack: () => null,
      setStack: () => {},
      tags,
      ...(options.stackLimit ? { stackLimit: options.stackLimit } : {}),
      countItem: storageCount,
    });
    if (!canPlace) {
      options.onGhostRecipe?.(ghostPlan(recipe));
      return false;
    }
    const result = model.placeInto(inventory, placementGridSlots, placementOptions());
    if (result?.placed === true) {
      options.onGhostRecipe?.(null);
      return true;
    }
    return false;
  }

  /**
   * Handle a click on a recipe (from the page grid or the alternatives popup).
   *
   * Host mode is unchanged: select, then hand the recipe to `onFill`. Preset mode
   * runs the placement policy and calls `onFill` once for a successful cycle, so
   * hosts can keep using the same callback for sounds and for their own repaint.
   */
  function activateRecipe(recipe: Recipe): void {
    closeAlternatives();
    model.select(recipe);
    // Any click starts from a clean preview: the failure path paints a new ghost.
    options.onGhostRecipe?.(null);
    if (placementMode === 'preset') {
      if (!placeThroughPolicy(recipe)) return;
      onFill?.(recipe);
      // The grid and storage both changed, so the craftable frames may be stale.
      refresh();
      return;
    }
    onFill?.(recipe);
  }

  // ------------------------------------------------------------ root chrome

  // The preset's visual rules ship in `presets.css`; nothing is injected here
  // and nothing is styled inline, so two books cost two roots and no `<style>`.

  const root = doc.createElement('div');
  // `.if-preset` is the marker class every preset root carries (the shared
  // stylesheet documents it as the page's restyling hook); the BEM block class
  // targets this preset's chrome.
  root.className = `${cls('preset')} ${cls('preset-recipe-book')}`;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', bookText(BOOK_TEXT.title));
  root.dataset.preset = 'recipe-book';

  /**
   * The authored 147×166 layer.
   *
   * The root around it is only the *scaled footprint* (`calc(147px *
   * var(--if-scale))`), which is what normal document flow measures; this child
   * carries the authored pixels and the single `scale()` transform. Keeping the
   * two apart is what lets a book sit next to another screen without its
   * unscaled box overlapping the neighbour once it is zoomed out.
   */
  const book = element('div', presetClass('book'));
  root.append(book);

  // The background is its own child (like `.if-background`), so its texture
  // variables are scoped to the element that paints them instead of leaking into
  // every tab, slot and pager button through inheritance.
  const background = element('div', presetClass('background'));
  // The 26.4 sheet is 256×256 with the 147×166 panel in its top-left corner, so
  // it is cropped at the sheet size rather than stretched into the box.
  setVar(background, '--if-texture-size', `${BOOK_SHEET_SIZE}px ${BOOK_SHEET_SIZE}px`);
  book.append(background);

  currentScale = (() => {
    const candidate = options.scale ?? environment.scale ?? 1;
    return Number.isFinite(candidate) && candidate > 0 ? candidate : 1;
  })();

  function setScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) return;
    currentScale = scale;
    // The root carries the value because its *box* is sized from it; the __book
    // child consumes the same inherited variable for its transform.
    setVar(root, '--if-scale', String(scale));
  }

  function fitTo(container: HTMLElement, maxScale = 4): number {
    const rect = container.getBoundingClientRect();
    if (!rect.width) return currentScale;
    const byWidth = rect.width / LAYOUT.book.width;
    const byHeight = rect.height ? rect.height / LAYOUT.book.height : byWidth;
    const next = Math.max(0.25, Math.min(maxScale, Math.min(byWidth, byHeight)));
    setScale(next);
    return next;
  }

  // ------------------------------------------------------------ background
  let backgroundUrl: string | null = null;
  function applyBackground(): void {
    if (!backgroundUrl) return;
    setVar(background, '--if-texture', `url("${backgroundUrl}")`);
  }

  // ------------------------------------------------------------------ tabs

  const tabViews: TabView[] = [];
  let tabUrl: string | null = null;
  let tabSelectedUrl: string | null = null;

  // One zero-size anchor for the whole strip: the tab width/height are uniform
  // and inherited from here, while the per-tab `top` comes from --if-tab-index.
  const tabsEl = element('div', presetClass('tabs'));
  setPx(tabsEl, '--if-w', LAYOUT.tab.width);
  setPx(tabsEl, '--if-h', LAYOUT.tab.height);
  book.append(tabsEl);

  function syncTabs(): void {
    // Both sprites live on the strip; the selected state below only chooses
    // between them, so a tab switch does not need to touch image URLs.
    if (tabUrl) setVar(tabsEl, '--if-texture', `url("${tabUrl}")`);
    if (tabSelectedUrl) setVar(tabsEl, '--if-texture-selected', `url("${tabSelectedUrl}")`);
    for (const view of tabViews) {
      const selected = view.definition.id === activeTabId;
      // The selected sprite's border sticks out 2px further, so the selected tab
      // slides outwards (`recipe-book-view.js` did the same with `style.left`).
      setPx(view.button, '--if-x', selected ? LAYOUT.tab.selectedX : LAYOUT.tab.x);
      view.button.setAttribute('aria-selected', String(selected));
      view.button.dataset.selected = String(selected);
    }
  }

  for (const [indexInStrip, definition] of tabs.entries()) {
    const button = element('button', presetClass('tab'));
    button.type = 'button';
    button.dataset.tab = definition.id;
    // The stylesheet turns this into `top: calc(3px + index * 27px)`.
    setVar(button, '--if-tab-index', String(indexInStrip));
    setPx(button, '--if-x', LAYOUT.tab.x);
    button.setAttribute('aria-label', tabLabel(definition));
    // The tooltip is the document's shared one, not a `title` attribute, so the
    // label gets the same box as an item slot. The provider re-reads the label on
    // hover, which is what lets a locale change relabel the strip without
    // re-registering anything.
    registerTooltip(button, () => ({ stack: null, description: tabLabel(definition) }));
    button.addEventListener('click', () => selectTab(definition));

    // One centred icon, or two side by side (the equipment/misc tabs).
    const iconPositions =
      definition.icons.length > 1
        ? [LAYOUT.tabIcon.leftX, LAYOUT.tabIcon.rightX]
        : [LAYOUT.tabIcon.singleX];
    definition.icons.slice(0, 2).forEach((itemId, iconIndex) => {
      const handle = createIcon(itemId, LAYOUT.tabIcon.size, presetClass('tab-icon'));
      placeIcon(handle, button, iconPositions[iconIndex] ?? LAYOUT.tabIcon.singleX, LAYOUT.tabIcon.y);
    });

    tabsEl.append(button);
    tabViews.push({ definition, button });
  }

  // ---------------------------------------------------------------- search

  // The shared search field: transparent input plus the mirror layer that draws the
  // Minecraft text shadow (an <input> cannot split ASCII/Unifont shadows).
  const search = new SearchInput({
    document: doc,
    ...(environment.fonts ? { fonts: environment.fonts } : {}),
    className: presetClass('search'),
    x: LAYOUT.search.x,
    y: LAYOUT.search.y,
    width: LAYOUT.search.width,
    height: LAYOUT.search.height,
    placeholder: bookText(BOOK_TEXT.searchPlaceholder),
    ariaLabel: bookText(BOOK_TEXT.searchLabel),
    maxLength: 50,
    onInput: (value) => {
      closeAlternatives();
      model.setQuery(value);
    },
    onEscape: () => {
      model.setQuery('');
    },
  });
  search.el.addEventListener('focus', () => {
    search.field.dataset.focused = 'true';
  });
  search.el.addEventListener('blur', () => {
    search.field.dataset.focused = 'false';
  });

  let textFieldUrl: string | null = null;
  let textFieldHighlightedUrl: string | null = null;

  /**
   * Give the input the vanilla nine-slice border.
   *
   * 26.4's `text_field` is a 200×20 sprite with a 1px nine-slice border; the
   * stylesheet reproduces it at the authored 81×14 box. Without the sprite the
   * plain #555555 border stays so the field is still visible.
   *
   * Both sprite URLs travel as custom properties and focus only flips a
   * `data-focused` attribute, which is what lets the stylesheet own the
   * border-image rules (and a page override them).
   */
  function applyTextField(): void {
    if (textFieldUrl) {
      setVar(search.field, '--if-texture', `url("${textFieldUrl}")`);
      search.field.dataset.border = 'image';
    } else {
      search.field.dataset.border = 'plain';
    }
    if (textFieldHighlightedUrl) {
      setVar(search.field, '--if-texture-highlighted', `url("${textFieldHighlightedUrl}")`);
    }
  }

  search.field.dataset.focused = 'false';
  search.field.dataset.border = 'plain';

  book.append(search.field);

  // ------------------------------------------------------- filter + station

  const filterButton = element('button', presetClass('filter'));
  place(filterButton, LAYOUT.filter.x, LAYOUT.filter.y);
  setPx(filterButton, '--if-w', LAYOUT.filter.width);
  setPx(filterButton, '--if-h', LAYOUT.filter.height);
  filterButton.type = 'button';
  filterButton.dataset.action = 'filter';
  filterButton.dataset.hovered = 'false';
  filterButton.addEventListener('click', () => setCraftableOnly(!craftableOnly));
  // Hover sets state, not pixels: the stylesheet chooses the `_highlighted`
  // sprite from `data-hovered` (and the original brightness fallback from
  // `data-highlight` when the pack has no highlighted sprite).
  filterButton.addEventListener('mouseenter', () => {
    filterButton.dataset.hovered = 'true';
  });
  filterButton.addEventListener('mouseleave', () => {
    filterButton.dataset.hovered = 'false';
  });
  registerTooltip(filterButton, () => ({
    stack: null,
    description: bookText(craftableOnly ? UI_TEXT.recipeBookFilterOn : UI_TEXT.recipeBookFilterOff),
  }));
  book.append(filterButton);

  const filterSprites = {
    enabled: null as string | null,
    disabled: null as string | null,
    enabledHighlighted: null as string | null,
    disabledHighlighted: null as string | null,
  };

  function syncFilter(): void {
    const base = craftableOnly ? filterSprites.enabled : filterSprites.disabled;
    const highlighted = craftableOnly
      ? filterSprites.enabledHighlighted
      : filterSprites.disabledHighlighted;
    // The defaults live on the *root* as custom properties rather than as inline
    // background-image declarations. Custom properties inherit, so a host page
    // can override `--if-filter-texture` / `--if-filter-texture-highlighted` on
    // `.if-preset-recipe-book__filter` and win over the inherited default — the
    // documented hook for per-station filter art.
    setVar(root, '--if-filter-texture', base ? `url("${base}")` : 'none');
    if (highlighted) setVar(root, '--if-filter-texture-highlighted', `url("${highlighted}")`);
    // Packs without the `_highlighted` sprite get the original brightness hover.
    filterButton.dataset.highlight = highlighted ? 'sprite' : 'brightness';
    filterButton.dataset.selected = String(craftableOnly);
    filterButton.setAttribute('aria-pressed', String(craftableOnly));
    filterButton.setAttribute(
      'aria-label',
      bookText(craftableOnly ? UI_TEXT.recipeBookFilterOn : UI_TEXT.recipeBookFilterOff),
    );
  }

  // ----------------------------------------------------------------- grid

  const cellCount = columns * rows;
  const cells: RecipeCell[] = [];
  const cellRecipes: (Recipe | null)[] = new Array(cellCount).fill(null);
  /** Collection behind each cell, for the aggregated tooltip count and cycling. */
  const cellCollections: (RecipeCollection | null)[] = new Array(cellCount).fill(null);

  /**
   * The two extra tooltip lines for an item produced by several recipes.
   *
   * The shared `TooltipManager` exposes exactly one widget line (a plain
   * `description` string) and paints it in a fixed colour, so a two-colour block
   * cannot travel through it. The library's other TextComponent channel is the
   * stack's `minecraft:lore`: `TooltipController.linesFor` renders every lore entry
   * as its own `.if-tooltip-line`, which is precisely the legacy page's
   * `.recipe-tooltip` layout — a gray `.hint` count line, then a white
   * "right-click" line. Keeping both components here means the tooltip still comes
   * from the document's single manager and both keys stay translatable.
   */
  function multiRecipeLines(count: number): readonly TextComponent[] {
    return [
      coloredLine('gray', BOOK_TEXT.recipeCount, [String(count)]),
      coloredLine('white', BOOK_TEXT.moreRecipes),
    ];
  }

  /**
   * A `UiTextSpec` resolved for the locale and tinted for one tooltip line.
   *
   * `uiText()` always returns the `{ translate, with, fallback }` object form, so
   * spreading it behind a colour keeps the pack key, its arguments and the
   * locale-correct fallback while adding the line colour the old `.hint` /
   * white-line pair used.
   */
  function coloredLine(
    color: string,
    spec: UiTextSpec,
    values: readonly string[] = [],
  ): TextComponent {
    return { color, ...(uiText(environment.locale, spec, values) as TextComponentObject) };
  }

  /**
   * Tooltip for one recipe cell.
   *
   * The item's own tooltip supplies the name/count; when several recipes produce
   * the same result the original site appended the count and right-click lines
   * (its `showRecipeTooltip`: `recipe-book.js:709-722`). A single-recipe result
   * shows no extra lines, exactly like the legacy page.
   */
  function cellTooltip(index: number): RecipeTooltip | null {
    const recipe = cellRecipes[index];
    const output = recipe?.outputs[0];
    if (!recipe || !output) return null;
    const variants = Math.max(1, visibleEntries(cellCollections[index]).length);
    return {
      stack: {
        id: output.id,
        count: output.count,
        ...(variants > 1
          ? { components: { 'minecraft:lore': multiRecipeLines(variants) } }
          : {}),
      },
    };
  }

  const slotSprites: Record<string, string | null> = {
    craftable: null,
    uncraftable: null,
    manyCraftable: null,
    manyUncraftable: null,
  };

  // The grid is one positioned box at the authored origin; each cell's offset
  // inside it is a pair of custom properties, so a 5×4 and a 9×6 grid share the
  // same CSS rule and only JS computes the pitch.
  const grid = element('div', presetClass('grid'));
  place(grid, LAYOUT.grid.x, LAYOUT.grid.y);
  setPx(grid, '--if-w', LAYOUT.grid.size);
  setPx(grid, '--if-h', LAYOUT.grid.size);
  book.append(grid);

  for (let index = 0; index < cellCount; index++) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const cellX = column * LAYOUT.grid.pitch;
    const cellY = row * LAYOUT.grid.pitch;
    const button = element('button', presetClass('recipe'));
    place(button, cellX, cellY);
    button.type = 'button';
    button.hidden = true;
    button.dataset.slotIndex = String(index);
    const icon = createIcon('minecraft:stone', LAYOUT.recipeIcon.size, presetClass('recipe-icon'));
    icon.setStack(null);
    placeIcon(icon, button, LAYOUT.recipeIcon.x, LAYOUT.recipeIcon.y);
    // The badge is opt-in: with `showCounts` off the book carries no count node
    // at all, matching the original page, which only draws the result icon.
    let count: HTMLSpanElement | null = null;
    if (showCounts) {
      count = element('span', presetClass('recipe-count'));
      button.append(count);
    }
    bindRecipeCell(button, index);
    registerTooltip(button, () => cellTooltip(index));
    grid.append(button);
    // The popup anchors to the authored position inside the book, not to the
    // cell's grid-relative offset, so the two are kept separately.
    cells.push({
      button,
      icon,
      count,
      left: LAYOUT.grid.x + cellX,
      top: LAYOUT.grid.y + cellY,
    });
  }

  /**
   * Bind the click that fills the grid and the right-click that opens the
   * alternatives popup.
   *
   * Fill happens on `click`, so keyboard activation works too. There is no
   * long-press gesture: holding the pointer down does nothing (the instruction
   * overlay lives in `@itemframe/ui` and is the host's feature, not the book's).
   */
  function bindRecipeCell(button: HTMLButtonElement, index: number): void {
    button.addEventListener('click', () => {
      const recipe = cellRecipes[index];
      if (!recipe) return;
      activateRecipe(recipe);
    });
    // Hover is a stylesheet rule (`.__recipe:hover`), not a JS style write: the
    // 26.4 pack has no `*_highlighted` recipe-button sprite, so CSS reproduces
    // the original `.recipe-button:hover { filter: brightness(1.12) }`.
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const recipe = cellRecipes[index];
      if (!recipe) return;
      const cell = cells[index];
      openAlternatives(recipe, cell?.left ?? LAYOUT.grid.x, cell?.top ?? LAYOUT.grid.y);
    });
  }

  // ---------------------------------------------------------------- pager

  const pager = {
    previousUrl: null as string | null,
    nextUrl: null as string | null,
    previousHighlightedUrl: null as string | null,
    nextHighlightedUrl: null as string | null,
  };

  // One positioned strip at the authored y; the buttons and the label are laid
  // out inside it, so their coordinates stay relative to the panel's bottom.
  const pagerEl = element('div', presetClass('pager'));
  setPx(pagerEl, '--if-y', LAYOUT.pager.y);
  book.append(pagerEl);

  /**
   * Paint the pager's normal/hover sprite.
   *
   * 26.4 ships `page_backward_highlighted` / `page_forward_highlighted`, which is
   * exactly what the original `.recipe-page-button:hover` rules swapped in; packs
   * without them get the stylesheet's brightness fallback instead of no feedback.
   * Both URLs travel as custom properties and the hover itself is a
   * `data-hovered` attribute, so the stylesheet owns the sprite swap.
   */
  function applyPagerSprites(): void {
    if (pager.previousUrl) setVar(previousButton, '--if-texture', `url("${pager.previousUrl}")`);
    if (pager.previousHighlightedUrl) {
      setVar(previousButton, '--if-texture-highlighted', `url("${pager.previousHighlightedUrl}")`);
    }
    previousButton.dataset.highlight = pager.previousHighlightedUrl ? 'sprite' : 'brightness';
    if (pager.nextUrl) setVar(nextButton, '--if-texture', `url("${pager.nextUrl}")`);
    if (pager.nextHighlightedUrl) {
      setVar(nextButton, '--if-texture-highlighted', `url("${pager.nextHighlightedUrl}")`);
    }
    nextButton.dataset.highlight = pager.nextHighlightedUrl ? 'sprite' : 'brightness';
  }

  /**
   * Create one arrow button; the two differ only in x, label spec and handler.
   *
   * The label is a `UiTextSpec` rather than a string so the aria-label and the
   * hover text are resolved in the active locale; both are re-read on demand so
   * a locale switch needs no rebuild.
   */
  function pagerButton(action: 'previous' | 'next', spec: UiTextSpec, x: number): HTMLButtonElement {
    const button = element('button', presetClass('page-button'));
    button.type = 'button';
    button.dataset.action = action;
    button.dataset.hovered = 'false';
    // Until the sprites resolve there is no highlighted texture; the stylesheet
    // then brightens the normal sprite so hover still gives feedback.
    button.dataset.highlight = 'brightness';
    setPx(button, '--if-x', x);
    setPx(button, '--if-w', LAYOUT.pager.width);
    setPx(button, '--if-h', LAYOUT.pager.height);
    button.setAttribute('aria-label', bookText(spec));
    button.hidden = true;
    button.addEventListener('mouseenter', () => {
      button.dataset.hovered = 'true';
    });
    button.addEventListener('mouseleave', () => {
      button.dataset.hovered = 'false';
    });
    registerTooltip(button, () => ({ stack: null, description: bookText(spec) }));
    pagerEl.append(button);
    return button;
  }

  const previousButton = pagerButton('previous', UI_TEXT.recipeBookPrevious, LAYOUT.pager.previousX);
  const nextButton = pagerButton('next', UI_TEXT.recipeBookNext, LAYOUT.pager.nextX);
  previousButton.addEventListener('click', () => {
    closeAlternatives();
    model.previousPage();
  });
  nextButton.addEventListener('click', () => {
    closeAlternatives();
    model.nextPage();
  });

  const pageLabel = element('span', presetClass('page-label'));
  // Relative to the pager strip, which already sits at the authored y.
  setPx(pageLabel, '--if-y', LAYOUT.pager.labelY - LAYOUT.pager.y);
  setPx(pageLabel, '--if-w', LAYOUT.pager.labelWidth);
  pageLabel.hidden = true;
  pagerEl.append(pageLabel);

  // ------------------------------------------------------- alternatives popup

  const overlay = element('div', presetClass('alternatives'));
  overlay.hidden = true;
  overlay.dataset.overlay = 'alternatives';
  overlay.dataset.frame = 'plain';
  overlay.addEventListener('contextmenu', (event) => event.preventDefault());
  book.append(overlay);

  let overlayRecipeUrl: string | null = null;
  let craftingOverlayUrl: string | null = null;
  let craftingOverlayDisabledUrl: string | null = null;
  let furnaceOverlayUrl: string | null = null;
  const overlayIcons: IconHandle[] = [];
  /** Tooltip registrations for the open options; lives exactly as long as the popup. */
  const overlayTooltips: { dispose(): void }[] = [];
  let overlayOutsideHandler: ((event: Event) => void) | null = null;
  let overlayKeyHandler: ((event: Event) => void) | null = null;

  function applyOverlayFrame(): void {
    if (overlayRecipeUrl) {
      // The nine-slice source travels as a custom property; the stylesheet's
      // `[data-frame="texture"]` rule decides how to slice it.
      setVar(overlay, '--if-texture', `url("${overlayRecipeUrl}")`);
      overlay.dataset.frame = 'texture';
    } else {
      // No `overlay_recipe` sprite: fall back to the documented 4px frame look
      // so the popup still reads as a panel rather than floating buttons.
      overlay.dataset.frame = 'plain';
    }
  }

  /**
   * One representative item for an ingredient, as the original
   * `displayItemForSpec` did: the first concrete id, else the first member of the
   * first tag. `null` means "nothing to draw".
   */
  function displayIdForIngredient(ingredient: Ingredient): string | null {
    const tags = options.tags ?? options.index.tags;
    for (const option of ingredient.options) {
      if (!option.startsWith('#')) return option;
      const members = tags.get(option.slice(1)) ?? tags.get(option);
      const first = members?.[0];
      if (first) return first;
    }
    return null;
  }

  /**
   * Lay a recipe's ingredients out on the 3×3 alternatives preview.
   *
   * Faithful to the original `recipePlacements`: shaped patterns are cropped to
   * their non-empty bounding box and centred only when narrower/shorter than half
   * the grid (so a 2×2 pattern sits top-left, as in vanilla), while shapeless
   * inputs are laid out in ingredient order. The original book only ever listed
   * shaped/shapeless recipes, so cooking kinds (which our preset also supports)
   * use that same ingredient-order fallback.
   */
  function recipePreviewCells(recipe: Recipe): { x: number; y: number; id: string }[] {
    const cells: { x: number; y: number; id: string }[] = [];
    const gridSize = LAYOUT.overlay.miniGrid;
    const layout = recipe.layout;
    const key = recipe.key;
    if (recipe.kind === 'shaped' && layout && key) {
      let minRow = Number.POSITIVE_INFINITY;
      let maxRow = -1;
      let minColumn = Number.POSITIVE_INFINITY;
      let maxColumn = -1;
      for (let row = 0; row < layout.length; row++) {
        for (let column = 0; column < layout[row].length; column++) {
          if (layout[row][column] === null) continue;
          minRow = Math.min(minRow, row);
          maxRow = Math.max(maxRow, row);
          minColumn = Math.min(minColumn, column);
          maxColumn = Math.max(maxColumn, column);
        }
      }
      const width = maxColumn - minColumn + 1;
      const height = maxRow - minRow + 1;
      if (maxRow >= 0 && width <= gridSize && height <= gridSize) {
        // The original uses `size < grid / 2`, not `<=`, so a 2-wide pattern on
        // the 3-wide grid stays top-left instead of being nudged one cell right.
        const startX = width < gridSize / 2 ? Math.floor(gridSize / 2 - width / 2) : 0;
        const startY = height < gridSize / 2 ? Math.floor(gridSize / 2 - height / 2) : 0;
        for (let row = 0; row < height; row++) {
          for (let column = 0; column < width; column++) {
            const symbol = layout[minRow + row][minColumn + column];
            if (symbol === null) continue;
            const ingredient = key[symbol];
            const id = ingredient ? displayIdForIngredient(ingredient) : null;
            if (!id) continue;
            cells.push({ x: startX + column, y: startY + row, id });
          }
        }
        return cells;
      }
    }
    for (const [index, ingredient] of recipe.ingredients.entries()) {
      if (index >= gridSize * gridSize) break;
      const id = displayIdForIngredient(ingredient);
      if (!id) continue;
      cells.push({ x: index % gridSize, y: Math.floor(index / gridSize), id });
    }
    return cells;
  }

  /**
   * Show every recipe that produces the same item as `recipe`.
   *
   * This mirrors the original right-click popup: craftable variants first, then a
   * 24×24 button per variant, with the crafting/furnace overlay sprite indicating
   * which family the variant belongs to. Each button is a *grid preview* — the
   * original `decorateOverlayOption` removed the single result icon and drew one
   * mini ingredient icon per crafting-grid cell — so the player can tell the
   * alternatives apart by their inputs.
   */
  function openAlternatives(recipe: Recipe, anchorLeft: number, anchorTop: number): void {
    const output = recipe.outputs[0];
    if (!output) return;
    // The popup lists every recipe in the slot's group — not just the recipes that
    // produce the same item — narrowed by the active filter. A group that narrows to
    // one entry is a single recipe and has no popup at all.
    const collection =
      model.collections.find((candidate) => candidate.entries.includes(recipe)) ?? null;
    const variants = (collection ? visibleEntries(collection) : [recipe]).slice();
    if (variants.length <= 1) return;

    closeAlternatives();
    variants.sort((left, right) => Number(canCraft(right)) - Number(canCraft(left)));

    const maxColumns =
      variants.length <= LAYOUT.overlay.largeThreshold
        ? LAYOUT.overlay.maxColumns
        : LAYOUT.overlay.maxColumnsLarge;
    const rowCount = Math.ceil(variants.length / maxColumns);
    const width = Math.min(variants.length, maxColumns) * LAYOUT.overlay.pitch + LAYOUT.overlay.padding;
    const height = rowCount * LAYOUT.overlay.pitch + LAYOUT.overlay.padding;

    setPx(overlay, '--if-w', width);
    setPx(overlay, '--if-h', height);
    // Clamp the popup inside the panel. `clientWidth` is not available in the
    // Node test DOM, so fall back to the authored size. The authored layer is
    // `book`, not the scaled root: these coordinates are in GUI pixels.
    const panelWidth = book.clientWidth || LAYOUT.book.width;
    const panelHeight = book.clientHeight || LAYOUT.book.height;
    setPx(overlay, '--if-x', Math.max(0, Math.min(panelWidth - width, anchorLeft)));
    setPx(overlay, '--if-y', Math.max(0, Math.min(panelHeight - height, anchorTop)));
    overlay.replaceChildren();
    overlay.hidden = false;

    // Every option's tooltip names the same result and the same number of
    // alternatives, so the extra lines are built once for the whole popup.
    const variantLines = multiRecipeLines(variants.length);

    variants.forEach((variant, index) => {
      const option = element('button', presetClass('alternatives-option'));
      option.type = 'button';
      option.dataset.recipe = variant.id;
      place(
        option,
        (index % maxColumns) * LAYOUT.overlay.pitch,
        LAYOUT.overlay.buttonY + Math.floor(index / maxColumns) * LAYOUT.overlay.pitch,
      );
      setPx(option, '--if-w', LAYOUT.overlay.buttonSize);
      setPx(option, '--if-h', LAYOUT.overlay.buttonSize);
      const title = recipeTitle(variant, environment);
      option.setAttribute('aria-label', title);
      // The popup shows every recipe in the group, craftable or not: mark the state
      // and draw the greyed-out frame so the two are distinguishable at a glance.
      const craftable = canCraft(variant);
      option.dataset.craftable = String(craftable);
      const url = isCookingRecipe(variant)
        ? furnaceOverlayUrl
        : craftable
          ? craftingOverlayUrl
          : (craftingOverlayDisabledUrl ?? craftingOverlayUrl);
      if (url) {
        setVar(option, '--if-texture', `url("${url}")`);
        option.dataset.fallback = 'sprite';
      } else {
        option.dataset.fallback = 'plain';
      }
      // Each option is a 3×3 crafting-grid preview. The grid box carries the
      // per-cell size and the 0.375 preview scale; the stylesheet positions the
      // cells from --if-x/--if-y and does the scaling.
      const previewGrid = element('div', presetClass('alternatives-grid'));
      setPx(previewGrid, '--if-w', LAYOUT.overlay.miniIconSize);
      setPx(previewGrid, '--if-h', LAYOUT.overlay.miniIconSize);
      setVar(previewGrid, '--if-mini-scale', String(LAYOUT.overlay.miniScale));
      for (const preview of recipePreviewCells(variant)) {
        // Popup icons live only as long as the popup: pass `owned = false` so
        // `closeAlternatives` is the single owner (no double dispose).
        const handle = createIcon(preview.id, LAYOUT.overlay.miniIconSize, undefined, false);
        overlayIcons.push(handle);
        placeMiniIcon(handle, previewGrid, preview.x, preview.y);
      }
      option.append(previewGrid);
      // The option is a grid preview, so the tooltip describes the *result* it
      // belongs to: its name plus the same count/right-click lines as the cell.
      const variantOutput = variant.outputs[0] ?? null;
      overlayTooltips.push(
        tooltips.register(option, () =>
          variantOutput
            ? {
                stack: {
                  id: variantOutput.id,
                  count: variantOutput.count,
                  components: { 'minecraft:lore': variantLines },
                },
              }
            : null,
        ),
      );
      option.addEventListener('click', () => activateRecipe(variant));
      overlay.append(option);
    });

    // Click-away and Escape close the popup, exactly like the old page. The
    // listeners only live while the popup is open, so nothing leaks.
    overlayOutsideHandler = (event) => {
      if (isInside(event.target as Node | null, overlay)) return;
      closeAlternatives();
    };
    doc.addEventListener('pointerdown', overlayOutsideHandler);
    overlayKeyHandler = (event) => {
      if ((event as KeyboardEvent).key === 'Escape') closeAlternatives();
    };
    doc.addEventListener('keydown', overlayKeyHandler);
  }

  function closeAlternatives(): void {
    if (overlayOutsideHandler) {
      doc.removeEventListener('pointerdown', overlayOutsideHandler);
      overlayOutsideHandler = null;
    }
    if (overlayKeyHandler) {
      doc.removeEventListener('keydown', overlayKeyHandler);
      overlayKeyHandler = null;
    }
    for (const registration of overlayTooltips) registration.dispose();
    overlayTooltips.length = 0;
    if (overlayIcons.length > 0) {
      for (const handle of overlayIcons) handle.dispose();
      overlayIcons.length = 0;
    }
    overlay.replaceChildren();
    overlay.hidden = true;
  }

  // ---------------------------------------------------------------- render

  function spriteFor(craftable: boolean, many: boolean): string | null {
    if (craftable) return many ? slotSprites.manyCraftable : slotSprites.craftable;
    return many ? slotSprites.manyUncraftable : slotSprites.uncraftable;
  }

  let renderQueued = false;

  /**
   * Repaint the current page.
   *
   * Twenty buttons is cheap to update in place — only the icon stacks, slot
   * frames and titles change — so no virtual DOM is involved and no icons are
   * recreated per page.
   */
  function render(): void {
    if (disposed) return;
    if (renderQueued) return;
    renderQueued = true;
    // Batch multiple synchronous model events into one paint.
    const flush = (): void => {
      renderQueued = false;
      if (disposed) return;
      const pageCollections = model.pageCollections;
      lastCycleIndex = model.currentCycleIndex;
      // `data-page` lets a host (or a test) tell what the book is showing
      // without reaching into the model.
      root.dataset.page = String(model.page);

      for (let index = 0; index < cells.length; index++) {
        const cell = cells[index];
        const collection = pageCollections[index] ?? null;
        const recipe = collection ? model.displayedRecipe(collection) : null;
        cellCollections[index] = collection;
        cellRecipes[index] = recipe;
        if (!recipe) {
          cell.button.hidden = true;
          cell.icon.setStack(null);
          if (cell.count) cell.count.textContent = '';
          cell.button.classList.toggle(presetClass('recipe-uncraftable'), false);
          cell.button.removeAttribute('data-recipe');
          continue;
        }
        const output = recipe.outputs[0] ?? null;
        const craftable = canCraft(recipe);
        const many = visibleEntries(collection).length > 1;
        const sprite = spriteFor(craftable, many);
        if (sprite) {
          // The frame sprite is a custom property; the stylesheet decides how it
          // is painted, and the state attributes below expose craftable/many.
          setVar(cell.button, '--if-texture', `url("${sprite}")`);
          cell.button.dataset.sprite = 'slot';
        } else {
          // No slot sprite available: the `[data-sprite="none"]` rule keeps the
          // button visible with a plain vanilla-grey frame rather than leaving an
          // invisible click target.
          cell.button.dataset.sprite = 'none';
        }
        cell.button.dataset.craftable = String(craftable);
        cell.button.dataset.many = String(many);
        // Ghost state: with the craftable-only filter off, recipes the player
        // cannot make stay visible but must read as unavailable. The class is the
        // static hook the stylesheet dims/desaturates; the logic is the same in
        // both filter modes — only `canCraft` decides it, never the filter.
        cell.button.classList.toggle(presetClass('recipe-uncraftable'), !craftable);
        cell.icon.setStack(output ? { id: output.id, count: output.count } : null);
        // Only a `showCounts` book has the badge; there is no element to write
        // into (and no number in the DOM) when the option is off.
        if (cell.count) {
          cell.count.textContent = output && output.count > 1 ? String(output.count) : '';
        }
        const title = recipeTitle(recipe, environment);
        cell.button.setAttribute('aria-label', title);
        cell.button.dataset.recipe = recipe.id;
        cell.button.hidden = false;
      }

      // The original hides the pager entirely for a single page and hides the
      // arrow that cannot move the page.
      const totalPages = model.maxPage + 1;
      pageLabel.textContent = `${model.page + 1}/${totalPages}`;
      pageLabel.hidden = totalPages <= 1;
      previousButton.hidden = totalPages <= 1 || model.page <= 0;
      nextButton.hidden = totalPages <= 1 || model.page >= model.maxPage;
      // The hovered cell may have rotated to another recipe (or the filter may have
      // rewritten a button's description): re-read it without moving the pointer.
      tooltips.refresh();
    };
    // A microtask keeps the first paint after construction and coalesces the
    // burst of events a tab switch can produce (category + filter).
    void Promise.resolve().then(flush);
  }

  // ------------------------------------------------------------- rotation

  /**
   * Re-paint when the rotation index advances.
   *
   * Grouped recipes (vanilla `group`, e.g. every boat wood) share one slot and rotate;
   * the original page polled every 250 ms and repainted only when the 1.5 s index
   * changed, which is cheap because a repaint updates existing buttons in place.
   */
  let lastCycleIndex = model.currentCycleIndex;
  let cycleTimer: ReturnType<typeof setInterval> | null = null;
  {
    const view = doc.defaultView;
    const schedule = view?.setInterval ?? (typeof setInterval === 'function' ? setInterval : null);
    if (schedule) {
      const timer = schedule(() => {
        if (disposed) return;
        const next = model.currentCycleIndex;
        if (next === lastCycleIndex) return;
        lastCycleIndex = next;
        render();
      }, 250);
      // Node's timer would otherwise keep a test process alive after the book is
      // disposed; browsers return a number without `unref`.
      (timer as { unref?: () => void }).unref?.();
      cycleTimer = timer;
    }
  }

  // ------------------------------------------------------------ tab switching

  function selectTab(definition: RecipeBookTab): void {
    closeAlternatives();
    if (definition.category === null) {
      // The "all recipes" tab doubles as the search tab: show everything and
      // put the cursor in the field, as the original does.
      activeTabId = definition.id;
      model.setCategory(null);
      syncTabs();
      search.focus();
      return;
    }
    // A tab whose category does not exist at this station is not a valid
    // selection (the model rejects it); leaving the previous tab selected is
    // honest, whereas highlighting the tab while showing all recipes would lie.
    if (!model.setCategory(definition.category)) return;
    activeTabId = definition.id;
    syncTabs();
  }

  // ---------------------------------------------------------------- filter

  function setCraftableOnly(on: boolean): void {
    const next = Boolean(on);
    if (next === craftableOnly) return;
    craftableOnly = next;
    syncFilter();
    closeAlternatives();
    // `setFilter` clears the filtered cache, rewinds to page 0 and re-pages the
    // whole set, which is what "only craftable" has to do: filtering the visible
    // page would leave empty pages behind.
    model.setFilter(combinedFilter());
  }

  // ---------------------------------------------------------------- refresh

  function refresh(): void {
    if (disposed) return;
    // The host's inventory changed: re-run the craftable predicate (the model
    // keeps it behind a cache), then repaint for the slot frames.
    model.invalidateFilters();
    render();
  }

  // ---------------------------------------------------------------- wiring

  const subscription = model.events.on('changed', () => {
    // Any model change can invalidate which recipes the popup offers, so close
    // it before repainting. Tab/page/filter handlers also close it explicitly;
    // this covers host-driven changes (search, station, `refresh`).
    closeAlternatives();
    render();
  });

  // Initial tab: prefer the all-recipes tab so the book opens searchable.
  const initialTab = tabs.find((tab) => tab.category === null) ?? tabs[0];
  activeTabId = initialTab.id;
  if (initialTab.category !== null) model.setCategory(initialTab.category);
  syncTabs();
  syncFilter();
  setScale(currentScale);

  // Resolve every texture once; each callback is guarded so a disposed preset
  // never touches a detached element.
  void Promise.all([
    imageUrl(SPRITES.background).then((url) => {
      backgroundUrl = url;
      if (!disposed) applyBackground();
    }),
    imageUrl(SPRITES.tab).then((url) => {
      tabUrl = url;
      if (!disposed) syncTabs();
    }),
    imageUrl(SPRITES.tabSelected).then((url) => {
      tabSelectedUrl = url;
      if (!disposed) syncTabs();
    }),
    imageUrl(furnaceStation ? SPRITES.furnaceFilterEnabled : SPRITES.filterEnabled).then((url) => {
      filterSprites.enabled = url;
      if (!disposed) syncFilter();
    }),
    imageUrl(furnaceStation ? SPRITES.furnaceFilterDisabled : SPRITES.filterDisabled).then((url) => {
      filterSprites.disabled = url;
      if (!disposed) syncFilter();
    }),
    imageUrl(
      furnaceStation ? SPRITES.furnaceFilterEnabledHighlighted : SPRITES.filterEnabledHighlighted,
    ).then((url) => {
      filterSprites.enabledHighlighted = url;
      if (!disposed) syncFilter();
    }),
    imageUrl(
      furnaceStation ? SPRITES.furnaceFilterDisabledHighlighted : SPRITES.filterDisabledHighlighted,
    ).then((url) => {
      filterSprites.disabledHighlighted = url;
      if (!disposed) syncFilter();
    }),
    imageUrl(SPRITES.pageBackward).then((url) => {
      pager.previousUrl = url;
      if (!disposed) applyPagerSprites();
    }),
    imageUrl(SPRITES.pageBackwardHighlighted).then((url) => {
      pager.previousHighlightedUrl = url;
      if (!disposed) applyPagerSprites();
    }),
    imageUrl(SPRITES.pageForward).then((url) => {
      pager.nextUrl = url;
      if (!disposed) applyPagerSprites();
    }),
    imageUrl(SPRITES.pageForwardHighlighted).then((url) => {
      pager.nextHighlightedUrl = url;
      if (!disposed) applyPagerSprites();
    }),
    imageUrl(SPRITES.slotCraftable).then((url) => {
      slotSprites.craftable = url;
    }),
    imageUrl(SPRITES.slotUncraftable).then((url) => {
      slotSprites.uncraftable = url;
    }),
    imageUrl(SPRITES.slotManyCraftable).then((url) => {
      slotSprites.manyCraftable = url;
    }),
    imageUrl(SPRITES.slotManyUncraftable).then((url) => {
      slotSprites.manyUncraftable = url;
    }),
    imageUrl(SPRITES.craftingOverlay).then((url) => {
      craftingOverlayUrl = url;
    }),
    imageUrl(SPRITES.craftingOverlayDisabled).then((url) => {
      craftingOverlayDisabledUrl = url;
    }),
    imageUrl(SPRITES.furnaceOverlay).then((url) => {
      furnaceOverlayUrl = url;
    }),
    imageUrl(SPRITES.overlayRecipe).then((url) => {
      overlayRecipeUrl = url;
      if (!disposed) applyOverlayFrame();
    }),
    resolveFirst(SPRITES.textField).then((url) => {
      textFieldUrl = url;
      if (!disposed) applyTextField();
    }),
    resolveFirst(SPRITES.textFieldHighlighted).then((url) => {
      textFieldHighlightedUrl = url;
      if (!disposed) applyTextField();
    }),
  ]).then(() => {
    if (disposed) return;
    // Some slot sprites may have completed after the first paint; one more
    // paint guarantees the frames are applied.
    render();
  });

  render();

  // ------------------------------------------------------------------ return

  return {
    el: root,
    model,
    setScale,
    fitTo,
    setCraftableOnly,
    get craftableOnly(): boolean {
      return craftableOnly;
    },
    refresh,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      closeAlternatives();
      subscription.dispose();
      // Only the registrations are ours; the document's shared manager is the
      // host's (disposing it would remove every other widget's tooltip too).
      for (const registration of tooltipRegistrations) registration.dispose();
      tooltipRegistrations.length = 0;
      for (const handle of ownedIcons) handle.dispose();
      ownedIcons.length = 0;
      model.dispose();
      root.remove();
    },
  };
}
