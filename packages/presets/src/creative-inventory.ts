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
 * Unlike the original, the preset never touches the player's inventory, the held
 * item or a global `window` object: taking an item is reported to `onPick`, and
 * the catalogue is infinite (the model's item list is never consumed).
 */

import {
  DEFAULT_STACK_LIMIT,
  getDeclaredMaxStackSize,
  humanizePath,
  idPath,
  type ItemStack,
  type TextComponent,
} from '@itemframe/core';
import {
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
  /**
   * Ids of the persistent tabs to show. Defaults to every tab except `admin`,
   * which is the state the original reached in commit 79a6341.
   */
  readonly showPersistentTabs?: readonly string[];
  /**
   * Called when a catalogue slot or the destroy slot is used.
   * `'take'` is the infinite creative source (the model is never consumed);
   * `'destroy'` means "throw away whatever the host is holding".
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

/** What the grid currently pages through. */
interface GridState {
  readonly page: number;
  readonly maxPage: number;
  readonly pageSize: number;
  readonly itemCount: number;
  readonly items: readonly ItemStack[];
}

/** A rendered slot: the item box plus its hover and lock overlays. */
interface SlotView {
  readonly el: HTMLElement;
  readonly icon: IconHandle | null;
  readonly lock: HTMLElement;
  readonly hoverBack: HTMLElement;
  readonly hoverFront: HTMLElement;
  /** Stack currently shown in the slot; `null` for an empty slot. */
  item: ItemStack | null;
  /** Whether the slot belongs to the catalogue grid (clickable) or the player area. */
  readonly interactive: boolean;
}

/** A tab button plus the icon element inside it. */
interface TabButtonView {
  readonly button: HTMLButtonElement;
  readonly iconWrap: HTMLElement;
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
 *     if (action === 'take') give(stack!);
 *     else clearHeld();
 *   },
 * });
 * document.body.append(preset.el);
 * preset.fitTo(document.body);
 * ```
 */
export function createCreativeInventoryPreset(
  options: CreativeInventoryPresetOptions,
): CreativeInventoryPreset {
  const environment: UiEnvironment = options.environment ?? {};
  const itemTabs = options.tabs;
  const mode = options.mode ?? 'all';
  const isUnlocked = options.isUnlocked ?? (() => true);
  const createIcon: IconFactory = environment.createIcon ?? placeholderIcon;

  // ---------------------------------------------------------------- textures
  /** One resolve per texture id, shared by every element that uses it. */
  const textureUrls = new Map<string, Promise<string | null>>();
  /** Per-element token so a late promise cannot overwrite a newer texture. */
  const textureTokens = new Map<HTMLElement, number>();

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

  function setTexture(el: HTMLElement, id: string, target: 'backgroundImage' | 'borderImageSource'): void {
    const token = (textureTokens.get(el) ?? 0) + 1;
    textureTokens.set(el, token);
    void textureUrl(id).then((url) => {
      if (disposed || !url || textureTokens.get(el) !== token) return;
      if (target === 'backgroundImage') el.style.backgroundImage = `url("${url}")`;
      else el.style.borderImageSource = `url("${url}")`;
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
      searchModel.events.on('changed', () => {
        if (viewMode === 'search') refresh();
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
      }
      refresh();
    }),
  );

  // --------------------------------------------------------------------- DOM
  const el = h('div', {
    className: cls('creative-inventory'),
    attrs: { 'data-creative-inventory': '', role: 'dialog', 'aria-label': 'Creative inventory' },
    style: {
      position: 'relative',
      imageRendering: 'pixelated',
      userSelect: 'none',
      fontFamily: "'Minecraft', 'Unifont', monospace",
      lineHeight: '1',
      color: '#404040',
    },
  });
  /** Authored-size layer; the root box is `width/height × scale`. */
  const layer = h('div', {
    className: cls('creative-layer'),
    style: {
      position: 'absolute',
      left: '0',
      top: '0',
      width: `${LAYOUT.width}px`,
      height: `${LAYOUT.height}px`,
      transformOrigin: '0 0',
      transform: 'scale(1)',
      imageRendering: 'pixelated',
    },
  });
  el.append(layer);

  const shell = h('div', {
    className: cls('creative-shell'),
    style: {
      position: 'relative',
      width: `${LAYOUT.width}px`,
      height: `${LAYOUT.height}px`,
    },
  });
  layer.append(shell);

  // Pager: prev / "n / m" / next, above the stage (`.creative-pager`).
  const pager = h('div', {
    className: cls('creative-pager'),
    style: {
      position: 'absolute',
      left: '0',
      top: '0',
      width: `${LAYOUT.width}px`,
      height: `${LAYOUT.pager.height}px`,
    },
  });
  shell.append(pager);

  const pageLabel = h('div', {
    className: cls('creative-page-label'),
    dataset: { creativePageLabel: '' },
    style: {
      position: 'absolute',
      left: '0',
      right: '0',
      top: `${LAYOUT.pager.labelTop}px`,
      textAlign: 'center',
      color: '#ffffff',
      fontFamily: "'Minecraft', 'Unifont', monospace",
      fontSize: '9px',
      lineHeight: '12px',
      letterSpacing: '1px',
      textShadow: '1px 1px 0 #3f3f3f',
      pointerEvents: 'none',
    },
  });
  pageLabel.textContent = '1 / 1';

  function createPageButton(which: 'previous' | 'next'): HTMLButtonElement {
    const button = h('button', {
      className: cls(`creative-page-button-${which}`),
      attrs: {
        type: 'button',
        'data-creative-page': which,
        'aria-label': which === 'previous' ? FALLBACK_PREVIOUS_PAGE : FALLBACK_NEXT_PAGE,
      },
      style: {
        position: 'absolute',
        top: `${LAYOUT.pager.buttonTop}px`,
        width: `${LAYOUT.pager.buttonSize}px`,
        height: `${LAYOUT.pager.buttonSize}px`,
        boxSizing: 'border-box',
        padding: '0',
        border: '3px solid transparent',
        borderImageSlice: '3 fill',
        borderImageRepeat: 'stretch',
        borderImageWidth: '3',
        background: 'transparent',
        color: '#ffffff',
        fontFamily: "'Minecraft', 'Unifont', monospace",
        fontSize: '10px',
        lineHeight: '10px',
        textAlign: 'center',
        textShadow: '1px 1px 0 #3f3f3f',
        imageRendering: 'pixelated',
        cursor: 'pointer',
      },
    });
    button.textContent = which === 'previous' ? '<' : '>';
    if (which === 'previous') button.style.left = '0px';
    else button.style.right = '0px';
    return button;
  }

  const previousButton = createPageButton('previous');
  const nextButton = createPageButton('next');
  pager.append(previousButton, pageLabel, nextButton);

  // Stage: panel + tab buttons (`.creative-stage`).
  const stage = h('div', {
    className: cls('creative-stage'),
    style: {
      position: 'absolute',
      left: '0',
      top: `${LAYOUT.pager.height}px`,
      width: `${LAYOUT.stage.width}px`,
      height: `${LAYOUT.stage.height}px`,
    },
  });
  shell.append(stage);

  // Panel (`.creative-panel`) — the 256×256 sheet's top-left 195×136.
  const panel = h('div', {
    className: cls('creative-panel'),
    dataset: { creativePanel: '' },
    style: {
      position: 'absolute',
      left: `${LAYOUT.panel.x}px`,
      top: `${LAYOUT.panel.y}px`,
      width: `${LAYOUT.panel.width}px`,
      height: `${LAYOUT.panel.height}px`,
      backgroundRepeat: 'no-repeat',
      backgroundSize: `${LAYOUT.sheet.size}px ${LAYOUT.sheet.size}px`,
      imageRendering: 'pixelated',
      // Unselected tabs poke out from behind the panel; the selected one is above
      // it (`.creative-panel { z-index: 1 }`, `.creative-tab.selected { z-index: 3 }`).
      zIndex: '1',
    },
  });
  stage.append(panel);

  const titleEl = h('div', {
    className: cls('creative-title'),
    dataset: { creativeTitle: '' },
    style: {
      position: 'absolute',
      left: `${LAYOUT.title.x}px`,
      top: `${LAYOUT.title.y}px`,
      fontFamily: "'Minecraft', 'Unifont', monospace",
      fontSize: '8px',
      lineHeight: '8px',
      letterSpacing: '1px',
      color: '#404040',
      pointerEvents: 'none',
      zIndex: '2',
    },
  });

  const searchPlaceholder = environment.locale
    ? environment.locale.translate('itemframe.creative.search', undefined, { fallbackText: FALLBACK_SEARCH })
    : FALLBACK_SEARCH;

  // The original painted a mirrored copy of the text (the site font could not
  // display inside an `<input>`); a plain transparent-background input is enough
  // for a library, and keeps the same authored box.
  const searchInput = h('input', {
    className: cls('creative-search'),
    dataset: { creativeSearch: '' },
    attrs: {
      type: 'text',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: searchPlaceholder,
      'aria-label': searchPlaceholder,
    },
    style: {
      position: 'absolute',
      left: `${LAYOUT.search.x}px`,
      top: `${LAYOUT.search.y}px`,
      width: `${LAYOUT.search.width}px`,
      height: `${LAYOUT.search.height}px`,
      padding: '0',
      border: '0',
      outline: '0',
      background: 'transparent',
      color: '#ffffff',
      caretColor: '#ffffff',
      fontFamily: "'Minecraft', 'Unifont', monospace",
      fontSize: '8px',
      lineHeight: '9px',
      textShadow: '1px 1px 0 #3f3f3f',
      display: 'none',
      zIndex: '5',
    },
  });

  const gridLayer = h('div', {
    className: cls('creative-grid'),
    style: { position: 'absolute', inset: '0', pointerEvents: 'none', display: 'none', zIndex: '4' },
  });
  const mainLayer = h('div', {
    className: cls('creative-main'),
    style: { position: 'absolute', inset: '0', pointerEvents: 'none', display: 'none', zIndex: '4' },
  });
  const hotbarLayer = h('div', {
    className: cls('creative-hotbar'),
    style: { position: 'absolute', inset: '0', pointerEvents: 'none', display: 'block', zIndex: '4' },
  });

  // Scrollbar track at (175, 18), 112 tall; the handle is the only visible part
  // (the groove is painted into the panel sheet).
  const scrollerTrack = h('div', {
    className: cls('creative-scroll-track'),
    dataset: { creativeScrollTrack: '' },
    style: {
      position: 'absolute',
      left: `${LAYOUT.scroller.x}px`,
      top: `${LAYOUT.scroller.y}px`,
      width: `${LAYOUT.scroller.width}px`,
      height: `${LAYOUT.scroller.trackHeight}px`,
      zIndex: '6',
      cursor: 'pointer',
    },
  });
  const scrollerHandle = h('div', {
    className: cls('creative-scroller'),
    dataset: { creativeScroller: '' },
    style: {
      position: 'absolute',
      left: '0',
      top: '0',
      width: `${LAYOUT.scroller.width}px`,
      height: `${LAYOUT.scroller.handleHeight}px`,
      backgroundRepeat: 'no-repeat',
      backgroundSize: `${LAYOUT.scroller.width}px ${LAYOUT.scroller.handleHeight}px`,
      imageRendering: 'pixelated',
      pointerEvents: 'none',
    },
  });
  scrollerTrack.append(scrollerHandle);

  const destroyLabel = FALLBACK_DESTROY;
  const destroyButton = h('button', {
    className: cls('creative-destroy'),
    dataset: { creativeDestroy: '' },
    attrs: { type: 'button', 'aria-label': destroyLabel },
    style: {
      position: 'absolute',
      left: `${LAYOUT.destroy.x}px`,
      top: `${LAYOUT.destroy.y}px`,
      width: `${LAYOUT.destroy.width}px`,
      height: `${LAYOUT.destroy.height}px`,
      padding: '0',
      border: '0',
      background: 'transparent',
      cursor: 'pointer',
      display: 'none',
      zIndex: '6',
    },
  });

  panel.append(titleEl, searchInput, gridLayer, mainLayer, hotbarLayer, scrollerTrack, destroyButton);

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
  let previousHovered = false;
  let nextHovered = false;
  /** Rendered handle height, needed by the drag mapping. */
  let handleHeight: number = LAYOUT.scroller.handleHeight;

  const icons: IconHandle[] = [];
  const gridSlots: SlotView[] = [];

  // --------------------------------------------------------------- slot views
  function setHover(slot: SlotView, on: boolean): void {
    slot.hoverBack.style.display = on ? 'block' : 'none';
    slot.hoverFront.style.display = on ? 'block' : 'none';
  }

  function createSlotView(x: number, y: number, index: number, interactive: boolean): SlotView {
    const elSlot = h('div', {
      className: cls('creative-slot'),
      dataset: { slot: String(index) },
      style: {
        position: 'absolute',
        left: `${x}px`,
        top: `${y}px`,
        width: `${LAYOUT.slot.size}px`,
        height: `${LAYOUT.slot.size}px`,
      },
    });
    elSlot.style.backgroundImage = '';
    elSlot.style.backgroundRepeat = 'no-repeat';
    elSlot.style.backgroundSize = `${LAYOUT.slot.spriteSize}px ${LAYOUT.slot.spriteSize}px`;
    elSlot.style.backgroundPosition = `${LAYOUT.slot.spriteOffset}px ${LAYOUT.slot.spriteOffset}px`;
    setTexture(elSlot, `${SLOT_SPRITE_BASE}/slot`, 'backgroundImage');

    const hoverBack = h('div', {
      className: cls('creative-slot-highlight-back'),
      style: {
        position: 'absolute',
        left: `${LAYOUT.slot.highlightOffset}px`,
        top: `${LAYOUT.slot.highlightOffset}px`,
        width: `${LAYOUT.slot.highlightSize}px`,
        height: `${LAYOUT.slot.highlightSize}px`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: `${LAYOUT.slot.highlightSize}px ${LAYOUT.slot.highlightSize}px`,
        imageRendering: 'pixelated',
        pointerEvents: 'none',
        display: 'none',
        zIndex: '2',
      },
    });
    setTexture(hoverBack, `${SLOT_SPRITE_BASE}/slot_highlight_back`, 'backgroundImage');

    const iconWrap = h('div', {
      style: { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '3' },
    });
    let icon: IconHandle | null = null;
    if (interactive) {
      icon = createIcon(null, { size: LAYOUT.slot.size });
      icons.push(icon);
      iconWrap.append(icon.el);
    }

    const hoverFront = h('div', {
      className: cls('creative-slot-highlight-front'),
      style: {
        position: 'absolute',
        left: `${LAYOUT.slot.highlightOffset}px`,
        top: `${LAYOUT.slot.highlightOffset}px`,
        width: `${LAYOUT.slot.highlightSize}px`,
        height: `${LAYOUT.slot.highlightSize}px`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: `${LAYOUT.slot.highlightSize}px ${LAYOUT.slot.highlightSize}px`,
        imageRendering: 'pixelated',
        pointerEvents: 'none',
        display: 'none',
        zIndex: '4',
      },
    });
    setTexture(hoverFront, `${SLOT_SPRITE_BASE}/slot_highlight_front`, 'backgroundImage');

    const lock = h('div', {
      className: cls('creative-lock'),
      style: {
        position: 'absolute',
        inset: '0',
        background: 'rgba(0, 0, 0, 0.55)',
        pointerEvents: 'none',
        display: 'none',
        zIndex: '5',
      },
    });

    elSlot.append(hoverBack, iconWrap, hoverFront, lock);
    elSlot.addEventListener('pointerenter', () => setHover(slotView, true));
    elSlot.addEventListener('pointerleave', () => setHover(slotView, false));

    const slotView: SlotView = {
      el: elSlot,
      icon,
      lock,
      hoverBack,
      hoverFront,
      item: null,
      interactive,
    };
    if (interactive) elSlot.addEventListener('pointerdown', (event) => onGridSlotPointer(event as PointerEvent, slotView));
    return slotView;
  }

  /** Fill a grid slot (or clear it) and update its lock overlay. */
  function paintSlot(slot: SlotView, stack: ItemStack | null): void {
    slot.item = stack;
    const locked = stack !== null && !canTake(stack);
    slot.el.dataset.item = stack ? stack.id : '';
    slot.el.dataset.locked = locked ? 'true' : 'false';
    slot.el.classList.toggle(cls('creative-slot-locked'), locked);
    slot.lock.style.display = locked ? 'block' : 'none';
    slot.icon?.setStack(stack);
    slot.el.setAttribute(
      'aria-label',
      stack ? itemLabel(stack) : 'empty slot',
    );
  }

  function itemLabel(stack: ItemStack): string {
    if (environment.locale) return environment.locale.itemName(stack.id);
    return humanizePath(idPath(stack.id));
  }

  // --------------------------------------------------------------- the grid
  for (let row = 0; row < LAYOUT.grid.rows; row += 1) {
    for (let column = 0; column < LAYOUT.grid.columns; column += 1) {
      const index = row * LAYOUT.grid.columns + column;
      gridSlots.push(
        createSlotView(
          LAYOUT.grid.x + column * LAYOUT.grid.pitch,
          LAYOUT.grid.y + row * LAYOUT.grid.pitch,
          index,
          true,
        ),
      );
    }
  }
  for (let row = 0; row < LAYOUT.inventory.rows; row += 1) {
    for (let column = 0; column < LAYOUT.inventory.columns; column += 1) {
      const view = createSlotView(
        LAYOUT.inventory.x + column * LAYOUT.grid.pitch,
        LAYOUT.inventory.y + row * LAYOUT.grid.pitch,
        -1,
        false,
      );
      mainLayer.append(view.el);
    }
  }
  for (let column = 0; column < LAYOUT.hotbar.columns; column += 1) {
    const view = createSlotView(
      LAYOUT.hotbar.x + column * LAYOUT.grid.pitch,
      LAYOUT.hotbar.y,
      -1,
      false,
    );
    hotbarLayer.append(view.el);
  }
  for (const slot of gridSlots) gridLayer.append(slot.el);

  // -------------------------------------------------------------- tab buttons
  function createTabButton(
    label: TextComponent,
    dataset: Record<string, string>,
    iconStack: ItemStack | null,
  ): TabButtonView {
    const button = h('button', {
      className: cls('creative-tab'),
      dataset,
      attrs: { type: 'button', 'aria-label': plainTextOf(label, environment.locale) },
      style: {
        position: 'absolute',
        left: '0',
        top: '0',
        width: `${LAYOUT.tabs.width}px`,
        height: `${LAYOUT.tabs.height}px`,
        padding: '0',
        border: '0',
        backgroundColor: 'transparent',
        backgroundRepeat: 'no-repeat',
        backgroundSize: `${LAYOUT.tabs.width}px ${LAYOUT.tabs.height}px`,
        imageRendering: 'pixelated',
        cursor: 'pointer',
        display: 'none',
      },
    });
    const iconWrap = h('div', {
      style: {
        position: 'absolute',
        left: `${LAYOUT.tabs.iconLeft}px`,
        top: `${LAYOUT.tabs.iconTop}px`,
        width: `${LAYOUT.slot.size}px`,
        height: `${LAYOUT.slot.size}px`,
        pointerEvents: 'none',
      },
    });
    if (iconStack) {
      const icon = createIcon(iconStack, { size: LAYOUT.slot.size });
      icons.push(icon);
      iconWrap.append(icon.el);
    }
    button.append(iconWrap);
    stage.append(button);
    return { button, iconWrap, index: -1, persistent: undefined };
  }

  const itemTabViews: TabButtonView[] = itemTabs.map((tab, index) => {
    const view = createTabButton(
      tab.title,
      { tabKind: 'item', tabId: tab.id },
      model.iconFor(tab),
    );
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
    // Commit 79a6341: the admin tab exists but is not laid out.
    return tab.kind !== 'admin';
  });

  const persistentViews: TabButtonView[] = persistentTabs.map((tab) => {
    const view = createTabButton(
      tab.title,
      { tabKind: 'persistent', tabId: tab.id, persistentKind: tab.kind },
      tab.icon ?? null,
    );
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
  function applyTabSprite(button: HTMLElement, row: 'top' | 'bottom', column: number, selected: boolean): void {
    const index = clamp(column + 1, 1, LAYOUT.tabs.spriteColumns);
    button.dataset.spriteRow = row;
    button.dataset.spriteIndex = String(index);
    setTexture(
      button,
      `${CREATIVE_SPRITE_BASE}/tab_${row}_${selected ? 'selected' : 'unselected'}_${index}`,
      'backgroundImage',
    );
  }

  function renderTabs(): void {
    const pageStart = tabPage * LAYOUT.tabs.perPage;
    for (const view of itemTabViews) {
      const slotIndex = view.index - pageStart;
      const visible = slotIndex >= 0 && slotIndex < LAYOUT.tabs.perPage;
      view.button.style.display = visible ? 'block' : 'none';
      if (!visible) continue;
      const slot = itemTabSlot(slotIndex);
      view.button.style.left = `${slot.x}px`;
      view.button.style.top = `${slot.y}px`;
      view.iconWrap.style.top = `${slot.row === 'top' ? LAYOUT.tabs.iconTop : LAYOUT.tabs.iconBottomTop}px`;
      const selected = viewMode === 'items' && model.tabIndex === view.index;
      view.button.classList.toggle(cls('creative-tab-selected'), selected);
      view.button.setAttribute('aria-selected', selected ? 'true' : 'false');
      applyTabSprite(view.button, slot.row, slot.column, selected);
    }
    for (const view of persistentViews) {
      const tab = view.persistent;
      if (!tab) continue;
      const slot = PERSISTENT_SLOTS[tab.kind];
      view.button.style.left = `${persistentTabX(slot.column)}px`;
      view.button.style.top = `${slot.row === 'top' ? LAYOUT.tabs.top : LAYOUT.tabs.bottom}px`;
      view.iconWrap.style.top = `${slot.row === 'top' ? LAYOUT.tabs.iconTop : LAYOUT.tabs.iconBottomTop}px`;
      const selected = viewMode === tab.kind;
      view.button.classList.toggle(cls('creative-tab-selected'), selected);
      view.button.setAttribute('aria-selected', selected ? 'true' : 'false');
      applyTabSprite(view.button, slot.row, slot.column, selected);
    }
  }

  function setDisplay(target: HTMLElement, visible: boolean, base = 'block'): void {
    target.style.display = visible ? base : 'none';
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
    setTexture(panel, `${PANEL_TEXTURE_BASE}/${panelSheet}`, 'backgroundImage');

    let heading: TextComponent | undefined;
    if (viewMode === 'items') heading = model.tab?.title;
    else if (viewMode !== 'inventory') heading = persistentFor(viewMode)?.title;
    renderTitle(heading);

    setDisplay(searchInput, showSearch);
    setDisplay(gridLayer, showGrid);
    setDisplay(mainLayer, showInventory);
    // The hotbar row is part of every creative panel sheet, so it is always shown.
    setDisplay(hotbarLayer, true);
    setDisplay(destroyButton, showInventory);
    if (!showSearch) searchInput.blur();
  }

  function activeGridState(): GridState | null {
    switch (viewMode) {
      case 'items':
        return model;
      case 'search':
        return ensureSearchModel();
      case 'admin':
        return { page: 0, maxPage: 0, pageSize: model.pageSize, itemCount: 0, items: [] };
      default:
        return null;
    }
  }

  function renderGrid(): void {
    const stacks = activeGridState()?.items ?? [];
    for (let index = 0; index < gridSlots.length; index += 1) {
      paintSlot(gridSlots[index], stacks[index] ?? null);
    }
  }

  function currentHandleHeight(state: GridState): number {
    const { trackHeight, handleHeight: minHeight } = LAYOUT.scroller;
    if (state.maxPage <= 0) return minHeight;
    const proportional = Math.round((trackHeight * state.pageSize) / Math.max(1, state.itemCount));
    return clamp(proportional, minHeight, trackHeight);
  }

  function renderScroller(): void {
    const state = activeGridState();
    if (!state) {
      setDisplay(scrollerTrack, false);
      return;
    }
    setDisplay(scrollerTrack, true);
    const enabled = state.maxPage > 0;
    // The requirement is a proportional handle; the original pinned the 12×15
    // sprite and only moved it. Keep 15 px as the minimum so short catalogues stay
    // on model, and stretch the sprite when a page really is a large fraction of
    // the list (the alternative, a fixed 15 px handle, hides that ratio).
    handleHeight = currentHandleHeight(state);
    const ratio = enabled ? state.page / state.maxPage : 0;
    const top = Math.round((LAYOUT.scroller.trackHeight - handleHeight) * ratio);
    scrollerHandle.style.top = `${top}px`;
    scrollerHandle.style.height = `${handleHeight}px`;
    scrollerHandle.style.backgroundSize = `${LAYOUT.scroller.width}px ${handleHeight}px`;
    scrollerTrack.dataset.enabled = enabled ? 'true' : 'false';
    scrollerTrack.style.cursor = enabled ? 'pointer' : 'default';
    setTexture(
      scrollerHandle,
      `${CREATIVE_SPRITE_BASE}/${enabled ? 'scroller' : 'scroller_disabled'}`,
      'backgroundImage',
    );
  }

  function tabPageCount(): number {
    return Math.max(1, Math.ceil(itemTabViews.length / LAYOUT.tabs.perPage));
  }

  function applyPageButtonTexture(button: HTMLButtonElement, which: 'previous' | 'next'): void {
    const disabled = which === 'previous' ? previousDisabled : nextDisabled;
    const hovered = which === 'previous' ? previousHovered : nextHovered;
    const sprite = disabled ? 'button_disabled' : hovered ? 'button_highlighted' : 'button';
    setTexture(button, `${WIDGET_SPRITE_BASE}/${sprite}`, 'borderImageSource');
    button.style.color = disabled ? '#a0a0a0' : '#ffffff';
    button.style.cursor = disabled ? 'default' : 'pointer';
  }

  function renderPager(): void {
    pageLabel.textContent = `${tabPage + 1} / ${tabPageCount()}`;
    previousDisabled = tabPage <= 0;
    nextDisabled = tabPage >= tabPageCount() - 1;
    previousButton.disabled = previousDisabled;
    nextButton.disabled = nextDisabled;
    applyPageButtonTexture(previousButton, 'previous');
    applyPageButtonTexture(nextButton, 'next');
  }

  function refresh(): void {
    if (disposed) return;
    renderTabs();
    renderPanel();
    renderGrid();
    renderScroller();
    renderPager();
  }

  // ------------------------------------------------------------- interaction
  function canTake(stack: ItemStack): boolean {
    if (mode === 'all') return true;
    return isUnlocked(stack.id);
  }

  /** Full stack for a catalogue entry: declared maximum, else the vanilla 64. */
  function fullStackCount(stack: ItemStack): number {
    return getDeclaredMaxStackSize(stack) ?? DEFAULT_STACK_LIMIT;
  }

  /**
   * Click semantics (the original's creative-grid `onCreativeSlot`):
   * left takes the full stack, right takes a single unit, shift throws away.
   * The catalogue itself is never consumed.
   */
  function onGridSlotPointer(event: PointerEvent, slot: SlotView): void {
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    event.preventDefault();
    event.stopPropagation();
    const stack = slot.item;
    if (!stack) return;
    // Locked items are drawn (with the lock overlay) but not takeable.
    if (!canTake(stack)) return;
    if (event.shiftKey) {
      options.onPick?.(null, 'destroy');
      return;
    }
    const count = event.button === 2 ? 1 : fullStackCount(stack);
    options.onPick?.({ ...stack, count }, 'take');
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
    // `setTab` emits for a real change; a no-op still needs the panel repaint
    // when the selection came from the search/inventory tab.
    if (!changed) refresh();
  }

  function selectPersistent(kind: CreativePersistentKind): void {
    if (!persistentFor(kind)) return;
    viewMode = kind;
    if (kind === 'search') {
      const search = ensureSearchModel();
      // Tab switches reset the query and the item page in the original.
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
  // scrollbar and the wheel page the selected tab's items.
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
  previousButton.addEventListener('pointerenter', () => {
    previousHovered = true;
    applyPageButtonTexture(previousButton, 'previous');
  });
  previousButton.addEventListener('pointerleave', () => {
    previousHovered = false;
    applyPageButtonTexture(previousButton, 'previous');
  });
  nextButton.addEventListener('pointerenter', () => {
    nextHovered = true;
    applyPageButtonTexture(nextButton, 'next');
  });
  nextButton.addEventListener('pointerleave', () => {
    nextHovered = false;
    applyPageButtonTexture(nextButton, 'next');
  });

  // Wheel over the panel scrolls item pages, as the original did.
  panel.addEventListener(
    'wheel',
    (event) => {
      const wheel = event as WheelEvent;
      const state = activeGridState();
      if (!state || state.maxPage <= 0) return;
      wheel.preventDefault();
      const delta = Math.sign(wheel.deltaY);
      if (delta === 0) return;
      if (viewMode === 'search') ensureSearchModel().setPage(state.page + delta);
      else model.setPage(state.page + delta);
    },
    { passive: false },
  );

  // Draggable scrollbar: pointer capture on the track, click-to-jump, drag-to-page.
  let draggingScroller = false;

  function updateScrollerFromPointer(event: PointerEvent): void {
    const state = activeGridState();
    if (!state || state.maxPage <= 0) return;
    const rect = scrollerTrack.getBoundingClientRect();
    // The authored track is 112 px; map the measured box back to authored space
    // so dragging works at any GUI scale.
    const scaleY = rect.height > 0 ? rect.height / LAYOUT.scroller.trackHeight : 1;
    const localY = (event.clientY - rect.top) / scaleY;
    const height = currentHandleHeight(state);
    const maxOffset = Math.max(1, LAYOUT.scroller.trackHeight - height);
    const ratio = clamp((localY - height / 2) / maxOffset, 0, 1);
    const page = Math.round(ratio * state.maxPage);
    if (viewMode === 'search') ensureSearchModel().setPage(page);
    else model.setPage(page);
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
    const state = activeGridState();
    if (!state || state.maxPage <= 0) return;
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

  // Destroy slot: only the survival-inventory tab has one (`.creative-destroy`).
  destroyButton.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    options.onPick?.(null, 'destroy');
  });
  destroyButton.addEventListener('pointerenter', () => {
    destroyButton.style.background = 'rgba(255, 255, 255, 0.18)';
  });
  destroyButton.addEventListener('pointerleave', () => {
    destroyButton.style.background = 'transparent';
  });

  searchInput.addEventListener('input', () => {
    ensureSearchModel().setQuery(searchInput.value);
  });
  searchInput.addEventListener('keydown', (event) => {
    const keyboard = event as KeyboardEvent;
    if (keyboard.key !== 'Escape') return;
    keyboard.preventDefault();
    searchInput.value = '';
    ensureSearchModel().setQuery('');
  });

  // Right-click must not open the browser menu over a creative slot.
  el.addEventListener('contextmenu', (event) => event.preventDefault());

  // ------------------------------------------------------------------ scale
  function applyScale(next: number): void {
    scale = next;
    layer.style.transform = `scale(${next})`;
    el.style.width = `${LAYOUT.width * next}px`;
    el.style.height = `${LAYOUT.height * next}px`;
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
    for (const icon of icons) icon.dispose();
    icons.length = 0;
    model.dispose();
    searchModel?.dispose();
    searchModel = null;
    textureTokens.clear();
    textureUrls.clear();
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

  return { el, model, setScale, fitTo, refresh, dispose };
}
