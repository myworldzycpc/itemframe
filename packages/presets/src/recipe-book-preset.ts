/**
 * Recipe-book preset: the vanilla book as a host-agnostic DOM panel.
 *
 * `recipe-book.ts` owns the data half (categories, search, paging, placement);
 * this module is the other half: the 147×166 panel, its tabs, the 5×4 grid, the
 * pager, the craftable filter, the recipe-alternatives popup and the two
 * gestures (click to fill, hold to ponder).
 *
 * Four decisions shaped the code:
 *
 * 1. **Placement is a policy the preset can own.** The default
 *    `placement: 'host'` keeps the old contract: the book selects the recipe and
 *    calls `onFill(recipe)`, and the host decides what "fill" means.
 *    `placement: 'preset'` moves the original page's crafting-grid policy into
 *    the preset: clicking the recipe already in the grid adds *another set* on
 *    top of it, clicking a different recipe first returns the grid to storage,
 *    and `onFill` fires once per successful cycle. The policy lives here because
 *    it is the same for every host and was previously re-derived (and subtly
 *    mis-derived) by each one.
 * 2. **Pixels come from the original stylesheet, not from this file.** Every
 *    authored coordinate lives in {@link LAYOUT} with the selector it came from.
 *    The legacy page guessed several of these (a 24×24 filter box around a 26×16
 *    sprite, a 100px search field at 2,2); this preset uses the real values.
 * 3. **One scaled unit.** The root element is authored at 147×166 and the whole
 *    thing is transformed by a single `scale()`, exactly like `ScreenView`'s GUI
 *    layer. Shapes and inline labels therefore stay pixel-aligned at every zoom.
 * 4. **Tooltips are the document's, not the book's.** Hover text for tabs, pager,
 *    filter, recipe cells and alternatives goes through the shared
 *    `TooltipManager`, so the book draws the same box as an item slot. A private
 *    tooltip element would be a second, differently styled tooltip on screen.
 *
 * ```ts
 * const book = createRecipeBookPreset({
 *   index: app.recipes.index,
 *   environment: { createIcon, resolveImageUrl, locale: app.locale },
 *   canCraft: (recipe) => canCraftFromInventory(recipe),
 *   // Default host placement: the preset selects the recipe before this runs.
 *   onFill: (recipe) => book.model.placeInto(inventory, gridSlots),
 *   onPonder: (recipe) => ponder.open(recipe),
 * });
 *
 * // Or let the preset apply the original placement policy itself:
 * const gridSlots = ['craft.0', 'craft.1', 'craft.2', 'craft.3', 'craft.4',
 *   'craft.5', 'craft.6', 'craft.7', 'craft.8'];
 * const selfPlacing = createRecipeBookPreset({
 *   index: app.recipes.index,
 *   environment,
 *   placement: 'preset',
 *   inventory,
 *   gridSlots,
 * });
 * ```
 */

import { humanizePath, idPath, type ItemStack } from '@itemframe/core';
import type { InventoryState, SlotId } from '@itemframe/inventory';
import {
  canPlaceRecipe,
  matchRecipe,
  type Ingredient,
  type Recipe,
  type RecipeGrid,
  type RecipeIndex,
  type TagMap,
} from '@itemframe/recipes';
import { TooltipManager, cls, type IconHandle, type UiEnvironment } from '@itemframe/ui';

import { RecipeBookModel, inferRecipeGrid } from './recipe-book.ts';

// --------------------------------------------------------------- geometry

/**
 * Authored pixel geometry, taken from the original `styles.css` (which the
 * legacy page verified against the real vanilla texture) and
 * `recipe-book-view.js` (which supplied the values the stylesheet could not
 * express as static rules: the tab/index offsets and the popup size).
 *
 * Every group names the original selector so a future reader can diff this
 * table against the source page instead of trusting the port.
 */
const LAYOUT = {
  /** `.recipe-book` — the authored panel box. */
  book: { width: 147, height: 166 },

  /**
   * `.recipe-tab` / `.recipe-tab.selected` and `recipe-book-view.js:89`
   * (`top = 3 + 27 * index`). Tabs hang off the panel's left edge; the selected
   * one slides 2px further out (its sprite has the wider border).
   */
  tab: { x: -30, selectedX: -32, firstY: 3, pitchY: 27, width: 35, height: 27 },

  /**
   * `.recipe-tab-icon` plus `.recipe-tab-icon.single` / `.left` / `.right`.
   * The original draws one icon centred, or two side by side (equipment and
   * misc tabs in the legacy page).
   */
  tabIcon: { singleX: 9, leftX: 3, rightX: 14, y: 5, size: 16 },

  /**
   * `.recipe-search` — the real 81×14 box at 25,13. The legacy rewrite used a
   * 100×14 box at 2,2, which is why its search field stuck out of the sprite
   * frame.
   */
  search: { x: 25, y: 13, width: 81, height: 14, paddingX: 3, paddingY: 1, border: 1 },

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

  /** `.recipe-icon.front` — the 16×16 output icon inside a recipe button. */
  recipeIcon: { x: 4, y: 4, size: 16 },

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
   * source, 4px border).
   */
  overlay: {
    buttonSize: 24,
    pitch: 25,
    padding: 8,
    border: 4,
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

/** How long the pointer must rest on a recipe before `onPonder` fires (ms). */
const PONDER_HOLD_MS = 900;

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
  /** Accessible label; also used as the button tooltip. */
  readonly label: string;
  /** Item ids drawn inside the tab (one or two; extra entries are ignored). */
  readonly icons: readonly string[];
  /** Model category id, or `null` for the all-recipes tab. */
  readonly category: string | null;
}

/**
 * The original page's tabs, in its order: 搜索 / 装备 / 建筑方块 / 杂项 / 红石.
 *
 * The labels stay Chinese because the legacy site is the reference and the
 * library has no translation for tab names; pass `tabs` to relabel them. Icons
 * are the original item choices (including the two-icon tabs).
 */
export const DEFAULT_RECIPE_BOOK_TABS: readonly RecipeBookTab[] = [
  { id: 'search', label: '搜索', icons: ['minecraft:compass'], category: null },
  { id: 'equipment', label: '装备', icons: ['minecraft:iron_axe', 'minecraft:golden_sword'], category: 'equipment' },
  { id: 'building', label: '建筑方块', icons: ['minecraft:bricks'], category: 'building' },
  { id: 'misc', label: '杂项', icons: ['minecraft:lava_bucket', 'minecraft:apple'], category: 'misc' },
  { id: 'redstone', label: '红石', icons: ['minecraft:redstone'], category: 'redstone' },
];

// ---------------------------------------------------------------- options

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
  /** Called after the pointer rests on a recipe for `ponderHoldMs`. */
  onPonder?(recipe: Recipe): void;
  /**
   * Who applies the placement policy.
   *
   * `'host'` (the default) preserves the preset's original contract: the book
   * selects the recipe and calls {@link RecipeBookPresetOptions.onFill}, and the
   * host fills its own grid (usually `model.placeInto`).
   *
   * `'preset'` moves the original page's crafting-grid policy into the book:
   *
   * - clicking the recipe already in the grid adds **one more set** on top of it,
   *   so clicking twice prepares two crafts per cell;
   * - clicking a recipe that does not match the grid first returns the grid
   *   contents to storage, then fills the new recipe;
   * - if storage cannot take the returned items, the cycle fails and nothing is
   *   lost or placed;
   * - {@link RecipeBookPresetOptions.onFill} fires once per successful cycle.
   *
   * This requires {@link RecipeBookPresetOptions.inventory} and
   * {@link RecipeBookPresetOptions.gridSlots}; the preset never guesses a grid.
   */
  readonly placement?: 'host' | 'preset';
  /**
   * Inventory the `'preset'` placement policy reads and writes.
   *
   * Only read when `placement: 'preset'`. The preset does not bind the inventory
   * to a screen or own its lifecycle: the host still creates the `SlotBinding`,
   * paints the slots and calls {@link RecipeBookPreset.refresh} after external
   * changes. This option exists so the *policy* can be shared, not the binding.
   */
  readonly inventory?: InventoryState;
  /**
   * Row-major crafting-grid slot ids used by the `'preset'` placement policy.
   *
   * Its length decides the grid shape (see `inferRecipeGrid`: 4 → 2×2, 9 → 3×3),
   * so it must match the screen the book is attached to. The result slot is not
   * part of this list. Only read when `placement: 'preset'`.
   */
  readonly gridSlots?: readonly SlotId[];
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
   * Custom tab strip; defaults to {@link DEFAULT_RECIPE_BOOK_TABS}.
   *
   * The authored strip fits five 27px tabs (y = 3…138); more tabs would run into
   * the pager, so hosts that customise the strip should keep it at five.
   */
  readonly tabs?: readonly RecipeBookTab[];
  /**
   * Hold deadline for {@link RecipeBookPresetOptions.onPonder}, in ms.
   * Defaults to 900; tests use a small value or fake timers.
   */
  readonly ponderHoldMs?: number;
}

/** The mounted recipe book. */
export interface RecipeBookPreset {
  /** Root element, authored at 147×166 and scaled with `transform: scale()`. */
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
  /** Drop every listener, tooltip registration, icon, timer and the root element. */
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

/** Style keys whose numeric values are plain numbers, not lengths. */
const UNITLESS_STYLES = new Set(['zIndex', 'opacity', 'fontWeight', 'flexGrow', 'flexShrink', 'order']);

/** One prebuilt recipe button; the model swaps what it shows on each page. */
interface RecipeCell {
  readonly button: HTMLButtonElement;
  readonly icon: IconHandle;
  readonly count: HTMLSpanElement;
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
 * The returned element is authored at the vanilla 147×166 size and scaled as a
 * unit, so the host can drop it into any `aspect-ratio: 147 / 166` frame.
 */
export function createRecipeBookPreset(options: RecipeBookPresetOptions): RecipeBookPreset {
  const environment = options.environment;
  const doc = environment.document ?? document;
  const station = options.station ?? 'minecraft:crafting_table';
  const columns = Math.max(1, Math.floor(options.columns ?? DEFAULT_COLUMNS));
  const rows = Math.max(1, Math.floor(options.rows ?? DEFAULT_ROWS));
  const holdMs = Math.max(0, Math.floor(options.ponderHoldMs ?? PONDER_HOLD_MS));
  const tabs = options.tabs && options.tabs.length > 0 ? options.tabs : DEFAULT_RECIPE_BOOK_TABS;
  const canCraft = options.canCraft ?? ALWAYS_CRAFTABLE;
  const baseFilter = options.filter ?? null;
  const onFill = options.onFill;
  const onPonder = options.onPonder;
  // 26.4 ships station-specific filter icons; the legacy page only ever showed
  // the crafting variant because it only ever opened a crafting book.
  const furnaceStation = /furnace|smoker/.test(idPath(station));

  // Placement is opt-in: the default preserves "the preset asks, the host fills".
  const placementMode = options.placement ?? 'host';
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
  const tooltips = TooltipManager.for(doc, environment.locale, environment.fonts);
  const tooltipRegistrations: { dispose(): void }[] = [];
  function registerTooltip(el: HTMLElement, provider: () => RecipeTooltip | null): void {
    tooltipRegistrations.push(tooltips.register(el, provider));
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

  const model = new RecipeBookModel({
    index: options.index,
    station,
    columns,
    rows,
    // `RecipeBookOptions.filter` is optional, not nullable; `null` is the
    // model's "no predicate" sentinel only on `setFilter`.
    filter: combinedFilter() ?? undefined,
  });

  // -------------------------------------------------------------- helpers

  /** Create a chrome element with inline styles; every element is border-box. */
  function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    style: Readonly<Record<string, string | number>>,
    className?: string,
  ): HTMLElementTagNameMap[K] {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    el.style.boxSizing = 'border-box';
    for (const [key, value] of Object.entries(style)) {
      // Numeric authored pixels all become lengths; the few unitless CSS
      // properties (z-index, opacity) stay bare numbers.
      const cssValue =
        typeof value === 'number' && !UNITLESS_STYLES.has(key) ? `${value}px` : String(value);
      (el.style as unknown as Record<string, string>)[key] = cssValue;
    }
    return el;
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
   * so fall back to a small text placeholder instead of failing to build the
   * panel. `owned` icons are tracked for `dispose()`; the alternatives popup owns
   * its icons itself and disposes them when it closes.
   */
  function createIcon(itemId: string, size: number, owned = true): IconHandle {
    const factory = environment.createIcon;
    let handle: IconHandle;
    if (factory) {
      handle = factory({ id: itemId, count: 1 }, { size });
    } else {
      const el = doc.createElement('div');
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      el.style.overflow = 'hidden';
      el.style.fontSize = `${Math.max(6, Math.round(size * 0.45))}px`;
      el.style.lineHeight = `${size}px`;
      el.style.textAlign = 'center';
      const render = (stack: ItemStack | null): void => {
        el.textContent = stack ? (stack.id.split(':').pop() ?? '').slice(0, 2) : '';
      };
      render({ id: itemId, count: 1 });
      handle = {
        el,
        setStack: render,
        setSize: () => {},
        animated: false,
        dispose: () => el.remove(),
      };
    }
    if (owned) ownedIcons.push(handle);
    return handle;
  }

  /** Place a 16×16 icon at authored coordinates inside `parent`. */
  function placeIcon(handle: IconHandle, parent: HTMLElement, x: number, y: number): void {
    handle.el.style.position = 'absolute';
    handle.el.style.left = `${x}px`;
    handle.el.style.top = `${y}px`;
    handle.el.style.pointerEvents = 'none';
    parent.append(handle.el);
  }

  /**
   * Place a scaled-down ingredient icon on an alternatives button.
   *
   * The original used a 16px icon at `scale(0.375)`, so its visible 6px box sits
   * 5px inside the element box; positioning the element at `-3 + 7*cell` puts the
   * visible icon at `2 + 7*cell`, exactly as `appendMiniIcon` did.
   *
   * The scale lives on a wrapper rather than on the host's icon element: a CSS 3D
   * icon already owns its `transform`, and overwriting it would flatten the icon
   * instead of shrinking the preview.
   */
  function placeMiniIcon(handle: IconHandle, parent: HTMLElement, x: number, y: number): void {
    const { miniPitch, miniScale, miniOrigin, miniIconSize } = LAYOUT.overlay;
    const wrapper = element(
      'div',
      {
        position: 'absolute',
        left: miniOrigin + x * miniPitch,
        top: miniOrigin + y * miniPitch,
        width: miniIconSize,
        height: miniIconSize,
        transform: `scale(${miniScale})`,
        transformOrigin: '50% 50%',
        pointerEvents: 'none',
      },
      cls('recipe-book-mini-icon'),
    );
    wrapper.append(handle.el);
    parent.append(wrapper);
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
    if (!canPlace) return false;
    const result = model.placeInto(inventory, placementGridSlots, placementOptions());
    return result?.placed === true;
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

  const root = element(
    'div',
    {
      position: 'relative',
      width: LAYOUT.book.width,
      height: LAYOUT.book.height,
      transformOrigin: '0 0',
      // The tab strip hangs off the left edge at x = -32; the root must not clip
      // it. Declared explicitly so a host reset (`#id { overflow: hidden }`) or a
      // future refactor cannot silently swallow the tabs.
      overflow: 'visible',
      imageRendering: 'pixelated',
      userSelect: 'none',
      color: '#ffffff',
      font: '9px/9px Minecraft, Unifont, monospace',
      backgroundColor: '#3f3f3f',
    },
    cls('recipe-book'),
  );
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', '配方书');
  root.dataset.preset = 'recipe-book';

  currentScale = (() => {
    const candidate = options.scale ?? environment.scale ?? 1;
    return Number.isFinite(candidate) && candidate > 0 ? candidate : 1;
  })();

  function setScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) return;
    currentScale = scale;
    root.style.transform = `scale(${scale})`;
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
  // The 26.4 sheet is 256×256 with the 147×166 panel in its top-left corner, so
  // it has to be drawn at its natural size; the old stylesheet's `147px 166px`
  // was for a sheet that had already been cropped to the panel.
  let backgroundUrl: string | null = null;
  function applyBackground(): void {
    if (backgroundUrl) {
      root.style.backgroundImage = `url("${backgroundUrl}")`;
      root.style.backgroundRepeat = 'no-repeat';
      root.style.backgroundPosition = '0 0';
      root.style.backgroundSize = '256px 256px';
    }
  }

  // ------------------------------------------------------------------ tabs

  const tabViews: TabView[] = [];
  let tabUrl: string | null = null;
  let tabSelectedUrl: string | null = null;

  function syncTabs(): void {
    for (const view of tabViews) {
      const selected = view.definition.id === activeTabId;
      const url = selected ? tabSelectedUrl : tabUrl;
      view.button.style.left = `${selected ? LAYOUT.tab.selectedX : LAYOUT.tab.x}px`;
      view.button.style.backgroundImage = url ? `url("${url}")` : '';
      view.button.setAttribute('aria-selected', String(selected));
    }
  }

  for (const [indexInStrip, definition] of tabs.entries()) {
    const button = element(
      'button',
      {
        position: 'absolute',
        left: LAYOUT.tab.x,
        top: LAYOUT.tab.firstY + indexInStrip * LAYOUT.tab.pitchY,
        width: LAYOUT.tab.width,
        height: LAYOUT.tab.height,
        border: '0',
        padding: '0',
        background: 'none no-repeat 0 0',
        backgroundSize: `${LAYOUT.tab.width}px ${LAYOUT.tab.height}px`,
        cursor: 'pointer',
        zIndex: 1,
        imageRendering: 'pixelated',
      },
      cls('recipe-book-tab'),
    );
    button.type = 'button';
    button.dataset.tab = definition.id;
    button.setAttribute('aria-label', definition.label);
    // The tooltip is the document's shared one, not a `title` attribute, so the
    // label gets the same box as an item slot. The provider is re-read on hover,
    // which is what lets a future tab relabel itself without re-registering.
    registerTooltip(button, () => ({ stack: null, description: definition.label }));
    // Hover is a brightness filter rather than a `*_highlighted` sprite: the 26.4
    // pack ships `tab`/`tab_selected` but no `tab_highlighted`, so this reproduces
    // the original `.recipe-tab:hover { filter: brightness(1.08) }` treatment.
    button.addEventListener('mouseenter', () => {
      button.style.filter = 'brightness(1.08)';
    });
    button.addEventListener('mouseleave', () => {
      button.style.filter = '';
    });
    button.addEventListener('click', () => selectTab(definition));

    // One centred icon, or two side by side (the equipment/misc tabs).
    const iconPositions =
      definition.icons.length > 1
        ? [LAYOUT.tabIcon.leftX, LAYOUT.tabIcon.rightX]
        : [LAYOUT.tabIcon.singleX];
    definition.icons.slice(0, 2).forEach((itemId, iconIndex) => {
      const handle = createIcon(itemId, LAYOUT.tabIcon.size);
      placeIcon(handle, button, iconPositions[iconIndex] ?? LAYOUT.tabIcon.singleX, LAYOUT.tabIcon.y);
    });

    root.append(button);
    tabViews.push({ definition, button });
  }

  // ---------------------------------------------------------------- search

  const search = element(
    'input',
    {
      position: 'absolute',
      left: LAYOUT.search.x,
      top: LAYOUT.search.y,
      width: LAYOUT.search.width,
      height: LAYOUT.search.height,
      margin: '0',
      padding: `${LAYOUT.search.paddingY}px ${LAYOUT.search.paddingX}px`,
      border: `${LAYOUT.search.border}px solid transparent`,
      background: 'transparent',
      color: '#ffffff',
      outline: 'none',
      font: '8px/12px Minecraft, Unifont, monospace',
      imageRendering: 'pixelated',
      zIndex: 1,
    },
    cls('recipe-book-search'),
  );
  search.type = 'search';
  search.placeholder = '搜索...';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.maxLength = 50;
  search.setAttribute('aria-label', '搜索配方');
  // The placeholder colour would need a stylesheet rule; hosts that want the
  // vanilla grey can style `.if-recipe-book-search::placeholder` themselves.
  search.addEventListener('input', () => {
    closeAlternatives();
    model.setQuery(search.value);
  });
  search.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).key !== 'Escape') return;
    search.value = '';
    model.setQuery('');
    search.blur();
    event.stopPropagation();
  });

  let textFieldUrl: string | null = null;
  let textFieldHighlightedUrl: string | null = null;

  /**
   * Give the input the vanilla nine-slice border.
   *
   * 26.4's `text_field` is a 200×20 sprite with a 1px nine-slice border; a
   * `border-image` reproduces it at the authored 81×14 box. Without the sprite
   * the input gets a plain 1px border so it stays visible.
   */
  function applyTextField(highlighted: boolean): void {
    const url = highlighted ? textFieldHighlightedUrl : textFieldUrl;
    if (!url) {
      search.style.border = `${LAYOUT.search.border}px solid #555555`;
      return;
    }
    search.style.border = `${LAYOUT.search.border}px solid transparent`;
    search.style.borderImageSource = `url("${url}")`;
    search.style.borderImageSlice = `${LAYOUT.search.border} fill`;
    search.style.borderImageRepeat = 'stretch';
    search.style.borderImageWidth = `${LAYOUT.search.border}px`;
  }

  search.addEventListener('focus', () => applyTextField(true));
  search.addEventListener('blur', () => applyTextField(false));

  root.append(search);

  // ------------------------------------------------------- filter + station

  const filterButton = element(
    'button',
    {
      position: 'absolute',
      left: LAYOUT.filter.x,
      top: LAYOUT.filter.y,
      width: LAYOUT.filter.width,
      height: LAYOUT.filter.height,
      border: '0',
      padding: '0',
      background: 'none no-repeat 0 0',
      backgroundSize: `${LAYOUT.filter.width}px ${LAYOUT.filter.height}px`,
      cursor: 'pointer',
      zIndex: 1,
      imageRendering: 'pixelated',
    },
    cls('recipe-book-filter'),
  );
  filterButton.type = 'button';
  filterButton.dataset.action = 'filter';
  let filterHovered = false;
  filterButton.addEventListener('click', () => setCraftableOnly(!craftableOnly));
  // 26.4 ships `filter_enabled_highlighted` / `filter_disabled_highlighted`, so
  // the hover swaps the sprite like the original `:hover` rules did instead of
  // only dimming it.
  filterButton.addEventListener('mouseenter', () => {
    filterHovered = true;
    syncFilter();
  });
  filterButton.addEventListener('mouseleave', () => {
    filterHovered = false;
    syncFilter();
  });
  registerTooltip(filterButton, () => ({
    stack: null,
    description: craftableOnly ? '只显示可合成' : '显示全部配方',
  }));
  root.append(filterButton);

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
    const url = filterHovered && highlighted ? highlighted : base;
    // Clear as well as set: a fast toggle can land before both sprite URLs have
    // resolved, and a stale sprite would show the opposite state.
    filterButton.style.backgroundImage = url ? `url("${url}")` : '';
    // Packs without the `_highlighted` sprite fall back to the original
    // stylesheet's brightness hover.
    filterButton.style.filter = filterHovered && !highlighted ? 'brightness(1.12)' : '';
    filterButton.setAttribute('aria-pressed', String(craftableOnly));
    filterButton.setAttribute('aria-label', craftableOnly ? '只显示可合成' : '显示全部配方');
  }

  // ----------------------------------------------------------------- grid

  const cellCount = columns * rows;
  const cells: RecipeCell[] = [];
  const cellRecipes: (Recipe | null)[] = new Array(cellCount).fill(null);
  const cellTimers = new Set<ReturnType<typeof setTimeout>>();
  /** Output id → number of recipes producing it; repainted with the page. */
  const variantCounts = new Map<string, number>();

  /**
   * Tooltip for one recipe cell.
   *
   * The original showed the result's name/description and, when several recipes
   * share the result, a hint that right-click reveals them. `stack` gives the
   * normal item tooltip; the extra line only appears for multi-variant results.
   */
  function cellTooltip(index: number): RecipeTooltip | null {
    const recipe = cellRecipes[index];
    const output = recipe?.outputs[0];
    if (!recipe || !output) return null;
    const variants = variantCounts.get(output.id) ?? 1;
    return {
      stack: { id: output.id, count: output.count },
      ...(variants > 1 ? { description: `共 ${variants} 个配方，右键查看` } : {}),
    };
  }

  const slotSprites: Record<string, string | null> = {
    craftable: null,
    uncraftable: null,
    manyCraftable: null,
    manyUncraftable: null,
  };

  for (let index = 0; index < cellCount; index++) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const left = LAYOUT.grid.x + column * LAYOUT.grid.pitch;
    const top = LAYOUT.grid.y + row * LAYOUT.grid.pitch;
    const button = element(
      'button',
      {
        position: 'absolute',
        left,
        top,
        width: LAYOUT.grid.size,
        height: LAYOUT.grid.size,
        border: '0',
        padding: '0',
        background: 'none no-repeat 0 0',
        backgroundSize: `${LAYOUT.grid.size}px ${LAYOUT.grid.size}px`,
        cursor: 'pointer',
        imageRendering: 'pixelated',
      },
      cls('recipe-book-recipe'),
    );
    button.type = 'button';
    button.hidden = true;
    button.dataset.slotIndex = String(index);
    const icon = createIcon('minecraft:stone', LAYOUT.recipeIcon.size);
    icon.setStack(null);
    placeIcon(icon, button, LAYOUT.recipeIcon.x, LAYOUT.recipeIcon.y);
    const count = element('span', {
      position: 'absolute',
      right: '1px',
      bottom: '0',
      fontSize: '8px',
      lineHeight: '8px',
      color: '#ffffff',
      textShadow: '1px 1px 0 #3f3f3f',
      pointerEvents: 'none',
    });
    button.append(count);
    bindRecipeCell(button, index);
    registerTooltip(button, () => cellTooltip(index));
    root.append(button);
    cells.push({ button, icon, count, left, top });
  }

  /**
   * Bind click-to-fill and hold-to-ponder to one cell.
   *
   * Fill happens on `click` (so keyboard activation works too); a hold that
   * reaches `holdMs` fires `onPonder` and suppresses the click that follows the
   * release. Right-click opens the alternatives popup.
   */
  function bindRecipeCell(button: HTMLButtonElement, index: number): void {
    let ponderTimer: ReturnType<typeof setTimeout> | null = null;
    let ponderFired = false;

    const clearPonder = (): void => {
      if (ponderTimer === null) return;
      clearTimeout(ponderTimer);
      cellTimers.delete(ponderTimer);
      ponderTimer = null;
    };

    button.addEventListener('pointerdown', (event) => {
      if ((event as PointerEvent).button !== 0) return;
      ponderFired = false;
      // No callback means no gesture to wait for; skip the timer entirely.
      if (holdMs <= 0 || !onPonder) return;
      clearPonder();
      let timer: ReturnType<typeof setTimeout> | null = null;
      timer = setTimeout(() => {
        if (timer !== null) cellTimers.delete(timer);
        ponderTimer = null;
        const recipe = cellRecipes[index];
        if (!recipe) return;
        ponderFired = true;
        onPonder?.(recipe);
      }, holdMs);
      ponderTimer = timer;
      cellTimers.add(timer);
    });
    button.addEventListener('pointerup', clearPonder);
    button.addEventListener('pointerleave', clearPonder);
    button.addEventListener('pointercancel', () => {
      clearPonder();
      ponderFired = false;
    });
    button.addEventListener('click', () => {
      if (ponderFired) {
        ponderFired = false;
        return;
      }
      const recipe = cellRecipes[index];
      if (!recipe) return;
      activateRecipe(recipe);
    });
    // The original `.recipe-button:hover { filter: brightness(1.12) }` treatment;
    // there is no `*_highlighted` recipe-button sprite in the 26.4 pack.
    button.addEventListener('mouseenter', () => {
      button.style.filter = 'brightness(1.12)';
    });
    button.addEventListener('mouseleave', () => {
      button.style.filter = '';
    });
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
    previousHovered: false,
    nextHovered: false,
  };

  /**
   * Paint the pager's normal/hover sprite.
   *
   * 26.4 ships `page_backward_highlighted` / `page_forward_highlighted`, which is
   * exactly what the original `.recipe-page-button:hover` rules swapped in; packs
   * without them get the stylesheet's brightness fallback instead of no feedback.
   */
  function applyPagerSprites(): void {
    const previous = pager.previousHovered
      ? (pager.previousHighlightedUrl ?? pager.previousUrl)
      : pager.previousUrl;
    previousButton.style.backgroundImage = previous ? `url("${previous}")` : '';
    previousButton.style.filter =
      pager.previousHovered && !pager.previousHighlightedUrl ? 'brightness(1.12)' : '';
    const next = pager.nextHovered ? (pager.nextHighlightedUrl ?? pager.nextUrl) : pager.nextUrl;
    nextButton.style.backgroundImage = next ? `url("${next}")` : '';
    nextButton.style.filter = pager.nextHovered && !pager.nextHighlightedUrl ? 'brightness(1.12)' : '';
  }

  const previousButton = element(
    'button',
    {
      position: 'absolute',
      left: LAYOUT.pager.previousX,
      top: LAYOUT.pager.y,
      width: LAYOUT.pager.width,
      height: LAYOUT.pager.height,
      border: '0',
      padding: '0',
      background: 'none no-repeat 0 0',
      backgroundSize: `${LAYOUT.pager.width}px ${LAYOUT.pager.height}px`,
      cursor: 'pointer',
      zIndex: 1,
      imageRendering: 'pixelated',
    },
    cls('recipe-book-page'),
  );
  previousButton.type = 'button';
  previousButton.dataset.action = 'previous';
  previousButton.setAttribute('aria-label', '上一页');
  previousButton.hidden = true;
  previousButton.addEventListener('click', () => {
    closeAlternatives();
    model.previousPage();
  });
  previousButton.addEventListener('mouseenter', () => {
    pager.previousHovered = true;
    applyPagerSprites();
  });
  previousButton.addEventListener('mouseleave', () => {
    pager.previousHovered = false;
    applyPagerSprites();
  });
  registerTooltip(previousButton, () => ({ stack: null, description: '上一页' }));

  const nextButton = element(
    'button',
    {
      position: 'absolute',
      left: LAYOUT.pager.nextX,
      top: LAYOUT.pager.y,
      width: LAYOUT.pager.width,
      height: LAYOUT.pager.height,
      border: '0',
      padding: '0',
      background: 'none no-repeat 0 0',
      backgroundSize: `${LAYOUT.pager.width}px ${LAYOUT.pager.height}px`,
      cursor: 'pointer',
      zIndex: 1,
      imageRendering: 'pixelated',
    },
    cls('recipe-book-page'),
  );
  nextButton.type = 'button';
  nextButton.dataset.action = 'next';
  nextButton.setAttribute('aria-label', '下一页');
  nextButton.hidden = true;
  nextButton.addEventListener('click', () => {
    closeAlternatives();
    model.nextPage();
  });
  nextButton.addEventListener('mouseenter', () => {
    pager.nextHovered = true;
    applyPagerSprites();
  });
  nextButton.addEventListener('mouseleave', () => {
    pager.nextHovered = false;
    applyPagerSprites();
  });
  registerTooltip(nextButton, () => ({ stack: null, description: '下一页' }));

  const pageLabel = element(
    'span',
    {
      position: 'absolute',
      left: '0',
      top: LAYOUT.pager.labelY,
      width: LAYOUT.pager.labelWidth,
      textAlign: 'center',
      fontSize: '9px',
      lineHeight: '9px',
      color: '#ffffff',
      textShadow: '1px 1px 0 #3f3f3f',
      pointerEvents: 'none',
      zIndex: 1,
    },
    cls('recipe-book-page-label'),
  );
  pageLabel.hidden = true;
  root.append(previousButton, nextButton, pageLabel);

  // ------------------------------------------------------- alternatives popup

  const overlay = element(
    'div',
    {
      position: 'absolute',
      zIndex: 4,
      border: `${LAYOUT.overlay.border}px solid transparent`,
      backgroundColor: 'rgba(0, 0, 0, 0.4)',
    },
    cls('recipe-book-overlay'),
  );
  overlay.hidden = true;
  overlay.dataset.overlay = 'alternatives';
  overlay.addEventListener('contextmenu', (event) => event.preventDefault());
  root.append(overlay);

  let overlayRecipeUrl: string | null = null;
  let craftingOverlayUrl: string | null = null;
  let furnaceOverlayUrl: string | null = null;
  const overlayIcons: IconHandle[] = [];
  /** Tooltip registrations for the open options; lives exactly as long as the popup. */
  const overlayTooltips: { dispose(): void }[] = [];
  let overlayOutsideHandler: ((event: Event) => void) | null = null;
  let overlayKeyHandler: ((event: Event) => void) | null = null;

  function applyOverlayFrame(): void {
    if (overlayRecipeUrl) {
      overlay.style.border = `${LAYOUT.overlay.border}px solid transparent`;
      overlay.style.borderImageSource = `url("${overlayRecipeUrl}")`;
      overlay.style.borderImageSlice = `${LAYOUT.overlay.border} fill`;
      overlay.style.borderImageRepeat = 'stretch';
      overlay.style.borderImageWidth = `${LAYOUT.overlay.border}px`;
      overlay.style.backgroundColor = 'transparent';
    } else {
      // No `overlay_recipe` sprite: fall back to the documented 4px frame look
      // so the popup still reads as a panel rather than floating buttons.
      overlay.style.border = `${LAYOUT.overlay.border}px solid #c6c6c6`;
      overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.4)';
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
    const variants = model.recipes
      .filter((candidate) => candidate.outputs[0]?.id === output.id)
      .slice();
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

    overlay.style.width = `${width}px`;
    overlay.style.height = `${height}px`;
    // Clamp the popup inside the panel. `clientWidth` is not available in the
    // Node test DOM, so fall back to the authored size.
    const panelWidth = root.clientWidth || LAYOUT.book.width;
    const panelHeight = root.clientHeight || LAYOUT.book.height;
    overlay.style.left = `${Math.max(0, Math.min(panelWidth - width, anchorLeft))}px`;
    overlay.style.top = `${Math.max(0, Math.min(panelHeight - height, anchorTop))}px`;
    overlay.replaceChildren();
    overlay.hidden = false;

    variants.forEach((variant, index) => {
      const option = element(
        'button',
        {
          position: 'absolute',
          left: (index % maxColumns) * LAYOUT.overlay.pitch,
          top: LAYOUT.overlay.buttonY + Math.floor(index / maxColumns) * LAYOUT.overlay.pitch,
          width: LAYOUT.overlay.buttonSize,
          height: LAYOUT.overlay.buttonSize,
          border: '0',
          padding: '0',
          background: 'none no-repeat 0 0',
          backgroundSize: `${LAYOUT.overlay.buttonSize}px ${LAYOUT.overlay.buttonSize}px`,
          cursor: 'pointer',
          imageRendering: 'pixelated',
        },
        cls('recipe-book-overlay-button'),
      );
      option.type = 'button';
      option.dataset.recipe = variant.id;
      const title = recipeTitle(variant, environment);
      option.setAttribute('aria-label', title);
      const url = isCookingRecipe(variant) ? furnaceOverlayUrl : craftingOverlayUrl;
      if (url) {
        option.style.backgroundImage = `url("${url}")`;
      } else {
        option.style.backgroundColor = '#8b8b8b';
      }
      // Popup icons live only as long as the popup: pass `owned = false` so
      // `closeAlternatives` is the single owner (no double dispose).
      for (const preview of recipePreviewCells(variant)) {
        const handle = createIcon(preview.id, LAYOUT.overlay.miniIconSize, false);
        overlayIcons.push(handle);
        placeMiniIcon(handle, option, preview.x, preview.y);
      }
      // The original hovered an option and showed its title through the shared
      // tooltip; the option is a grid preview, so there is no single stack to
      // describe.
      overlayTooltips.push(tooltips.register(option, () => ({ stack: null, description: title })));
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
      const pageRecipes = model.pageRecipes;
      variantCounts.clear();
      for (const candidate of model.recipes) {
        const id = candidate.outputs[0]?.id;
        if (id) variantCounts.set(id, (variantCounts.get(id) ?? 0) + 1);
      }

      for (let index = 0; index < cells.length; index++) {
        const cell = cells[index];
        const recipe = pageRecipes[index] ?? null;
        cellRecipes[index] = recipe;
        if (!recipe) {
          cell.button.hidden = true;
          cell.icon.setStack(null);
          cell.count.textContent = '';
          cell.button.removeAttribute('data-recipe');
          continue;
        }
        const output = recipe.outputs[0] ?? null;
        const craftable = canCraft(recipe);
        const many = output ? (variantCounts.get(output.id) ?? 1) > 1 : false;
        const sprite = spriteFor(craftable, many);
        if (sprite) {
          cell.button.style.backgroundImage = `url("${sprite}")`;
          cell.button.style.backgroundColor = '';
          cell.button.style.border = '0';
        } else {
          // No slot sprite available: keep the button visible with a plain
          // vanilla-grey frame rather than an invisible click target.
          cell.button.style.backgroundImage = '';
          cell.button.style.backgroundColor = '#8b8b8b';
          cell.button.style.border = '1px solid #373737';
        }
        cell.icon.setStack(output ? { id: output.id, count: output.count } : null);
        cell.count.textContent = output && output.count > 1 ? String(output.count) : '';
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
    };
    // A microtask keeps the first paint after construction and coalesces the
    // burst of events a tab switch can produce (category + filter).
    void Promise.resolve().then(flush);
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
    imageUrl(SPRITES.furnaceOverlay).then((url) => {
      furnaceOverlayUrl = url;
    }),
    imageUrl(SPRITES.overlayRecipe).then((url) => {
      overlayRecipeUrl = url;
      if (!disposed) applyOverlayFrame();
    }),
    resolveFirst(SPRITES.textField).then((url) => {
      textFieldUrl = url;
      if (!disposed) applyTextField(false);
    }),
    resolveFirst(SPRITES.textFieldHighlighted).then((url) => {
      textFieldHighlightedUrl = url;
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
      for (const timer of cellTimers) clearTimeout(timer);
      cellTimers.clear();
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
