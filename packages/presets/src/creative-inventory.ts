/**
 * Creative-inventory preset — the creative menu as one self-contained widget.
 *
 * This is a reconstruction of the original site's creative menu
 * (`randommech-site-itemframe/creative-inventory.js` + the `.creative-*` rules in
 * its `styles.css`). That implementation is the specification: the geometry
 * below is not "designed", it is copied rule by rule, which is why every group in
 * {@link LAYOUT} cites the selector it came from.
 *
 * Structure of the original, reproduced here:
 *
 * ```
 * shell  195×216  (pager 24 + stage 192)
 * ├── pager 195×24      prev / "n / m" / next   — pages the TAB STRIP
 * └── stage 195×192
 *     ├── panel 195×136 at y=28                  — the actual GUI sheet
 *     │   ├── title, search box
 *     │   ├── 9×5 item grid at (9, 18), pitch 18  — pages via the scrollbar
 *     │   ├── survival 3×9 at (9, 54) + hotbar at (9, 112)
 *     │   ├── scrollbar track at (175, 18), 112 tall
 *     │   └── destroy slot at (173, 112)
 *     └── tab buttons 26×32
 *         ├── top row: 5 paged item tabs (x = 0, 27, 54, 81, 108) + persistent
 *         │            tabs at x = 142 / 169 (hotbar, search)
 *         └── bottom row: 5 paged item tabs + persistent tabs at x = 142 / 169
 *                          (admin, survival inventory), y = 160
 * ```
 *
 * The four persistent tabs are part of the preset, not of the host's item-tab
 * data: search, the survival inventory ("survival"), the saved hotbars and the
 * admin tab. The admin tab is hidden by default — that is exactly what commit
 * 79a6341 did to the original, which appended `if (tab.key == 'op_blocks')
 * continue;` to the tab layout pass.
 *
 * ## Interaction model
 *
 * The catalogue slots are *widgets not bound to a container*: a picker slot shows
 * a fake stack that can be taken forever. The hotbar row and the survival-inventory
 * tab are the opposite — they are bound to the player inventory and move real
 * stacks. Both kinds route through a `Menu` from `@itemframe/inventory`, which is
 * the only place the mouse rules live (screens never contain click logic), and
 * every slot element registers its tooltip with the document-wide
 * `TooltipManager`. The widget layer (`@itemframe/ui`) only paints.
 *
 * Catalogue picker click matrix, exactly as vanilla implements it:
 *
 * | cursor           | button / modifier        | result                          |
 * |------------------|--------------------------|---------------------------------|
 * | empty            | left / right click       | take one item                   |
 * | empty            | middle click / shift     | take a full stack (no quick move)|
 * | same item        | left click               | add one item to the cursor      |
 * | same item        | right click              | destroy one from the cursor     |
 * | different item   | left click               | destroy the whole cursor stack  |
 * | different item   | right click              | destroy one from the cursor     |
 * | any cursor       | number key 1–9           | overwrite that hotbar slot with |
 * |                  |                          | a full stack of the picker item |
 *
 * Destroy slot: throws away whatever the cursor carries.
 *
 * Shift-click ("quick move") is tab dependent, which is why `Menu.setQuickMove`
 * exists and is refreshed whenever the active tab changes:
 *
 * | active tab          | quick-moved slot | result                                 |
 * |---------------------|------------------|----------------------------------------|
 * | survival inventory  | hotbar item      | moved into the main inventory          |
 * | survival inventory  | main item        | moved into the hotbar                  |
 * | every other tab     | hotbar / main    | destroyed (creative has no inventory)  |
 * | every tab           | catalogue picker | full stack onto the cursor, no routing |
 *
 * Unlike the original, the preset never touches a global `window` object: taking
 * an item lands on the shared `Cursor` (or the host inventory's cursor), the
 * catalogue is infinite (the model's item list is never consumed), and the same
 * stack is still reported through `onPick` for hosts that mirror the cursor.
 *
 * ## Item scrolling
 *
 * The item grid scrolls a whole row at a time, exactly like the original page
 * (`creative-inventory.js`, `maxScrollRows`): `scrollRow` is the first visible
 * item row and the grid renders `items.slice(scrollRow * columns, …)`. The highest
 * valid row is `ceil(itemCount / columns) - visibleRows`, so the last partial row
 * is reachable — the page-style "n / m" pager above the stage belongs to the *tab
 * strip* and is unrelated to the items. The wheel and a scrollbar drag move by
 * rows; the scrollbar thumb only travels, it never stretches.
 *
 * `columns` / `rows` default to the authored 9×5 ({@link LAYOUT}.grid); a host
 * whose sheet uses another grid shape can override them, and the row arithmetic
 * follows.
 *
 * ## Unlock mode
 *
 * `unlockable: true` mirrors the original page's "只显示已有物品" (show only
 * obtained) filter: a checkbox in the chrome (left of the title, or next to the
 * search field on the search tab) hides locked items, and locked items — drawn
 * with the dimmed `__lock` overlay — can never be taken. The host owns the unlock
 * list through `isUnlocked`; the filter state is preset-local and starts off.
 *
 * ## Destroy slot
 *
 * The destroy slot is empty on purpose: the vanilla panel sheet already paints the
 * X, so the widget must not ask the icon factory for a placeholder. The preset
 * wraps the environment for slot widgets so a host factory that renders *some*
 * fallback for `null` (the reference site renders stone) cannot put an item in an
 * empty slot. It is still a real menu `destroy` slot, so clicking it discards the
 * carried stack.
 *
 * ## Styling contract
 *
 * No part of the preset is styled inline. The visual rules — geometry, colours,
 * sprites, `:hover` / `:focus` / disabled / `[aria-selected]` states, the search
 * field's inset shadow and the unlock checkbox — live in the static
 * `presets.css` (published as `@itemframe/presets/style.css`). JS only supplies
 * what CSS cannot know: the resolved sprite URL (`--if-texture`,
 * `--if-texture-selected`, …), the authored position of a paged tab (`--if-x` /
 * `--if-y`), the scrollbar thumb's travel (`--if-scroller-top`) and the GUI scale
 * (`--if-scale`). State is expressed as classes and data attributes
 * (`data-visible`, `[aria-selected]`, `data-locked`, `data-enabled`, `.is-hover`),
 * never as inline `display`/`left` values. That is what makes the menu overridable
 * from a host stylesheet without `!important`.
 */

import {
  DEFAULT_STACK_LIMIT,
  getDeclaredMaxStackSize,
  humanizePath,
  idPath,
  sameItem,
  type ItemStack,
  type TextComponent,
} from '@itemframe/core';
import {
  InventoryState,
  Menu,
  type MenuSlot,
  type QuickMoveProvider,
  type SlotDefinition,
} from '@itemframe/inventory';
import {
  DestroyItemSlotWidget,
  SearchInput,
  ItemPickerSlotWidget,
  SlotWidget,
  TooltipManager,
  cls,
  h,
  placeholderIcon,
  plainTextOf,
  removeElement,
  textElement,
  type IconFactory,
  type IconHandle,
  type UiEnvironment,
} from '@itemframe/ui';
import { CreativeInventoryModel, type CreativeTab } from './creative.ts';

/** Texture id prefix understood by `UiEnvironment.resolveImageUrl`. */
const TEXTURE_BASE = 'minecraft:gui';
/** Panel sheets: `container/creative_inventory/tab_items.png` etc. */
const PANEL_TEXTURE_BASE = `${TEXTURE_BASE}/container/creative_inventory`;
/** Tab and scrollbar sprites: `sprites/container/creative_inventory/…`. */
const CREATIVE_SPRITE_BASE = `${TEXTURE_BASE}/sprites/container/creative_inventory`;
/** Vanilla widget buttons (`sprites/widget/button.png`, …). */
const WIDGET_SPRITE_BASE = `${TEXTURE_BASE}/sprites/widget`;
/** The plain slot and its hover highlight. */
const SLOT_SPRITE_BASE = `${TEXTURE_BASE}/sprites/container`;

/**
 * Every authored coordinate, in GUI pixels (the game's 1× scale).
 *
 * The comments name the original rule each group comes from. Do not "tidy" these:
 * the old stylesheet and the old script disagree in places (the scrollbar uses a
 * fixed 15 px handle and a track constant of 112 with a 17 px subtraction), and a
 * reconstruction is only exact if it keeps those quirks where they are visible.
 */
export const LAYOUT = {
  /** `.creative-shell { width: 195px; height: 216px }` — the whole widget. */
  width: 195,
  height: 216,
  /** `.creative-pager { width: 195px; height: 24px }`, stacked above the stage. */
  pager: {
    height: 24,
    /** `.creative-page-button { top: 3px; width: 18px; height: 18px }`. */
    buttonTop: 3,
    buttonSize: 18,
    /** `.creative-page-label { top: 6px }`. */
    labelTop: 6,
  },
  /** `.creative-stage { width: 195px; height: 192px }` — tabs attach to the stage. */
  stage: {
    width: 195,
    height: 192,
  },
  /** `.creative-panel { left: 0; top: 28px; width: 195px; height: 136px }`. */
  panel: {
    x: 0,
    y: 28,
    width: 195,
    height: 136,
  },
  /** `.creative-tab { width: 26px; height: 32px }` and `placeTabButton()` in the script. */
  tabs: {
    width: 26,
    height: 32,
    /** `27 * column`. */
    pitch: 27,
    /** Top row: `top: 0`. */
    top: 0,
    /** Bottom row: `top: 160`. */
    bottom: 160,
    /** `PANEL_W - 27 * (7 - column) + 1` for the right-aligned persistent tabs. */
    rightInset: 1,
    /** `tab_*_N` sprites exist for N = column + 1 = 1..7. */
    spriteColumns: 7,
    /** Five item-tab columns per row, ten item tabs per tab page. */
    perRow: 5,
    perPage: 10,
    /** `.creative-tab-icon { left: 5px; top: 9px }` / `.creative-tab.bottom … { top: 7px }`. */
    iconLeft: 5,
    iconTop: 9,
    iconBottomTop: 7,
  },
  /** `.creative-title { left: 8px; top: 6px }`. */
  title: {
    x: 8,
    y: 6,
  },
  /** `.creative-search { left: 82px; top: 6px; width: 80px; height: 9px }`. */
  search: {
    x: 82,
    y: 6,
    width: 80,
    height: 9,
  },
  /** `GRID_X = 9`, `GRID_Y = 18`, `SLOT = 18`, 9×5; `.creative-slot { 16×16 }`. */
  grid: {
    x: 9,
    y: 18,
    columns: 9,
    rows: 5,
    pitch: 18,
    slotSize: 16,
  },
  /** `MAIN_Y = 54` — the survival inventory's three rows. */
  inventory: {
    x: 9,
    y: 54,
    columns: 9,
    rows: 3,
  },
  /** `HOTBAR_Y = 112` — the hotbar row is always drawn in the creative panel. */
  hotbar: {
    x: 9,
    y: 112,
    columns: 9,
  },
  /** `.creative-scroller { left: 175px; top: 18px; width: 12px; height: 15px }`; `SCROLLER_TRACK = 112`. */
  scroller: {
    x: 175,
    y: 18,
    width: 12,
    handleHeight: 15,
    trackHeight: 112,
  },
  /** `.creative-destroy { left: 173px; top: 112px; width: 16px; height: 16px }`. */
  destroy: {
    x: 173,
    y: 112,
    width: 16,
    height: 16,
  },
  /**
   * Vanilla slot chrome: the 18×18 `slot` sprite is drawn one pixel outside the
   * 16×16 item box, the 24×24 `slot_highlight_*` sprites four pixels outside it.
   */
  slot: {
    size: 16,
    spriteSize: 18,
    spriteOffset: -1,
    highlightSize: 24,
    highlightOffset: -4,
  },
  /** GUI sheets are 256×256 with the panel artwork in the top-left corner. */
  sheet: {
    size: 256,
  },
} as const;

/**
 * BEM-ish class inside the creative stylesheet: `part('panel')` names
 * `.if-preset-creative__panel`.
 *
 * The class prefix still comes from `cls()`, so a host that renames the library
 * prefix gets matching selectors in the injected stylesheet. The root itself is
 * `.if-preset-creative` (see `CLS_ROOT`), a child always belongs to one root.
 */
function part(name: string): string {
  return cls(`preset-creative__${name}`);
}

/** Root class of the stylesheet; `cls('preset')` is added too (shared preset hook). */
const CLS_ROOT = (): string => `${cls('preset')} ${cls('preset-creative')}`;

/** Persistent tab kinds; also the built-in tab ids. */
export type CreativePersistentKind = 'search' | 'inventory' | 'hotbar' | 'admin';

/**
 * A fixed (non-paged) tab of the creative strip.
 *
 * The four defaults live in the old site's `creative-tabs.json`; they are part of
 * the preset because they do not come from the host's item catalogue.
 */
export interface CreativePersistentTab {
  /** Stable id used by {@link CreativeInventoryPresetOptions.showPersistentTabs}. */
  readonly id: string;
  /** Label shown as the panel title (translatable). */
  readonly title: TextComponent;
  /** Icon shown in the tab. Defaults to no icon. */
  readonly icon?: ItemStack;
  /** Which content the tab shows; also fixes its position in the strip. */
  readonly kind: CreativePersistentKind;
}

/**
 * Where each persistent tab sits. `hotbar` + `search` are the right-hand slots of
 * the top row, `admin` (old key: `op_blocks`) + `inventory` of the bottom row —
 * the `persistentPositions` table in `updateTabLayout()`.
 */
const PERSISTENT_SLOTS: Readonly<Record<CreativePersistentKind, { readonly row: 'top' | 'bottom'; readonly column: number }>> = {
  hotbar: { row: 'top', column: 5 },
  search: { row: 'top', column: 6 },
  admin: { row: 'bottom', column: 5 },
  inventory: { row: 'bottom', column: 6 },
};

/**
 * The old site's four fixed tabs.
 *
 * Labels and icons are the ones hardcoded by the original (`creative-tabs.json`).
 * They are translatable components so a host can localize them through
 * `itemframe.creative.*`; the fallbacks intentionally keep the original strings.
 * Pass `persistentTabs` to override them wholesale.
 */
export const DEFAULT_PERSISTENT_TABS: readonly CreativePersistentTab[] = Object.freeze([
  {
    id: 'hotbar',
    kind: 'hotbar',
    title: { translate: 'itemframe.creative.hotbar', fallback: '已保存的快捷栏' },
    icon: { id: 'minecraft:bookshelf', count: 1 },
  },
  {
    id: 'search',
    kind: 'search',
    title: { translate: 'itemframe.creative.search', fallback: '搜索物品' },
    icon: { id: 'minecraft:compass', count: 1 },
  },
  {
    id: 'admin',
    kind: 'admin',
    title: { translate: 'itemframe.creative.admin', fallback: '管理员用品' },
    // The original used `command_block`; that item is not part of the 26.4 item
    // catalogue, so the preset falls back to the admin-only barrier block.
    icon: { id: 'minecraft:barrier', count: 1 },
  },
  {
    id: 'inventory',
    kind: 'inventory',
    title: { translate: 'itemframe.creative.inventory', fallback: '生存模式物品栏' },
    icon: { id: 'minecraft:chest', count: 1 },
  },
]);

/** Fallback strings from the original, used when the locale has no entry. */
const FALLBACK_SEARCH = '搜索...';
const FALLBACK_DESTROY = '销毁物品';
const FALLBACK_PREVIOUS_PAGE = '上一页';
const FALLBACK_NEXT_PAGE = '下一页';
/**
 * Label of the unlock filter toggle, unchanged from the original page.
 *
 * It deliberately stays Chinese: the legacy site is the reference, and the library
 * has no translation for this chrome string (a host can relabel the element
 * through its class).
 */
const FALLBACK_ONLY_UNLOCKED = '只显示已有物品';

/**
 * Slot-id namespaces.
 *
 * The catalogue pickers use `grid.N`, the bound player slots reuse the vanilla
 * `main.N` / `hotbar.N` ids produced by `@itemframe/inventory`'s layout helpers,
 * and the destroy slot has one stable id. Keeping the bound ids standard is what
 * lets a host pass its own `InventoryState` and have the preset drive it.
 */
const GRID_SLOT_PREFIX = 'grid.';
const MAIN_SLOT_PREFIX = 'main.';
const HOTBAR_SLOT_PREFIX = 'hotbar.';
/** Id of the destroy slot (a `Menu` `destroy` kind slot). */
const DESTROY_SLOT_ID = 'destroy';
/** Size of the bound player inventory the preset shows. */
const MAIN_SLOT_COUNT = LAYOUT.inventory.rows * LAYOUT.inventory.columns;
const HOTBAR_SLOT_COUNT = LAYOUT.hotbar.columns;

/** The standard main-inventory ids (`main.0` … `main.26`). */
const MAIN_SLOT_IDS: readonly string[] = Object.freeze(
  Array.from({ length: MAIN_SLOT_COUNT }, (_, index) => `${MAIN_SLOT_PREFIX}${index}`),
);
/** The standard hotbar ids (`hotbar.0` … `hotbar.8`). */
const HOTBAR_SLOT_IDS: readonly string[] = Object.freeze(
  Array.from({ length: HOTBAR_SLOT_COUNT }, (_, index) => `${HOTBAR_SLOT_PREFIX}${index}`),
);

/** What a click reported through {@link CreativeInventoryPresetOptions.onPick} means. */
export type CreativePickAction = 'take' | 'destroy';

/** Options for {@link createCreativeInventoryPreset}. */
export interface CreativeInventoryPresetOptions {
  /** Item tabs, in display order; they fill the top row first, then the bottom. */
  readonly tabs: readonly CreativeTab[];
  /**
   * Host services: icon factory, texture URL resolver and locale.
   *
   * The DOM is built synchronously; textures are applied when
   * `resolveImageUrl` resolves, so tests and text-only hosts can omit it.
   */
  readonly environment: UiEnvironment;
  /**
   * `'all'` (default) is vanilla creative: every item can be taken.
   * `'unlocked'` draws every item but only lets `isUnlocked` items be picked.
   */
  readonly mode?: 'unlocked' | 'all';
  /** Predicate for `mode: 'unlocked'`. Defaults to "everything is unlocked". */
  readonly isUnlocked?: (id: string) => boolean;
  /** Predicate for `mode: 'unlocked'`. Defaults to "everything is obtainable". */
  readonly isObtainable?: (id: string) => boolean;
  /**
   * Enables the "只显示已有物品" (show only unlocked) filter of the original page.
   *
   * `false` (default) keeps vanilla creative: every item is takeable and no
   * toggle exists. `true` adds the checkbox to the chrome, marks items the
   * {@link isUnlocked} provider rejects with the locked overlay and makes them
   * untakeable; checking the box hides them from the grid entirely.
   *
   * The toggle state is preset-local: it starts off for every preset instance, so
   * a host that keeps the preset alive across opens should call
   * {@link CreativeInventoryPreset.setShowOnlyUnlocked} with `false` when it opens
   * (or build a fresh preset, which resets it anyway).
   */
  readonly unlockable?: boolean;
  /**
   * Grid width in slots. Defaults to the authored 9 ({@link LAYOUT}.grid.columns).
   * The item grid's row arithmetic (`ceil(itemCount / columns) - rows`) follows it,
   * so a host whose panel sheet has a different width scrolls correctly.
   */
  readonly columns?: number;
  /**
   * Visible item rows. Defaults to the authored 5 ({@link LAYOUT}.grid.rows); the
   * number of scroll positions is `ceil(itemCount / columns) - rows`.
   */
  readonly rows?: number;
  /**
   * Ids of the persistent tabs to show. Defaults to every tab except `admin`,
   * which is the state the original reached in commit 79a6341.
   */
  readonly showPersistentTabs?: readonly string[];
  /**
   * Player inventory the hotbar row and the survival-inventory tab bind to.
   *
   * Omit it and the preset owns an empty one whose ids are the standard
   * `main.0…26` / `hotbar.0…8`; the returned `inventory` lets a host fill it.
   * Pass the scene's `InventoryState` to share stacks (and the shared cursor)
   * with the other screens open at the same time; it must expose those same
   * standard ids, which is what the player-inventory layout helpers produce.
   * Ids the inventory does not define simply render as permanently empty slots.
   */
  readonly inventory?: InventoryState;
  /**
   * Called when a catalogue slot or the destroy slot is used.
   *
   * The click itself is already applied to the shared cursor, so this callback is
   * for hosts that mirror the cursor (sound, analytics, a legacy held-item layer).
   * `'take'` is the infinite creative source (the model is never consumed);
   * `'destroy'` means "throw away whatever the cursor is holding".
   */
  readonly onPick?: (stack: ItemStack | null, action: CreativePickAction) => void;
  /** Initial GUI scale. Defaults to `environment.scale ?? 1`. */
  readonly scale?: number;
  /** Replace the four built-in persistent tabs (titles, icons, localized ids). */
  readonly persistentTabs?: readonly CreativePersistentTab[];
}

/** A live creative menu. */
export interface CreativeInventoryPreset {
  /** Root element, already sized for the current scale. Append it wherever. */
  readonly el: HTMLElement;
  /** Item-tab model: tab/page/query state for the host's catalogue. */
  readonly model: CreativeInventoryModel;
  /**
   * The menu that decides what every click means.
   *
   * Exposed so a host can listen to `menu.events` or read `menu.cursor`; the
   * preset itself is the only thing that should rebuild it.
   */
  readonly menu: Menu;
  /**
   * The player inventory behind the hotbar row and the survival-inventory tab.
   *
   * This is the host's instance when `options.inventory` was supplied, otherwise
   * the preset-owned empty one (disposed with the preset).
   */
  readonly inventory: InventoryState;
  /**
   * First visible item row (0-based) of the catalogue grid.
   *
   * Row-based, like the original page: the grid shows `items.scrollRow * columns`
   * onwards. Reset to 0 when the tab or the search query changes.
   */
  readonly scrollRow: number;
  /** Highest valid {@link scrollRow} for the active view; 0 when everything fits. */
  readonly maxScrollRow: number;
  /** True while the "show only unlocked" filter hides locked items. */
  readonly showOnlyUnlocked: boolean;
  /** Scroll the item grid by whole rows (clamped; negative scrolls up). */
  scrollByRows(rows: number): void;
  /** Set the "show only unlocked" filter (no-op when the preset is not unlockable). */
  setShowOnlyUnlocked(on: boolean): void;
  /** Change the GUI scale; the widget scales as one unit. */
  setScale(scale: number): void;
  /** Fit into `container` (like `ScreenView.fitTo`); returns the applied scale. */
  fitTo(container: HTMLElement, maxScale?: number): number;
  /** Repaint from current state, e.g. after `isUnlocked` changed. */
  refresh(): void;
  /** Remove the DOM, dispose icons and both models. Idempotent. */
  dispose(): void;
}

/** Clamp `value` into `[min, max]`; `NaN` becomes `min`. */
function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** A positive integer option, falling back to `fallback` for junk input. */
function positiveInt(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

/** Position of the item tab at `indexInPage` (0..9) inside a tab page. */
function itemTabSlot(indexInPage: number): { row: 'top' | 'bottom'; column: number; x: number; y: number } {
  const row: 'top' | 'bottom' = indexInPage < LAYOUT.tabs.perRow ? 'top' : 'bottom';
  const column = indexInPage % LAYOUT.tabs.perRow;
  return {
    row,
    column,
    x: column * LAYOUT.tabs.pitch,
    y: row === 'top' ? LAYOUT.tabs.top : LAYOUT.tabs.bottom,
  };
}

/**
 * Horizontal position of a right-aligned persistent tab.
 * Mirrors `PANEL_W - 27 * (7 - column) + 1`.
 */
function persistentTabX(column: number): number {
  return LAYOUT.width - LAYOUT.tabs.pitch * (LAYOUT.tabs.spriteColumns - column) + LAYOUT.tabs.rightInset;
}

/**
 * Build the empty player inventory a standalone preset binds to.
 *
 * The ids match `@itemframe/inventory`'s `playerInventory()` / `hotbar()` helpers,
 * so a host that later switches to a shared inventory can keep the same widgets.
 * Containers stay separate (`main` / `hotbar`) so the two rows can route between
 * each other without relying on materialised quick-move rules.
 */
function createDefaultPlayerInventory(): InventoryState {
  const slots: SlotDefinition[] = [];
  for (let index = 0; index < MAIN_SLOT_COUNT; index += 1) {
    slots.push({ id: MAIN_SLOT_IDS[index], container: 'main', role: 'player-inventory', group: 'main' });
  }
  for (let index = 0; index < HOTBAR_SLOT_COUNT; index += 1) {
    slots.push({ id: HOTBAR_SLOT_IDS[index], container: 'hotbar', role: 'player-inventory', group: 'hotbar' });
  }
  return new InventoryState({ slots, hotbar: HOTBAR_SLOT_IDS });
}

/**
 * One rendered slot: the widget plus the vanilla chrome around it.
 *
 * The widget owns the icon, count label and accessibility; the chrome
 * (`slot-highlight` and `lock`, both part of the preset stylesheet) is the
 * author's texture overlay from the original page. Its *geometry and visibility*
 * are stylesheet rules keyed on the slot's state (`:hover`/`.is-hover`,
 * `[data-locked]`); the preset only resolves the sprite URLs into
 * `--if-texture`. DOM order is the only z-index story: the back highlight is
 * prepended (behind the icon), the front one appended.
 */
interface SlotView<T extends SlotWidget = SlotWidget> {
  readonly widget: T;
}

/** A tab button; the icon wrapper is a stylesheet-positioned child of the button. */
interface TabButtonView {
  readonly button: HTMLButtonElement;
  /** Index in the host's `tabs` array for item tabs; -1 for persistent tabs. */
  readonly index: number;
  readonly persistent: CreativePersistentTab | undefined;
}

/**
 * Create a working creative inventory.
 *
 * ```ts
 * const preset = createCreativeInventoryPreset({
 *   tabs,
 *   environment: { createIcon, resolveImageUrl, locale },
 *   onPick: (stack, action) => {
 *     if (action === 'take') playPickSound();
 *     else playDestroySound();
 *   },
 * });
 * document.body.append(preset.el);
 * preset.fitTo(document.body);
 * // The shared cursor carries what the player picked:
 * preset.menu.cursor.stack;
 * ```
 */
export function createCreativeInventoryPreset(
  options: CreativeInventoryPresetOptions,
): CreativeInventoryPreset {
  const environment: UiEnvironment = options.environment ?? {};
  /**
   * The canonical creative-tab format reserves `op` for the operator items.
   *
   * Its items are the admin tab's catalogue and are deliberately kept out of the
   * player-facing tabs (and out of the search union), which is what vanilla does.
   * `admin` is accepted as an alias so a host that already renamed it keeps working.
   */
  const isAdminTabId = (id: string): boolean => id === 'op' || id === 'admin';
  const itemTabs = options.tabs.filter((tab) => !isAdminTabId(tab.id));
  const adminTabs = options.tabs.filter((tab) => isAdminTabId(tab.id));

  /** Union of the admin tabs, deduped in authored order. */
  function adminPool(): readonly (string | ItemStack)[] {
    const seen = new Set<string>();
    const pool: (string | ItemStack)[] = [];
    for (const tab of adminTabs) {
      for (const item of tab.items) {
        const id = typeof item === 'string' ? item : item.id;
        if (!id || id === 'air' || id === 'minecraft:air' || seen.has(id)) continue;
        seen.add(id);
        pool.push(item);
      }
    }
    return pool;
  }
  const mode = options.mode ?? 'all';
  const isUnlocked = options.isUnlocked ?? (() => true);
  const createIcon: IconFactory = environment.createIcon ?? placeholderIcon;
  /** `unlockable` adds the original page's "show only unlocked" toggle. */
  const unlockable = options.unlockable === true;
  /**
   * Whether the unlocked provider gates taking at all.
   *
   * `unlockable` is the new switch; `mode: 'unlocked'` is kept so existing hosts
   * (and the preset's own earlier tests) keep their "draw but do not take locked
   * items" behaviour without a toggle.
   */
  const gatedByUnlock = unlockable || mode === 'unlocked';

  /**
   * Grid shape.
   *
   * The authored sheet is 9×5; a host whose panel uses another shape overrides
   * these and the row arithmetic `ceil(itemCount / columns) - rows` follows. The
   * slot count is the product, so the DOM always matches the configured grid.
   */
  const gridColumns = positiveInt(options.columns, LAYOUT.grid.columns);
  const gridRows = positiveInt(options.rows, LAYOUT.grid.rows);
  const gridSlotCount = gridColumns * gridRows;

  /**
   * The document the whole preset lives in.
   *
   * The visual rules ship in the static `presets.css` (published as
   * `@itemframe/presets/style.css`); only the document-wide tooltip is installed
   * at runtime, and it needs the same document the slots are built in.
   */
  const presetDocument: Document = environment.document ?? document;

  /**
   * The environment handed to *slot widgets*.
   *
   * `SlotWidget` asks its icon factory for an icon of `null` when a slot is
   * empty. A host factory may render a fallback for `null` (the reference site
   * renders stone), which would put an item into every empty slot — including the
   * destroy slot, whose X is already painted by the panel sheet. Wrapping the
   * factory here keeps "empty" empty for all slots while still delegating real
   * stacks to the host.
   */
  const slotEnvironment: UiEnvironment = {
    ...environment,
    createIcon: (stack, iconOptions) =>
      stack ? createIcon(stack, iconOptions) : placeholderIcon(null, iconOptions),
  };

  // ---------------------------------------------------------------- inventory
  /**
   * The player inventory behind the hotbar row and the survival-inventory tab.
   *
   * A host inventory is used as-is (its cursor is the one the preset drives);
   * otherwise the preset owns an empty one so it stays self-contained.
   */
  const inventory = options.inventory ?? createDefaultPlayerInventory();
  const ownsInventory = options.inventory === undefined;
  const inventorySlotIds = new Set(inventory.slotIds);
  /** Bound ids that really exist; a menu slot for a missing id would throw on click. */
  const boundMainIds = MAIN_SLOT_IDS.filter((id) => inventorySlotIds.has(id));
  const boundHotbarIds = HOTBAR_SLOT_IDS.filter((id) => inventorySlotIds.has(id));

  // ---------------------------------------------------------------- textures
  /** One resolve per texture id, shared by every element that uses it. */
  const textureUrls = new Map<string, Promise<string | null>>();
  /**
   * Per-element, per-property token so a late promise cannot overwrite a newer
   * texture. Keyed by property as well as element because one element can carry
   * several variants at once (a tab has `--if-texture` *and*
   * `--if-texture-selected`; a pager button has three variants).
   */
  const textureTokens = new Map<HTMLElement, Map<string, number>>();

  function textureUrl(id: string): Promise<string | null> {
    const cached = textureUrls.get(id);
    if (cached) return cached;
    let pending: Promise<string | null>;
    try {
      pending = environment.resolveImageUrl
        ? Promise.resolve(environment.resolveImageUrl(id)).catch(() => null)
        : Promise.resolve(null);
    } catch {
      pending = Promise.resolve(null);
    }
    textureUrls.set(id, pending);
    return pending;
  }

  /**
   * Resolve sprite `id` and publish its URL as custom property `property`.
   *
   * The stylesheet does the painting (`background-image: var(--if-texture)`); the
   * preset never writes `backgroundImage` itself, because an inline declaration
   * would make the sprite impossible for a page to override. `property` names
   * which variant slot the URL belongs in — plain, `--if-texture-selected`,
   * `--if-texture-hover`, `--if-texture-disabled`, `--if-texture-size`… — and CSS
   * chooses between the variants by state.
   */
  function setTexture(el: HTMLElement, id: string, property = '--if-texture'): void {
    const tokens = textureTokens.get(el) ?? new Map<string, number>();
    textureTokens.set(el, tokens);
    const token = (tokens.get(property) ?? 0) + 1;
    tokens.set(property, token);
    void textureUrl(id).then((url) => {
      if (disposed || !url || tokens.get(property) !== token) return;
      el.style.setProperty(property, `url("${url}")`);
    });
  }

  // ------------------------------------------------------------------- models
  const model = new CreativeInventoryModel({ tabs: itemTabs, locale: environment.locale });
  /**
   * Search owns a second catalogue.
   *
   * `CreativeInventoryModel` filters *within one tab* and its tab list is frozen
   * at construction, but the vanilla search tab searches the union of every tab.
   * Rather than change that model (it is a shared, already-tested building block),
   * the preset reuses it over a synthetic single-tab catalogue of the union —
   * same ranking, paging and query semantics, no duplicated filtering code.
   */
  let searchModel: CreativeInventoryModel | null = null;
  const subscriptions: { dispose(): void }[] = [];

  function searchPool(): readonly (string | ItemStack)[] {
    const seen = new Set<string>();
    const pool: (string | ItemStack)[] = [];
    for (const tab of itemTabs) {
      for (const item of tab.items) {
        const id = typeof item === 'string' ? item : item.id;
        if (!id || id === 'air' || id === 'minecraft:air' || seen.has(id)) continue;
        seen.add(id);
        pool.push(item);
      }
    }
    return pool;
  }

  function ensureSearchModel(): CreativeInventoryModel {
    if (searchModel) return searchModel;
    searchModel = new CreativeInventoryModel({
      tabs: [{ id: '__creative_search__', title: 'Search', items: searchPool() }],
      locale: environment.locale,
    });
    subscriptions.push(
      searchModel.events.on('changed', (event) => {
        if (viewMode !== 'search') return;
        // A new query starts at the first row; a page change is irrelevant to the
        // row-based grid.
        if (event.reason === 'query') scrollRowValue = 0;
        refresh();
      }),
    );
    return searchModel;
  }

  subscriptions.push(
    model.events.on('changed', (event) => {
      if (event.reason === 'tab') {
        // A programmatic `model.setTab()` should behave like a tab click: show
        // the item grid and, when needed, flip to the tab page holding the tab.
        viewMode = 'items';
        tabPage = Math.floor(model.tabIndex / LAYOUT.tabs.perPage);
        scrollRowValue = 0;
      } else if (event.reason === 'query') {
        scrollRowValue = 0;
      }
      refresh();
    }),
  );

  // --------------------------------------------------------------------- DOM
  /**
   * Root: the box the page lays out.
   *
   * It reserves the *scaled* footprint (`195×216 × --if-scale`) because the menu
   * is drawn with a transform, and a transformed child contributes its unscaled
   * size to normal flow. The visual root rules are in the preset stylesheet; the
   * only thing the preset writes on the root is `--if-scale` (see `applyScale`).
   */
  const el = h('div', {
    className: CLS_ROOT(),
    attrs: {
      'data-screen': 'minecraft:creative',
      role: 'dialog',
      'aria-label': 'Creative inventory',
    },
    dataset: { creativeInventory: '' },
  });

  /** Authored-size layer; the stylesheet scales it by the inherited `--if-scale`. */
  const layer = h('div', { className: part('layer') });
  el.append(layer);

  // `.creative-shell { width: 195px; height: 216px }`
  const shell = h('div', { className: part('shell') });
  layer.append(shell);

  // Pager: prev / "n / m" / next, above the stage.
  const pager = h('div', { className: part('pager') });
  shell.append(pager);

  const pageLabel = h('div', {
    className: part('page-label'),
    dataset: { creativePageLabel: '' },
  });
  pageLabel.textContent = '1 / 1';

  /**
   * Create one page button.
   *
   * Geometry and the 9-slice sprite are stylesheet rules; the preset only
   * resolves the three texture variants (normal / hovered / disabled) that the
   * stylesheet chooses between with `:hover` and `:disabled`. That is why there
   * is no per-button hover bookkeeping any more.
   */
  function createPageButton(which: 'previous' | 'next'): HTMLButtonElement {
    const button = h('button', {
      className: part('page-button'),
      attrs: {
        type: 'button',
        'data-creative-page': which,
        'aria-label': which === 'previous' ? FALLBACK_PREVIOUS_PAGE : FALLBACK_NEXT_PAGE,
      },
    });
    button.textContent = which === 'previous' ? '<' : '>';
    return button;
  }

  /** Publish the three widget-button sprite variants the stylesheet chooses between. */
  function applyPageButtonTextures(button: HTMLButtonElement): void {
    setTexture(button, `${WIDGET_SPRITE_BASE}/button`, '--if-texture');
    setTexture(button, `${WIDGET_SPRITE_BASE}/button_highlighted`, '--if-texture-hover');
    setTexture(button, `${WIDGET_SPRITE_BASE}/button_disabled`, '--if-texture-disabled');
  }

  const previousButton = createPageButton('previous');
  const nextButton = createPageButton('next');
  applyPageButtonTextures(previousButton);
  applyPageButtonTextures(nextButton);
  pager.append(previousButton, pageLabel, nextButton);

  // `.creative-stage { width: 195px; height: 192px }` — tabs attach to the stage.
  const stage = h('div', { className: part('stage') });
  shell.append(stage);

  // Panel: the 256×256 sheet's top-left 195×136, cropped by `--if-texture-size`.
  const panel = h('div', {
    className: part('panel'),
    dataset: { creativePanel: '' },
  });
  stage.append(panel);

  const titleEl = h('div', {
    className: part('title'),
    dataset: { creativeTitle: '' },
  });

  const searchPlaceholder = environment.locale
    ? environment.locale.translate('itemframe.creative.search', undefined, { fallbackText: FALLBACK_SEARCH })
    : FALLBACK_SEARCH;

  // The original painted a mirrored copy of the text so the field could use the
  // Minecraft font with its split shadow; that widget is `SearchInput` now, shared
  // with the recipe book. The wrapper (`.if-preset-creative__search`) keeps the
  // authored box, border and inset shadow; the input inside is transparent.
  const searchField = new SearchInput({
    document: presetDocument,
    ...(environment.fonts ? { fonts: environment.fonts } : {}),
    className: part('search'),
    dataset: { creativeSearch: '' },
    x: LAYOUT.search.x,
    y: LAYOUT.search.y,
    width: LAYOUT.search.width,
    height: LAYOUT.search.height,
    placeholder: searchPlaceholder,
    ariaLabel: searchPlaceholder,
  });
  searchField.setVisible(false);
  const searchInput = searchField.el;

  /**
   * The "show only unlocked" toggle of the original page.
   *
   * Only created when `unlockable` is on: the original appended it to the panel
   * unconditionally and merely hid it, but a non-unlockable preset must not expose
   * a checkbox that does nothing. Placement and the box/checked styling live in
   * `presets.css` (`__only-toggle` / `__only-input` / `__only-box` / `__only-label`);
   * the preset only owns the state and the search-tab variant.
   */
  let onlyToggleEl: HTMLElement | null = null;
  let onlyCheckboxEl: HTMLInputElement | null = null;
  if (unlockable) {
    const checkbox = h('input', {
      className: part('only-input'),
      attrs: { type: 'checkbox', 'aria-label': FALLBACK_ONLY_UNLOCKED },
    });
    const box = h('span', { className: part('only-box') });
    const label = h('span', { className: part('only-label'), text: FALLBACK_ONLY_UNLOCKED });
    const toggle = h('label', {
      className: part('only-toggle'),
      dataset: { creativeOnlyUnlocked: '', visible: 'true', mode: 'normal' },
    });
    toggle.append(checkbox, box, label);
    toggle.addEventListener('pointerdown', (event) => {
      // The toggle is chrome, not a catalogue slot: do not let the root's
      // pointer handling treat it as a click on the panel.
      event.stopPropagation();
    });
    checkbox.addEventListener('change', () => setShowOnlyUnlocked(checkbox.checked));
    onlyToggleEl = toggle;
    onlyCheckboxEl = checkbox;
  }

  /**
   * Slot layers.
   *
   * The stylesheet makes them `display: contents`, not absolutely-positioned
   * full-size boxes: a visible overlay with `inset: 0` would sit on top of the
   * grid and swallow every pointer event (the original page's bug). With
   * `contents` the layer generates no box at all, so the only things that can be
   * hit are the slot widgets themselves — and no ancestor opts out of hit
   * testing. Visibility is a `data-visible` attribute so the rule stays in CSS.
   */
  const gridLayer = h('div', {
    className: part('grid'),
    dataset: { creativeGrid: '', visible: 'false' },
  });
  const mainLayer = h('div', {
    className: part('main'),
    dataset: { creativeMain: '', visible: 'false' },
  });
  const hotbarLayer = h('div', {
    className: part('hotbar'),
    dataset: { creativeHotbar: '', visible: 'true' },
  });

  // Scrollbar track at (175, 18), 112 tall; the handle is the only visible part
  // (the groove is painted into the panel sheet).
  const scrollerTrack = h('div', {
    className: part('scroller'),
    dataset: { creativeScrollTrack: '', enabled: 'false', visible: 'false' },
  });
  /**
   * The thumb.
   *
   * Vanilla never stretches the 12×15 `scroller` sprite: it is a fixed-size sprite
   * that is *moved* along the 112 px track. The authored 12×15 box is a stylesheet
   * rule and only `--if-scroller-top` is written by `renderScroller`; that is what
   * makes "travel without stretching" structural rather than a comment.
   */
  const scrollerHandle = h('div', {
    className: part('scroller-handle'),
    dataset: { creativeScroller: '' },
  });
  scrollerTrack.append(scrollerHandle);
  // Both variants live as variables; `[data-enabled]` on the track picks one.
  setTexture(scrollerHandle, `${CREATIVE_SPRITE_BASE}/scroller`, '--if-texture');
  setTexture(scrollerHandle, `${CREATIVE_SPRITE_BASE}/scroller_disabled`, '--if-texture-disabled');

  panel.append(
    titleEl,
    searchField.field,
    ...(onlyToggleEl ? [onlyToggleEl] : []),
    gridLayer,
    mainLayer,
    hotbarLayer,
    scrollerTrack,
  );

  // -------------------------------------------------------------- view state
  /** Which content the panel currently shows. */
  let viewMode: 'items' | CreativePersistentKind = 'items';
  /** Zero-based page of the tab strip (ten item tabs per page). */
  let tabPage = 0;
  let disposed = false;
  const requestedScale = options.scale ?? environment.scale ?? 1;
  let scale =
    Number.isFinite(requestedScale) && requestedScale > 0 ? requestedScale : 1;
  let previousDisabled = false;
  let nextDisabled = false;
  /** Slot the pointer is over; the number keys target it. */
  let hoveredSlot: string | null = null;
  /**
   * First visible item row.
   *
   * Row scrolling is a preset-local view state, not model state: the model still
   * owns filtering/tab/query, while the grid window is `scrollRow * columns` into
   * the filtered list. That is what lets a partial last row be reached.
   */
  let scrollRowValue = 0;
  /** Highest valid row for the current catalogue; recomputed by `renderGrid`. */
  let computedMaxScrollRow = 0;
  /** Whole filtered catalogue for the active view (after the unlock filter). */
  let catalogItems: readonly ItemStack[] = [];
  /** The slice currently painted into the picker widgets. */
  let windowStacks: readonly ItemStack[] = [];
  /** Local "show only unlocked" filter state (always false when not unlockable). */
  let showOnlyUnlocked = false;

  const icons: IconHandle[] = [];

  // ------------------------------------------------------------------ slots
  /**
   * Build the chrome around one widget.
   *
   * The widget already owns the icon and count label; the original page painted
   * the 18×18 slot sprite and the two 24×24 highlight sprites from the creative
   * atlas, so the chrome elements are appended to the widget's own box. Every
   * size/position/visibility rule is in the stylesheet (keyed on the widget's
   * `:hover`/`.is-hover`/`[data-locked]` state); here the preset only labels the
   * widget with the preset class and resolves the sprite URLs into variables. The
   * back highlight is prepended (behind the icon), the front one appended (above
   * it) — DOM order is the whole z-index story.
   */
  function createSlotView<T extends SlotWidget>(
    widget: T,
    withLock: boolean,
  ): SlotView<T> {
    widget.el.classList.add(part('slot'));
    setTexture(widget.el, `${SLOT_SPRITE_BASE}/slot`);

    const hoverBack = createSlotHighlight('back');
    const hoverFront = createSlotHighlight('front');
    // Behind the icon: `prepend` keeps DOM order, so the front sprite appended
    // below is the one that paints over the item.
    widget.el.prepend(hoverBack);
    widget.el.append(hoverFront);

    if (withLock) {
      widget.el.append(h('div', { className: part('lock') }));
    }

    // The chrome elements stay local: the stylesheet reaches them through the
    // `__slot-highlight` / `__lock` classes and the widget's state attributes.
    // The visual hover state is CSS; the class is the explicit hook the preset
    // keeps in sync (the number-key target needs the same pointerenter anyway).
    // That is why no handler touches `style.display` any more.
    widget.el.addEventListener('pointerenter', () => {
      hoveredSlot = widget.id;
      widget.el.classList.add('is-hover');
    });
    widget.el.addEventListener('pointerleave', () => {
      if (hoveredSlot === widget.id) hoveredSlot = null;
      widget.el.classList.remove('is-hover');
    });
    return { widget };
  }

  function createSlotHighlight(kind: 'back' | 'front'): HTMLElement {
    const highlight = h('div', {
      className: `${part('slot-highlight')} ${part(`slot-highlight--${kind}`)}`,
      dataset: { highlight: kind },
    });
    setTexture(highlight, `${SLOT_SPRITE_BASE}/slot_highlight_${kind}`);
    return highlight;
  }

  /** Every widget that must be disposed and that gets a tooltip registration. */
  const slotViews: SlotView[] = [];
  const gridViews: SlotView<ItemPickerSlotWidget>[] = [];
  const gridIndexById = new Map<string, number>();
  const boundViews = new Map<string, SlotView>();

  // Catalogue: one picker per configured grid cell, at the authored coordinates.
  // They are widgets *not* bound to a container; `Menu` turns a click into an
  // infinite take. The slot count is `columns × rows` so an overridden grid shape
  // (e.g. a 5×4 host sheet) windows the catalogue correctly.
  for (let row = 0; row < gridRows; row += 1) {
    for (let column = 0; column < gridColumns; column += 1) {
      const index = row * gridColumns + column;
      const slotId = `${GRID_SLOT_PREFIX}${index}`;
      const widget = new ItemPickerSlotWidget({
        id: slotId,
        x: LAYOUT.grid.x + column * LAYOUT.grid.pitch,
        y: LAYOUT.grid.y + row * LAYOUT.grid.pitch,
        size: LAYOUT.slot.size,
        environment: slotEnvironment,
      });
      widget.el.dataset.item = '';
      widget.el.dataset.locked = 'false';
      widget.el.dataset.kind = 'picker';
      const view = createSlotView(widget, true);
      gridViews.push(view);
      gridIndexById.set(slotId, index);
      gridLayer.append(widget.el);
    }
  }

  // Survival inventory + hotbar: real player slots, so they are plain widgets
  // bound to the inventory through the menu's `slot` kind.
  for (let row = 0; row < LAYOUT.inventory.rows; row += 1) {
    for (let column = 0; column < LAYOUT.inventory.columns; column += 1) {
      const slotId = `${MAIN_SLOT_PREFIX}${row * LAYOUT.inventory.columns + column}`;
      const widget = new SlotWidget({
        id: slotId,
        x: LAYOUT.inventory.x + column * LAYOUT.grid.pitch,
        y: LAYOUT.inventory.y + row * LAYOUT.grid.pitch,
        size: LAYOUT.slot.size,
        environment: slotEnvironment,
      });
      widget.el.dataset.item = '';
      widget.el.dataset.kind = 'slot';
      const view = createSlotView(widget, false);
      boundViews.set(slotId, view);
      mainLayer.append(widget.el);
    }
  }
  for (let column = 0; column < LAYOUT.hotbar.columns; column += 1) {
    const slotId = `${HOTBAR_SLOT_PREFIX}${column}`;
    const widget = new SlotWidget({
      id: slotId,
      x: LAYOUT.hotbar.x + column * LAYOUT.grid.pitch,
      y: LAYOUT.hotbar.y,
      size: LAYOUT.slot.size,
      environment: slotEnvironment,
    });
    widget.el.dataset.item = '';
    widget.el.dataset.kind = 'slot';
    const view = createSlotView(widget, false);
    boundViews.set(slotId, view);
    hotbarLayer.append(widget.el);
  }
  for (const view of gridViews) slotViews.push(view);
  for (const view of boundViews.values()) slotViews.push(view);

  // The destroy slot is a first-class widget: empty, self-describing, and the
  // menu throws away whatever the cursor carries when it is clicked.
  const destroyWidget = new DestroyItemSlotWidget({
    id: DESTROY_SLOT_ID,
    x: LAYOUT.destroy.x,
    y: LAYOUT.destroy.y,
    size: LAYOUT.destroy.width,
    environment: slotEnvironment,
  });
  destroyWidget.el.dataset.creativeDestroy = '';
  destroyWidget.el.dataset.visible = 'false';
  // Explicitly empty: the panel sheet paints the X, and `slotEnvironment` keeps a
  // host factory's `null` fallback (stone) out of this slot.
  destroyWidget.el.dataset.item = '';
  destroyWidget.setStack(null);
  destroyWidget.el.setAttribute('aria-label', FALLBACK_DESTROY);
  destroyWidget.el.classList.add(part('destroy'));
  const destroyView = createSlotView(destroyWidget, false);
  slotViews.push(destroyView);
  panel.append(destroyWidget.el);

  // ------------------------------------------------------------------- menu
  /**
   * The menu drives every click. Its slot list is fixed for the lifetime of the
   * preset (the catalogue always owns the same `columns × rows` slots); what
   * changes per tab is the *content* (`pickerItem` reads the current row window)
   * and the quick-move rule (`setQuickMove`, refreshed by `syncMenu`).
   */
  const menuSlots: MenuSlot[] = [
    ...[...gridIndexById.keys()].map((id): MenuSlot => ({ id, kind: 'picker' })),
    ...boundMainIds.map((id): MenuSlot => ({ id })),
    ...boundHotbarIds.map((id): MenuSlot => ({ id })),
    { id: DESTROY_SLOT_ID, kind: 'destroy' },
  ];

  /**
   * What a picker slot hands out.
   *
   * The slot's item comes from the current row window, so scrolling changes what
   * a picker hands out without rebuilding the menu. `Menu` clamps
   * `takeFromPicker` to its picker stack size, but the number-key shortcut copies
   * `item.count`, so the source reports a *full* stack; the visible catalogue item
   * is still a single unit.
   */
  function pickerItem(slotId: string): ItemStack | null {
    const index = gridIndexById.get(slotId);
    if (index === undefined) return null;
    const stack = windowStacks[index] ?? null;
    if (!stack || !canTake(stack)) return null;
    return { ...stack, count: getDeclaredMaxStackSize(stack) ?? DEFAULT_STACK_LIMIT };
  }

  const menu = new Menu({
    slots: menuSlots,
    inventory,
    pickerItem,
    quickMove: creativeQuickMove,
  });

  // ------------------------------------------------------------- tooltips
  /**
   * One tooltip for the whole document, shared with every other screen on the
   * page. Each slot registers `() => menu.describe(id)` so the destroy slot can
   * explain itself while the cursor is full and picker tooltips always describe
   * the item currently under the pointer.
   */
  const tooltips = TooltipManager.for(presetDocument, environment.locale);
  const tooltipRegistrations: { dispose(): void }[] = [];
  for (const view of slotViews) {
    tooltipRegistrations.push(
      tooltips.register(view.widget.el, () => menu.describe(view.widget.id)),
    );
  }

  // ------------------------------------------------------------- interactions
  /**
   * Route one pointer press to the menu.
   *
   * The mapping is the vanilla one: middle button is "take a full stack" (passed
   * as `middle`, since the generic button type only knows left/right), shift +
   * left is quick-move, and everything else is a plain click. The destroy slot
   * ignores quick-move (the provider has nothing to move) and always destroys.
   */
  function onSlotPointerDown(event: PointerEvent, slotId: string): void {
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    event.preventDefault();
    event.stopPropagation();
    el.focus();
    const kind = menu.slot(slotId)?.kind ?? 'slot';
    if (event.button === 1) {
      menu.click(slotId, { middle: true });
      return;
    }
    if (event.shiftKey && event.button === 0 && kind !== 'destroy') {
      menu.quickMove(slotId);
      return;
    }
    menu.click(slotId, { button: event.button === 2 ? 'right' : 'left' });
  }

  for (const view of slotViews) {
    const slotId = view.widget.id;
    view.widget.el.addEventListener('pointerdown', (event) =>
      onSlotPointerDown(event as PointerEvent, slotId),
    );
  }

  /**
   * The cursor is shared, so `Menu` actions are the single source of truth for
   * what a host might want to mirror (a sound, analytics, a legacy held item).
   */
  subscriptions.push(
    menu.events.on('action', (action) => {
      if (action.kind === 'pick' && action.slotId !== undefined) {
        const stack = menu.get(action.slotId);
        if (stack) {
          const count = Math.max(1, Math.min(action.count ?? stack.count, stack.count));
          options.onPick?.({ ...stack, count }, 'take');
        }
        return;
      }
      if (action.kind === 'destroy') options.onPick?.(null, 'destroy');
    }),
  );

  // Bound slots repaint from the inventory itself; the preset never keeps a
  // second copy of the player's stacks.
  subscriptions.push(
    inventory.events.on('slot:change', ({ slotId, stack }) => paintBoundSlot(slotId, stack)),
  );
  subscriptions.push(inventory.events.on('changed', () => renderInventorySlots()));

  // --------------------------------------------------------------- tab buttons
  function createTabButton(
    label: TextComponent,
    dataset: Record<string, string>,
    iconStack: ItemStack | null,
  ): TabButtonView {
    const button = h('button', {
      className: part('tab'),
      dataset: { ...dataset, visible: 'false' },
      attrs: { type: 'button', 'aria-label': plainTextOf(label, environment.locale) },
    });
    const iconWrap = h('div', { className: part('tab-icon') });
    if (iconStack) {
      const icon = createIcon(iconStack, { size: LAYOUT.slot.size });
      icons.push(icon);
      iconWrap.append(icon.el);
    }
    button.append(iconWrap);
    stage.append(button);
    return { button, index: -1, persistent: undefined };
  }

  /** Register the tab's translated name as a hover tooltip (the hidden tab label). */
  function registerTabTooltip(button: HTMLElement, title: TextComponent): void {
    tooltipRegistrations.push(
      tooltips.register(button, () => ({ stack: null, description: plainTextOf(title, environment.locale) })),
    );
  }

  const itemTabViews: TabButtonView[] = itemTabs.map((tab, index) => {
    // `model.iconFor` prefers the host's curated `tabs[].icon` (a string id or a
    // full stack) and only falls back to the tab's first catalogue item when the
    // tab carries no icon. The site maps `data/creative-tabs.json`'s icon here,
    // so the preset must never invent a different one.
    const view = createTabButton(
      tab.title,
      { tabKind: 'item', tabId: tab.id },
      model.iconFor(tab),
    );
    registerTabTooltip(view.button, tab.title);
    view.button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      selectItemTab(index);
    });
    return { ...view, index };
  });

  const persistentDefinitions = options.persistentTabs ?? DEFAULT_PERSISTENT_TABS;
  const requestedPersistent = options.showPersistentTabs
    ? new Set(options.showPersistentTabs)
    : null;
  const persistentTabs = persistentDefinitions.filter((tab) => {
    if (requestedPersistent) return requestedPersistent.has(tab.id);
    // The admin tab is laid out only when the canonical data provided op items;
    // otherwise keep the original page's behaviour (commit 79a6341 hid it).
    if (tab.kind === 'admin') return adminPool().length > 0;
    return true;
  });

  const persistentViews: TabButtonView[] = persistentTabs.map((tab) => {
    const view = createTabButton(
      tab.title,
      { tabKind: 'persistent', tabId: tab.id, persistentKind: tab.kind },
      tab.icon ?? null,
    );
    registerTabTooltip(view.button, tab.title);
    view.button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      selectPersistent(tab.kind);
    });
    return { ...view, persistent: tab };
  });

  function persistentFor(kind: CreativePersistentKind): CreativePersistentTab | undefined {
    return persistentTabs.find((tab) => tab.kind === kind);
  }

  // ------------------------------------------------------------------ paint
  /**
   * Publish a tab's two sprite variants and its row.
   *
   * The stylesheet picks between the variants with `[aria-selected="true"]` and
   * offsets the icon by `[data-sprite-row="bottom"]`, so both URLs are resolved
   * here once and selection never has to be re-rendered for the sprite. N = the
   * column + 1 (the `tab_*_N` sprites exist for N = 1..7).
   */
  function applyTabSprite(button: HTMLElement, row: 'top' | 'bottom', column: number): void {
    const index = clamp(column + 1, 1, LAYOUT.tabs.spriteColumns);
    button.dataset.spriteRow = row;
    button.dataset.spriteIndex = String(index);
    setTexture(button, `${CREATIVE_SPRITE_BASE}/tab_${row}_unselected_${index}`);
    setTexture(
      button,
      `${CREATIVE_SPRITE_BASE}/tab_${row}_selected_${index}`,
      '--if-texture-selected',
    );
  }

  /** Show/hide a part by state; the display value itself lives in the stylesheet. */
  function setVisible(target: HTMLElement, visible: boolean): void {
    target.dataset.visible = visible ? 'true' : 'false';
  }

  function renderTabs(): void {
    const pageStart = tabPage * LAYOUT.tabs.perPage;
    for (const view of itemTabViews) {
      const slotIndex = view.index - pageStart;
      const visible = slotIndex >= 0 && slotIndex < LAYOUT.tabs.perPage;
      setVisible(view.button, visible);
      if (!visible) continue;
      const slot = itemTabSlot(slotIndex);
      // The authored position is a custom property, not an inline `left`; the tab
      // strip is paged, so x depends on the current tab page.
      view.button.style.setProperty('--if-x', `${slot.x}px`);
      view.button.style.setProperty('--if-y', `${slot.y}px`);
      const selected = viewMode === 'items' && model.tabIndex === view.index;
      view.button.setAttribute('aria-selected', selected ? 'true' : 'false');
      applyTabSprite(view.button, slot.row, slot.column);
    }
    for (const view of persistentViews) {
      const tab = view.persistent;
      if (!tab) continue;
      const slot = PERSISTENT_SLOTS[tab.kind];
      // Persistent buttons are created hidden like every tab; the layout pass
      // must show them unconditionally — they are not paged.
      setVisible(view.button, true);
      view.button.style.setProperty('--if-x', `${persistentTabX(slot.column)}px`);
      view.button.style.setProperty(
        '--if-y',
        `${slot.row === 'top' ? LAYOUT.tabs.top : LAYOUT.tabs.bottom}px`,
      );
      const selected = viewMode === tab.kind;
      view.button.setAttribute('aria-selected', selected ? 'true' : 'false');
      applyTabSprite(view.button, slot.row, slot.column);
    }
  }

  function renderTitle(component: TextComponent | undefined): void {
    titleEl.replaceChildren();
    titleEl.dataset.title = component ? plainTextOf(component, environment.locale) : '';
    if (!component) return;
    titleEl.append(
      textElement(component, {
        locale: environment.locale,
        shadow: false,
        document: environment.document,
      }),
    );
  }

  function renderPanel(): void {
    const showGrid = viewMode === 'items' || viewMode === 'search' || viewMode === 'admin';
    const showInventory = viewMode === 'inventory';
    const showSearch = viewMode === 'search';
    const panelSheet = showSearch ? 'tab_item_search' : showInventory ? 'tab_inventory' : 'tab_items';
    panel.dataset.background = panelSheet;
    // The sheet URL is dynamic (per tab); its crop (`--if-texture-size`) is static
    // CSS. `data-background` keeps the sheet name queryable for hosts/tests.
    setTexture(panel, `${PANEL_TEXTURE_BASE}/${panelSheet}`);

    let heading: TextComponent | undefined;
    if (viewMode === 'items') heading = model.tab?.title;
    else if (viewMode !== 'inventory') heading = persistentFor(viewMode)?.title;
    renderTitle(heading);

    searchField.setVisible(showSearch);
    // `display: contents` (stylesheet) keeps a layer from generating a hit-test
    // box over the panel; `data-visible` only records which layer is on.
    setVisible(gridLayer, showGrid);
    setVisible(mainLayer, showInventory);
    // The hotbar row is part of every creative panel sheet: its stylesheet rule is
    // `display: contents` unconditionally, so `renderPanel` never toggles it (the
    // `data-visible` marker is set once at creation).
    setVisible(destroyWidget.el, showInventory);
    // The unlock filter is hidden on the survival tab (it filters catalogue items,
    // not player slots) and moves beside the search field on the search tab, like
    // the original page's `.creative-only-toggle.search`.
    if (onlyToggleEl) {
      onlyToggleEl.dataset.visible = viewMode === 'inventory' ? 'false' : 'true';
      onlyToggleEl.dataset.mode = showSearch ? 'search' : 'normal';
    }
    if (!showSearch) searchInput.blur();
  }

  /**
   * All filtered items of the active catalogue view, or `null` for the non-grid
   * panels (survival inventory / saved hotbar).
   *
   * These are *all* matching items, not the model's current page: the grid windows
   * them by row so every row — including a short last one — is reachable.
   */
  function baseCatalogItems(): readonly ItemStack[] | null {
    switch (viewMode) {
      case 'items':
        return model.filteredItems;
      case 'search':
        return ensureSearchModel().filteredItems;
      case 'admin':
      // The reserved op catalogue paints here instead of an empty grid.
      return adminPool().map((item) =>
        typeof item === 'string'
          ? { id: item.includes(':') ? item : `minecraft:${item}`, count: 1 }
          : { ...item },
      );
      default:
        return null;
    }
  }

  /**
   * Recompute the catalogue window and paint the grid.
   *
   * The row arithmetic is the original page's:
   * `maxScrollRows = max(0, ceil(itemCount / columns) - visibleRows)`. The unlock
   * filter is applied before the arithmetic, so hiding items shrinks the
   * scrollable range instead of leaving blank rows.
   */
  function renderGrid(): void {
    const base = baseCatalogItems();
    const filtered =
      base !== null && gatedByUnlock && showOnlyUnlocked
        ? base.filter((stack) => canTake(stack))
        : base ?? [];
    catalogItems = filtered;
    computedMaxScrollRow = Math.max(
      0,
      Math.ceil(catalogItems.length / gridColumns) - gridRows,
    );
    scrollRowValue = Math.min(scrollRowValue, computedMaxScrollRow);
    paintGridWindow();
  }

  /** Paint the current `scrollRow` window into the picker widgets. */
  function paintGridWindow(): void {
    const start = scrollRowValue * gridColumns;
    windowStacks = catalogItems.slice(start, start + gridSlotCount);
    for (let index = 0; index < gridViews.length; index += 1) {
      paintPickerSlot(index, windowStacks[index] ?? null);
    }
  }

  /** Scroll to a row (clamped), repainting the grid and the thumb. */
  function setScrollRow(row: number): void {
    const next = clamp(Math.round(row), 0, computedMaxScrollRow);
    if (next === scrollRowValue) return;
    scrollRowValue = next;
    paintGridWindow();
    renderScroller();
  }

  /** Scroll by whole rows; public so hosts (and tests) can drive the grid. */
  function scrollByRows(rows: number): void {
    if (disposed || !Number.isFinite(rows)) return;
    // Refresh the window/catalogue before adding, so the clamp uses current data.
    renderGrid();
    setScrollRow(scrollRowValue + Math.trunc(rows));
    // `setScrollRow` skips the thumb when the row did not change, but the clamp in
    // `renderGrid` may still have moved it (data changed since the last paint).
    renderScroller();
  }

  /** Enable/disable the unlock filter; no-op when the preset is not unlockable. */
  function setShowOnlyUnlocked(on: boolean): void {
    if (disposed || !unlockable) return;
    const next = on === true;
    if (onlyCheckboxEl) onlyCheckboxEl.checked = next;
    if (next === showOnlyUnlocked) return;
    showOnlyUnlocked = next;
    // A different filter means a different row count; start at the top like the
    // original page's checkbox handler.
    scrollRowValue = 0;
    refresh();
  }

  /**
   * Paint one catalogue slot.
   *
   * Locked items are still drawn (with the dim overlay) unless the unlock filter
   * hides them; only the picker source filters their *clicks* out. The overlay is
   * presentation, so the stylesheet keys it on `[data-locked]` / `.is-locked` —
   * `refresh()` just repaints the state.
   */
  function paintPickerSlot(index: number, stack: ItemStack | null): void {
    const view = gridViews[index];
    if (!view) return;
    const widget = view.widget;
    const locked = stack !== null && !canTake(stack);
    widget.setItem(stack);
    widget.el.dataset.item = stack ? stack.id : '';
    widget.el.dataset.locked = locked ? 'true' : 'false';
    // Class + data attribute: the attribute is the queryable state (and what the
    // shipped rule keys on), the class is the documented static styling hook.
    widget.el.classList.toggle('is-locked', locked);
    widget.el.setAttribute('aria-label', stack ? itemLabel(stack) : 'empty slot');
  }

  function itemLabel(stack: ItemStack): string {
    if (environment.locale) return environment.locale.itemName(stack.id);
    return humanizePath(idPath(stack.id));
  }

  function paintBoundSlot(slotId: string, stack: ItemStack | null): void {
    const view = boundViews.get(slotId);
    if (!view) return;
    view.widget.setStack(stack);
    view.widget.el.dataset.item = stack ? stack.id : '';
  }

  function renderInventorySlots(): void {
    for (const slotId of boundViews.keys()) paintBoundSlot(slotId, inventory.get(slotId));
  }

  // Scrollbar: the 12×15 sprite keeps its box; only `--if-scroller-top` is
  // proportional to the *row* position (never to the thumb size).
  function renderScroller(): void {
    const hasCatalog = viewMode === 'items' || viewMode === 'search' || viewMode === 'admin';
    if (!hasCatalog) {
      setVisible(scrollerTrack, false);
      return;
    }
    setVisible(scrollerTrack, true);
    const enabled = computedMaxScrollRow > 0;
    const travel = Math.max(0, LAYOUT.scroller.trackHeight - LAYOUT.scroller.handleHeight);
    const ratio = enabled ? scrollRowValue / computedMaxScrollRow : 0;
    scrollerHandle.style.setProperty('--if-scroller-top', `${Math.round(travel * ratio)}px`);
    scrollerTrack.dataset.enabled = enabled ? 'true' : 'false';
  }

  function tabPageCount(): number {
    return Math.max(1, Math.ceil(itemTabViews.length / LAYOUT.tabs.perPage));
  }

  function renderPager(): void {
    const pages = tabPageCount();
    // A single page has nothing to page: hide the label and arrows entirely.
    pager.dataset.hidden = pages <= 1 ? 'true' : 'false';
    pageLabel.textContent = `${tabPage + 1} / ${pages}`;
    previousDisabled = tabPage <= 0;
    nextDisabled = tabPage >= tabPageCount() - 1;
    // `:disabled` in the stylesheet owns the dimmed colour, the default cursor and
    // the disabled sprite; the preset only sets the button state.
    previousButton.disabled = previousDisabled;
    nextButton.disabled = nextDisabled;
  }

  function refresh(): void {
    if (disposed) return;
    syncMenu();
    renderTabs();
    renderPanel();
    renderGrid();
    renderInventorySlots();
    renderScroller();
    renderPager();
  }

  // ------------------------------------------------------------- interaction
  /** Would a click take this item? Locked items are drawn but inert. */
  function canTake(stack: ItemStack): boolean {
    if (!gatedByUnlock) return true;
    return isUnlocked(stack.id);
  }

  /**
   * Move `sourceId`'s stack into `targetIds`, merging where the item matches.
   * Returns the number of items left behind (0 when the move completed).
   *
   * The preset does not install quick-move rules on the host's inventory: the
   * stack ids belong to the host, but the *policy* ("the survival tab moves
   * between the two rows, every other tab deletes") is the creative screen's, so
   * it stays here behind `Menu.setQuickMove`.
   */
  function moveInto(sourceId: string, targetIds: readonly string[]): number {
    let stack = inventory.get(sourceId);
    if (!stack) return 0;
    for (const targetId of targetIds) {
      if (targetId === sourceId) continue;
      const target = inventory.get(targetId);
      if (target && !sameItem(target, stack)) continue;
      const limit = inventory.getSlot(targetId)?.maxStack ?? inventory.limits.forStack(stack);
      const space = Math.max(0, limit - (target?.count ?? 0));
      if (space <= 0) continue;
      const moved = Math.min(space, stack.count);
      inventory.set(targetId, { ...stack, count: (target?.count ?? 0) + moved });
      stack = stack.count > moved ? { ...stack, count: stack.count - moved } : null;
      inventory.set(sourceId, stack);
      if (!stack) return 0;
    }
    return stack?.count ?? 0;
  }

  /**
   * Survival-inventory tab: the hotbar and main rows behave like a real player
   * inventory, so a quick-moved stack travels between them.
   */
  function survivalQuickMove(slotId: string): number {
    if (boundHotbarIds.includes(slotId)) return moveInto(slotId, boundMainIds);
    if (boundMainIds.includes(slotId)) return moveInto(slotId, boundHotbarIds);
    return 0;
  }

  /**
   * Every other tab is creative: the hotbar row is on screen but there is no
   * survival inventory behind it, so quick-moving out of it throws the stack away
   * (vanilla's "delete" behaviour for creative hotbar items).
   */
  function creativeQuickMove(slotId: string): number {
    if (!inventory.get(slotId)) return 0;
    inventory.set(slotId, null);
    return 0;
  }

  /**
   * Keep the menu's quick-move rule in step with the visible tab.
   *
   * This is the seam the new interaction layer provides: the menu owns the slots
   * for its whole life, while the host swaps the rule as the container changes —
   * exactly what vanilla does when the creative screen switches tabs.
   */
  function syncMenu(): void {
    const provider: QuickMoveProvider =
      viewMode === 'inventory' ? survivalQuickMove : creativeQuickMove;
    menu.setQuickMove(provider);
  }

  function changeTabPage(delta: number): void {
    const next = clamp(tabPage + delta, 0, tabPageCount() - 1);
    if (next === tabPage) return;
    tabPage = next;
    renderTabs();
    renderPager();
  }

  function selectItemTab(index: number): void {
    if (!model.tabs[index]) return;
    viewMode = 'items';
    searchInput.blur();
    const changed = model.setTab(index);
    if (changed) tabPage = Math.floor(model.tabIndex / LAYOUT.tabs.perPage);
    // A tab switch always starts the new catalogue at its first row.
    scrollRowValue = 0;
    // `setTab` emits for a real change; a no-op still needs the panel repaint
    // when the selection came from the search/inventory tab.
    if (!changed) refresh();
  }

  function selectPersistent(kind: CreativePersistentKind): void {
    if (!persistentFor(kind)) return;
    viewMode = kind;
    scrollRowValue = 0;
    if (kind === 'search') {
      const search = ensureSearchModel();
      // Tab switches reset the query and the row position in the original.
      search.setQuery('');
      search.setPage(0);
      searchInput.value = '';
      searchInput.focus();
    } else {
      searchInput.blur();
    }
    refresh();
  }

  // Page buttons page the TAB STRIP (the original's `updateTabLayout`); the
  // scrollbar and the wheel scroll the selected tab's items by rows.
  previousButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    changeTabPage(-1);
  });
  nextButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    changeTabPage(1);
  });
  // No pointerenter/pointerleave here: the hovered sprite variant and the hover
  // colour are `:hover` rules in the stylesheet.

  // Wheel over the panel scrolls the item grid one row per notch, as the original
  // page did (it never scrolls the tab strip).
  panel.addEventListener(
    'wheel',
    (event) => {
      const wheel = event as WheelEvent;
      const hasCatalog =
        viewMode === 'items' || viewMode === 'search' || viewMode === 'admin';
      if (!hasCatalog || computedMaxScrollRow <= 0) return;
      wheel.preventDefault();
      const delta = Math.sign(wheel.deltaY);
      if (delta === 0) return;
      setScrollRow(scrollRowValue + delta);
    },
    { passive: false },
  );

  // Draggable scrollbar: pointer capture on the track, click-to-jump, drag-to-scroll.
  let draggingScroller = false;

  function updateScrollerFromPointer(event: PointerEvent): void {
    if (computedMaxScrollRow <= 0) return;
    const rect = scrollerTrack.getBoundingClientRect();
    // The authored track is 112 px; map the measured box back to authored space
    // so dragging works at any GUI scale.
    const scaleY = rect.height > 0 ? rect.height / LAYOUT.scroller.trackHeight : 1;
    const localY = (event.clientY - rect.top) / scaleY;
    // The handle keeps its 15 px height, so the pointer's centre can only travel
    // across the 97 px of track the handle does not occupy.
    const travel = Math.max(1, LAYOUT.scroller.trackHeight - LAYOUT.scroller.handleHeight);
    const ratio = clamp((localY - LAYOUT.scroller.handleHeight / 2) / travel, 0, 1);
    setScrollRow(Math.round(ratio * computedMaxScrollRow));
  }

  function capturePointer(target: HTMLElement, pointerId: number): void {
    // The test DOM shim (and older browsers) may not implement pointer capture.
    if (typeof target.setPointerCapture !== 'function') return;
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // A pointer that already ended cannot be captured; dragging still works.
    }
  }

  function releasePointer(target: HTMLElement, pointerId: number): void {
    if (typeof target.releasePointerCapture !== 'function') return;
    try {
      target.releasePointerCapture(pointerId);
    } catch {
      // Ignore: the capture may already be gone.
    }
  }

  scrollerTrack.addEventListener('pointerdown', (event) => {
    const pointer = event as PointerEvent;
    if (computedMaxScrollRow <= 0) return;
    pointer.preventDefault();
    draggingScroller = true;
    capturePointer(scrollerTrack, pointer.pointerId);
    updateScrollerFromPointer(pointer);
  });
  scrollerTrack.addEventListener('pointermove', (event) => {
    if (!draggingScroller) return;
    updateScrollerFromPointer(event as PointerEvent);
  });
  scrollerTrack.addEventListener('pointerup', (event) => {
    draggingScroller = false;
    releasePointer(scrollerTrack, (event as PointerEvent).pointerId);
  });
  scrollerTrack.addEventListener('pointercancel', (event) => {
    draggingScroller = false;
    releasePointer(scrollerTrack, (event as PointerEvent).pointerId);
  });

  searchInput.addEventListener('input', () => {
    ensureSearchModel().setQuery(searchInput.value);
  });
  searchInput.addEventListener('keydown', (event: KeyboardEvent) => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key !== 'Escape') return;
    keyboard.preventDefault();
    searchInput.value = '';
    ensureSearchModel().setQuery('');
  });

  // Number keys copy the hovered picker item into that hotbar slot, which is the
  // vanilla way to stock a hotbar from the creative catalogue. The focusable root
  // also gives the keyboard somewhere to land after a slot click.
  el.tabIndex = -1;
  el.addEventListener('keydown', (event) => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key === 'Escape') {
      tooltips.hide();
      return;
    }
    if (!/^[1-9]$/.test(keyboard.key) || hoveredSlot === null) return;
    // The destroy slot exists only in the menu, not in the inventory; asking the
    // inventory to swap it would be an unknown-slot error.
    const kind = menu.slot(hoveredSlot)?.kind ?? 'slot';
    if (kind === 'destroy') return;
    keyboard.preventDefault();
    menu.swapWithHotbar(hoveredSlot, Number(keyboard.key) - 1);
    renderInventorySlots();
  });

  // Right-click must not open the browser menu over a creative slot.
  el.addEventListener('contextmenu', (event) => event.preventDefault());

  // ------------------------------------------------------------------ scale
  /**
   * Change the GUI scale.
   *
   * The stylesheet derives both the root's reserved size and the authored layer's
   * transform from `--if-scale`, so this is the *only* thing the preset writes:
   * no inline width/height/transform. A page can therefore pin a scale by setting
   * the same variable in CSS.
   */
  function applyScale(next: number): void {
    scale = next;
    el.style.setProperty('--if-scale', String(next));
    // The tooltip is a document-wide layer; matching the GUI scale keeps it the
    // same visual size as the slot it describes.
    tooltips.setScale(next);
  }

  applyScale(scale);

  // ---------------------------------------------------------------- lifecycle
  function setScale(next: number): void {
    if (disposed || !Number.isFinite(next) || next <= 0) return;
    applyScale(next);
  }

  function fitTo(container: HTMLElement, maxScale = 4): number {
    if (disposed) return scale;
    const rect = container.getBoundingClientRect();
    if (!rect.width) return scale;
    const byWidth = rect.width / LAYOUT.width;
    const byHeight = rect.height ? rect.height / LAYOUT.height : byWidth;
    const next = Math.max(0.5, Math.min(maxScale, byWidth, byHeight));
    applyScale(next);
    return next;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const subscription of subscriptions) subscription.dispose();
    subscriptions.length = 0;
    for (const registration of tooltipRegistrations) registration.dispose();
    tooltipRegistrations.length = 0;
    tooltips.hide();
    for (const icon of icons) icon.dispose();
    icons.length = 0;
    for (const view of slotViews) view.widget.dispose();
    slotViews.length = 0;
    menu.dispose();
    model.dispose();
    searchModel?.dispose();
    searchModel = null;
    // A host inventory belongs to the host; dispose only the one we created.
    if (ownsInventory) inventory.dispose();
    textureTokens.clear();
    textureUrls.clear();
    // The search field owns a document-level measure node; drop it with the preset.
    searchField.dispose();
    removeElement(el);
  }

  // Initial view: the first item tab, or a useful persistent tab when the host
  // supplied no catalogue at all.
  if (!model.tab) {
    const fallback =
      persistentTabs.find((tab) => tab.kind === 'search') ?? persistentTabs[0];
    viewMode = fallback ? fallback.kind : 'items';
  }

  refresh();

  // Getters (not copies) so the row state always reflects the live window; the
  // methods are the host-facing hooks for scroll restore and the unlock filter.
  return {
    el,
    model,
    menu,
    inventory,
    get scrollRow() {
      return scrollRowValue;
    },
    get maxScrollRow() {
      return computedMaxScrollRow;
    },
    get showOnlyUnlocked() {
      return showOnlyUnlocked;
    },
    scrollByRows,
    setShowOnlyUnlocked,
    setScale,
    fitTo,
    refresh,
    dispose,
  };
}
