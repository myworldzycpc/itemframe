/**
 * Creative-mode inventory model.
 *
 * The creative screen is a tab strip plus a 9×5 grid of paginated items and a
 * search field. All of that is state, not DOM: which tab is selected, which
 * page of it is visible, and what the current query filters out. Keeping the
 * model pure means the browser demo and the tests share the exact filtering and
 * paging rules.
 *
 * Search deliberately mirrors the vanilla creative search: a case-insensitive
 * substring match against both the item id and the localized name, with prefix
 * matches ordered first so typing `dia` puts `diamond` above lookalikes.
 * Filtering is stable, so the pack's authored order is preserved inside each
 * group.
 */

import {
  Emitter,
  idPath,
  humanizePath,
  normalizeStack,
  type ItemStack,
  type Locale,
  type TextComponent,
} from '@itemframe/core';

/** One item in a creative tab: an id or a full stack (components included). */
export type CreativeItem = string | ItemStack;

/** A creative tab. */
export interface CreativeTab {
  /** Stable id, e.g. `building_blocks` or `minecraft:building_blocks`. */
  readonly id: string;
  /** Label shown by `TabBar`; a translation component is recommended. */
  readonly title: TextComponent;
  /** Item shown in the tab button. Defaults to the first item of the tab. */
  readonly icon?: CreativeItem;
  /** Items in authored order; paging keeps this order. */
  readonly items: readonly CreativeItem[];
}

/** Options for {@link CreativeInventoryModel}. */
export interface CreativeInventoryOptions {
  /** Tabs in display order. An empty array is allowed and yields an empty model. */
  readonly tabs: readonly CreativeTab[];
  /** Locale used for the localized-name half of the search. */
  readonly locale?: Locale;
  /** Initial tab id or index. Defaults to the first tab. */
  readonly initialTab?: string | number;
}

/** Why the creative model changed. */
export type CreativeChangeReason = 'tab' | 'query' | 'page';

/** Event payload emitted after a successful change. */
export interface CreativeChangeEvent {
  readonly reason: CreativeChangeReason;
  readonly tabId: string;
  /** Zero-based page index. */
  readonly page: number;
  readonly query: string;
  /** Number of items in the current tab after filtering (not the page size). */
  readonly itemCount: number;
}

/** Event map of {@link CreativeInventoryModel}. */
export type CreativeEventMap = { changed: CreativeChangeEvent };

/** Vanilla creative grid width. */
export const CREATIVE_COLUMNS = 9;
/** Vanilla creative grid height. */
export const CREATIVE_ROWS = 5;
/** Items visible on one creative page. */
export const CREATIVE_PAGE_SIZE = CREATIVE_COLUMNS * CREATIVE_ROWS;

/** Resolve loose creative entries to stacks once, dropping invalid entries. */
function normalizeItems(items: readonly CreativeItem[]): ItemStack[] {
  const result: ItemStack[] = [];
  for (const item of items) {
    const stack = normalizeStack(item, { limit: 64 });
    if (!stack) continue;
    // A tab is a catalogue, not a real slot: always a single unit.
    result.push({ ...stack, count: 1 });
  }
  return result;
}

/**
 * The creative inventory as a paged, searchable model.
 *
 * ```ts
 * const model = new CreativeInventoryModel({ tabs, locale });
 * model.events.on('changed', () => render(model.items, model.maxPage));
 * model.setQuery('diamond');
 * ```
 */
export class CreativeInventoryModel {
  /** Typed change event source. */
  readonly events = new Emitter<CreativeEventMap>();
  /** Grid width, in slots. */
  readonly columns = CREATIVE_COLUMNS;
  /** Grid height, in slots. */
  readonly rows = CREATIVE_ROWS;
  /** Items per page. */
  readonly pageSize = CREATIVE_PAGE_SIZE;

  private readonly tabList: readonly CreativeTab[];
  private readonly stacksByTab: readonly ItemStack[][];
  private readonly locale: Locale | undefined;
  private currentTabIndex = 0;
  private searchQuery = '';
  private pageIndex = 0;
  /** Cached filter result, invalidated by `setTab` / `setQuery`. */
  private filteredCache: ItemStack[] | null = null;
  private disposed = false;

  constructor(options: CreativeInventoryOptions) {
    if (!options || !Array.isArray(options.tabs)) {
      throw new Error('CreativeInventoryModel requires a tabs array');
    }
    this.tabList = Object.freeze([...options.tabs]);
    this.stacksByTab = Object.freeze(this.tabList.map((tab) => normalizeItems(tab.items)));
    this.locale = options.locale;

    if (options.initialTab !== undefined) {
      const index = this.resolveTabIndex(options.initialTab);
      if (index >= 0) this.currentTabIndex = index;
    }
  }

  /** Tabs in display order. */
  get tabs(): readonly CreativeTab[] {
    return this.tabList;
  }

  /** Currently selected tab, or `undefined` when the model has no tabs. */
  get tab(): CreativeTab | undefined {
    return this.tabList[this.currentTabIndex];
  }

  /** Zero-based index of the current tab. */
  get tabIndex(): number {
    return this.currentTabIndex;
  }

  /** Current search query, trimmed. */
  get query(): string {
    return this.searchQuery;
  }

  /** Zero-based page index. */
  get page(): number {
    return this.pageIndex;
  }

  /** Highest valid page index; `0` for an empty result set. */
  get maxPage(): number {
    const count = this.filteredItems.length;
    return count === 0 ? 0 : Math.ceil(count / this.pageSize) - 1;
  }

  /** Total number of items in the current tab after filtering. */
  get itemCount(): number {
    return this.computeFiltered().length;
  }

  /** Every item of the current tab matching the query, in render order. */
  get filteredItems(): readonly ItemStack[] {
    return this.computeFiltered().map((stack) => ({ ...stack }));
  }

  /** The items visible on the current page (at most 45). */
  get items(): ItemStack[] {
    const filtered = this.computeFiltered();
    const start = this.pageIndex * this.pageSize;
    return filtered.slice(start, start + this.pageSize).map((stack) => ({ ...stack }));
  }

  /** The icon item for a tab: its `icon` when given, else its first item. */
  iconFor(tab: CreativeTab): ItemStack | null {
    const explicit = tab.icon ? normalizeStack(tab.icon) : null;
    if (explicit) return { ...explicit, count: 1 };
    const index = this.tabList.indexOf(tab);
    return index >= 0 ? (this.stacksByTab[index][0] ?? null) : null;
  }

  /** Select a tab by id or index. Returns `true` when the selection changed. */
  setTab(tab: string | number): boolean {
    this.assertActive();
    const index = this.resolveTabIndex(tab);
    if (index < 0 || index === this.currentTabIndex) return false;
    this.currentTabIndex = index;
    this.pageIndex = 0;
    this.filteredCache = null;
    this.emit('tab');
    return true;
  }

  /** Change the search query. Returns `true` when it changed. */
  setQuery(query: string): boolean {
    this.assertActive();
    const next = typeof query === 'string' ? query.trim() : '';
    if (next === this.searchQuery) return false;
    this.searchQuery = next;
    // A new query invalidates the old page count; starting at the first page is
    // what every search UX does and avoids landing on a now-empty page.
    this.pageIndex = 0;
    this.filteredCache = null;
    this.emit('query');
    return true;
  }

  /** Jump to a page; values are clamped into range. Returns `true` when it changed. */
  setPage(page: number): boolean {
    this.assertActive();
    const next = Number.isFinite(page) ? Math.max(0, Math.min(this.maxPage, Math.floor(page))) : 0;
    if (next === this.pageIndex) return false;
    this.pageIndex = next;
    this.emit('page');
    return true;
  }

  /** Advance one page. Returns `false` at the end. */
  nextPage(): boolean {
    return this.setPage(this.pageIndex + 1);
  }

  /** Go back one page. Returns `false` at the start. */
  previousPage(): boolean {
    return this.setPage(this.pageIndex - 1);
  }

  /** Clear query and page (keeps the current tab). */
  clearSearch(): boolean {
    return this.setQuery('');
  }

  /** Drop listeners; further changes throw. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.events.dispose();
  }

  // ------------------------------------------------------------------ internals

  /** Filter the current tab, caching until the tab or query changes. */
  private computeFiltered(): readonly ItemStack[] {
    if (this.filteredCache) return this.filteredCache;
    const stacks = this.stacksByTab[this.currentTabIndex] ?? [];
    const query = this.searchQuery.toLowerCase();
    if (query.length === 0) {
      this.filteredCache = stacks;
      return stacks;
    }

    const prefix: ItemStack[] = [];
    const substring: ItemStack[] = [];
    for (const stack of stacks) {
      const id = stack.id.toLowerCase();
      // The namespace is part of the id, but players type the path ("diamond"),
      // so prefix matching has to look at the path as well.
      const path = idPath(stack.id).toLowerCase();
      const name = this.displayName(stack).toLowerCase();
      if (path.startsWith(query) || name.startsWith(query) || id.startsWith(query)) {
        prefix.push(stack);
      } else if (id.includes(query) || name.includes(query)) {
        substring.push(stack);
      }
    }
    this.filteredCache = prefix.concat(substring);
    return this.filteredCache;
  }

  /** Localized name used by search; falls back to a humanized path. */
  private displayName(stack: ItemStack): string {
    if (this.locale) return this.locale.itemName(stack.id);
    return humanizePath(idPath(stack.id));
  }

  /** Resolve a tab reference to an index, or `-1`. Numeric ids select by index. */
  private resolveTabIndex(tab: string | number): number {
    if (typeof tab === 'number') {
      return Number.isFinite(tab) && tab >= 0 && tab < this.tabList.length ? Math.floor(tab) : -1;
    }
    const index = this.tabList.findIndex((candidate) => candidate.id === tab);
    return index;
  }

  private emit(reason: CreativeChangeReason): void {
    this.events.emit('changed', {
      reason,
      tabId: this.tab?.id ?? '',
      page: this.pageIndex,
      query: this.searchQuery,
      itemCount: this.computeFiltered().length,
    });
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('CreativeInventoryModel has been disposed');
  }
}
