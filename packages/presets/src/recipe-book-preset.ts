/**
 * Recipe-book preset: the vanilla book as a host-agnostic DOM panel.
 *
 * `recipe-book.ts` owns the data half (categories, search, paging, placement);
 * this module is the other half: the 147×166 panel, its tabs, the 5×4 grid, the
 * pager, the craftable filter, the recipe-alternatives popup and the two
 * gestures (click to fill, hold to ponder).
 *
 * Three decisions shaped the code:
 *
 * 1. **The host fills, the preset asks.** Clicking a recipe only calls
 *    `onFill(recipe)`. The preset never imports `@itemframe/inventory`, so it
 *    works for a real inventory, a creative catalogue, a server-driven host, or
 *    a demo page — the host decides what "fill" means (`model.placeInto` is the
 *    usual answer).
 * 2. **Pixels come from the original stylesheet, not from this file.** Every
 *    authored coordinate lives in {@link LAYOUT} with the selector it came from.
 *    The legacy page guessed several of these (a 24×24 filter box around a 26×16
 *    sprite, a 100px search field at 2,2); this preset uses the real values.
 * 3. **One scaled unit.** The root element is authored at 147×166 and the whole
 *    thing is transformed by a single `scale()`, exactly like `ScreenView`'s GUI
 *    layer. Shapes and inline labels therefore stay pixel-aligned at every zoom.
 *
 * ```ts
 * const book = createRecipeBookPreset({
 *   index: app.recipes.index,
 *   environment: { createIcon, resolveImageUrl, locale: app.locale },
 *   canCraft: (recipe) => canCraftFromInventory(recipe),
 *   // The preset has already selected the recipe when this runs.
 *   onFill: (recipe) => book.model.placeInto(inventory, gridSlots),
 *   onPonder: (recipe) => ponder.open(recipe),
 * });
 * ```
 */

import { humanizePath, idPath, type ItemStack } from '@itemframe/core';
import type { Recipe, RecipeIndex, TagMap } from '@itemframe/recipes';
import { cls, type IconHandle, type UiEnvironment } from '@itemframe/ui';

import { RecipeBookModel } from './recipe-book.ts';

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
    iconX: 4,
    iconY: 4,
    iconSize: 16,
  },

  /**
   * Rewrite-only affordance, not in the original page: the legacy rewrite added
   * an `onOpenFurnace` shortcut to the book. With the filter at its real
   * 26×16/110,12 box, the only free 24×24 corner inside the 147×166 panel is
   * bottom-right (x=119..143, y=137..161 — the pager arrows are at 38 and 93 and
   * the page number is centred). This entry is *not* vanilla geometry; it exists
   * so the shortcut does not have to be re-derived by eye.
   */
  furnaceShortcut: { x: 119, y: 137, width: 24, height: 24 },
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
  filterEnabled: 'minecraft:gui/sprites/recipe_book/filter_enabled',
  filterDisabled: 'minecraft:gui/sprites/recipe_book/filter_disabled',
  /** Furnace-family stations get the flame icon variant, as in 26.4. */
  furnaceFilterEnabled: 'minecraft:gui/sprites/recipe_book/furnace_filter_enabled',
  furnaceFilterDisabled: 'minecraft:gui/sprites/recipe_book/furnace_filter_disabled',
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
   * Tag expansion for `RecipeBookModel.placeInto`.
   *
   * Accepted so a host can build one options object for both the preset and its
   * own placement call. The preset never places recipes itself, so it does not
   * read this field; `placeInto` already defaults to `index.tags`.
   */
  readonly tags?: TagMap;
  /** Extra predicate applied before pagination, in addition to the craftable toggle. */
  readonly filter?: (recipe: Recipe) => boolean;
  /** Whether the player can craft a recipe; drives the toggle and the slot frames. */
  readonly canCraft?: (recipe: Recipe) => boolean;
  /** Called on click, after `model.select(recipe)`; the host fills its grid. */
  onFill?(recipe: Recipe): void;
  /** Called after the pointer rests on a recipe for `ponderHoldMs`. */
  onPonder?(recipe: Recipe): void;
  /** Opens the host's furnace view; renders the rewrite-only shortcut when present. */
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
  /** Drop every listener, icon, timer and the root element. */
  dispose(): void;
}

// --------------------------------------------------------------- utilities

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
  const onOpenFurnace = options.onOpenFurnace;
  // 26.4 ships station-specific filter icons; the legacy page only ever showed
  // the crafting variant because it only ever opened a crafting book.
  const furnaceStation = /furnace|smoker/.test(idPath(station));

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
    button.title = definition.label;
    button.setAttribute('aria-label', definition.label);
    // Hover is a brightness filter rather than the `*_highlighted` sprites: it
    // keeps the sprite resolution to one URL per tab and matches the old page's
    // `filter: brightness(1.08)`.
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
  filterButton.addEventListener('click', () => setCraftableOnly(!craftableOnly));
  filterButton.addEventListener('mouseenter', () => {
    filterButton.style.filter = 'brightness(1.12)';
  });
  filterButton.addEventListener('mouseleave', () => {
    filterButton.style.filter = '';
  });
  root.append(filterButton);

  const filterSprites = {
    enabled: null as string | null,
    disabled: null as string | null,
  };

  function syncFilter(): void {
    const url = craftableOnly ? filterSprites.enabled : filterSprites.disabled;
    // Clear as well as set: a fast toggle can land before both sprite URLs have
    // resolved, and a stale sprite would show the opposite state.
    filterButton.style.backgroundImage = url ? `url("${url}")` : '';
    filterButton.setAttribute('aria-pressed', String(craftableOnly));
    const label = craftableOnly ? '只显示可合成' : '显示全部配方';
    filterButton.title = label;
    filterButton.setAttribute('aria-label', label);
  }

  if (onOpenFurnace) {
    const furnaceButton = element(
      'button',
      {
        position: 'absolute',
        left: LAYOUT.furnaceShortcut.x,
        top: LAYOUT.furnaceShortcut.y,
        width: LAYOUT.furnaceShortcut.width,
        height: LAYOUT.furnaceShortcut.height,
        border: '0',
        padding: '0',
        background: 'none no-repeat 0 0',
        backgroundSize: `${LAYOUT.furnaceShortcut.width}px ${LAYOUT.furnaceShortcut.height}px`,
        cursor: 'pointer',
        zIndex: 1,
        imageRendering: 'pixelated',
      },
      cls('recipe-book-furnace'),
    );
    furnaceButton.type = 'button';
    furnaceButton.dataset.action = 'open-furnace';
    furnaceButton.title = '打开熔炉';
    furnaceButton.setAttribute('aria-label', '打开熔炉');
    furnaceButton.addEventListener('click', () => onOpenFurnace?.());
    root.append(furnaceButton);
    void imageUrl(SPRITES.furnaceOverlay).then((url) => {
      if (disposed || !url) return;
      furnaceButton.style.backgroundImage = `url("${url}")`;
    });
  }

  // ----------------------------------------------------------------- grid

  const cellCount = columns * rows;
  const cells: RecipeCell[] = [];
  const cellRecipes: (Recipe | null)[] = new Array(cellCount).fill(null);
  const cellTimers = new Set<ReturnType<typeof setTimeout>>();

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
      closeAlternatives();
      model.select(recipe);
      onFill?.(recipe);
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
  };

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
   * Show every recipe that produces the same item as `recipe`.
   *
   * This mirrors the original right-click popup: craftable variants first, then
   * a 24×24 button per variant, with the crafting/furnace overlay sprite
   * indicating which family the variant belongs to.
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
      option.title = recipeTitle(variant, environment);
      option.setAttribute('aria-label', option.title);
      const url = isCookingRecipe(variant) ? furnaceOverlayUrl : craftingOverlayUrl;
      if (url) {
        option.style.backgroundImage = `url("${url}")`;
      } else {
        option.style.backgroundColor = '#8b8b8b';
      }
      const variantOutput = variant.outputs[0];
      if (variantOutput) {
        // Popup icons live only as long as the popup: pass `owned = false` so
        // `closeAlternatives` is the single owner (no double dispose).
        const handle = createIcon(variantOutput.id, LAYOUT.overlay.iconSize, false);
        handle.setStack({ id: variantOutput.id, count: variantOutput.count });
        overlayIcons.push(handle);
        placeIcon(handle, option, LAYOUT.overlay.iconX, LAYOUT.overlay.iconY);
      }
      option.addEventListener('click', () => {
        closeAlternatives();
        model.select(variant);
        onFill?.(variant);
      });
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
      const variantsByOutput = new Map<string, number>();
      for (const candidate of model.recipes) {
        const id = candidate.outputs[0]?.id;
        if (id) variantsByOutput.set(id, (variantsByOutput.get(id) ?? 0) + 1);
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
        const many = output ? (variantsByOutput.get(output.id) ?? 1) > 1 : false;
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
        cell.button.title = title;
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

  function applyPagerSprites(): void {
    if (pager.previousUrl) previousButton.style.backgroundImage = `url("${pager.previousUrl}")`;
    if (pager.nextUrl) nextButton.style.backgroundImage = `url("${pager.nextUrl}")`;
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
    imageUrl(SPRITES.pageBackward).then((url) => {
      pager.previousUrl = url;
      if (!disposed) applyPagerSprites();
    }),
    imageUrl(SPRITES.pageForward).then((url) => {
      pager.nextUrl = url;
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
      for (const handle of ownedIcons) handle.dispose();
      ownedIcons.length = 0;
      model.dispose();
      root.remove();
    },
  };
}
