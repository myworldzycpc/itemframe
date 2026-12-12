/**
 * Recipe book model.
 *
 * The vanilla recipe book is a filtered, paginated browser over the recipe
 * index plus a "place this recipe into the grid" action. This module owns the
 * first half as pure state and delegates the second half to
 * `@itemframe/recipes`' {@link placeRecipe}, which is the same primitive a mod
 * UI would use. Keeping the model DOM-free means the whole browser (categories,
 * search, paging, placement) is exercised in Node.
 *
 * Placement is deliberately best effort: the returned {@link PlaceResult}
 * reports exactly which items are missing instead of silently failing, because
 * "you need 3 more oak planks" is the useful UI outcome.
 */

import { Emitter, humanizePath, idPath, tryNormalizeId, type TextComponent } from '@itemframe/core';
import type { InventoryState, SlotId } from '@itemframe/inventory';
import { placeRecipe, type PlaceResult, type Recipe, type RecipeIndex, type TagMap } from '@itemframe/recipes';

/** One slot of the recipe book: a recipe, or a `group` of recipes that rotate. */
export interface RecipeCollection {
  /** Stable id: the group when the recipes share one, else the first recipe's id. */
  readonly id: string;
  /** Vanilla recipe `group`, or `null` for a single-recipe collection. */
  readonly group: string | null;
  readonly category: string;
  /** Every recipe in this slot, in index order. */
  readonly entries: readonly Recipe[];
}

/** One derived recipe-book category. */
export interface RecipeBookCategory {
  /** Category id: the recipe's `category`, else its `group`, else its station path. */
  readonly id: string;
  /** Display label; hosts can override it with their own translation. */
  readonly title: TextComponent;
  /** Number of recipes in this category within the current station scope. */
  readonly recipeCount: number;
}

/** Why the recipe book changed. */
export type RecipeBookChangeReason = 'station' | 'category' | 'query' | 'page' | 'select' | 'filter';

/** Payload of the `changed` event. */
export interface RecipeBookChangeEvent {
  readonly reason: RecipeBookChangeReason;
  readonly station: string | null;
  readonly category: string | null;
  /** Zero-based page index. */
  readonly page: number;
  readonly query: string;
  /** Number of recipes matching the current filters. */
  readonly recipeCount: number;
  /** Id of the selected recipe, if any. */
  readonly selectedId: string | null;
}

/** Event map of {@link RecipeBookModel}. */
export type RecipeBookEventMap = { changed: RecipeBookChangeEvent };

/** Options for {@link RecipeBookModel}. */
export interface RecipeBookOptions {
  /** Recipe data to browse. */
  readonly index: RecipeIndex;
  /** Only show recipes used at this station id (e.g. `minecraft:crafting_table`). */
  readonly station?: string;
  /** Visible grid width; defaults to 4 columns (vanilla recipe book). */
  readonly columns?: number;
  /** Visible grid height; defaults to 5 rows (vanilla recipe book). */
  readonly rows?: number;
  /** Initially selected category id. */
  readonly initialCategory?: string;
  /** Initial search query. */
  readonly initialQuery?: string;
  /**
   * Extra predicate applied **before** pagination.
   *
   * The other filters (station, category, query) are properties of the recipe;
   * "can the player actually craft this" is a property of the inventory, which
   * the model deliberately does not own. Without this hook a caller wanting a
   * craftable-only view has to filter the *page*, which leaves pages that happen
   * to contain nothing craftable looking empty.
   */
  readonly filter?: (recipe: Recipe) => boolean;
  /**
   * Rotation period for grouped recipes, in milliseconds.
   *
   * The vanilla book groups recipes that share a `group` (all boat woods, all wool
   * colours, …) into a single slot and rotates through them. Defaults to 1500 ms.
   */
  readonly cycleMs?: number;
  /** Clock used for the rotation; defaults to `Date.now`. Injectable for tests. */
  readonly now?: () => number;
}

/** Options for {@link RecipeBookModel.placeInto}. */
export interface PlaceIntoOptions {
  /**
   * Tag expansion used for tag ingredients. Defaults to the index's own tags,
   * which is what a pack-driven recipe book wants.
   */
  readonly tags?: TagMap;
  /** Per-item stack limit for placement; defaults to 64. */
  readonly stackLimit?: number | ((id: string) => number);
  /** Allow overwriting grid cells that hold a different item. Defaults to `false`. */
  readonly allowReplace?: boolean;
}

/** Grid dimensions inferred from a flat slot-id list. */
export interface RecipeBookGrid {
  readonly width: number;
  readonly height: number;
}

/** Derive the category id of a recipe: `category` → `group` → station path. */
export function categoryOfRecipe(recipe: Recipe): string {
  const category = recipe.category?.trim();
  if (category) return category;
  const group = recipe.group?.trim();
  if (group) return group;
  const stationPath = idPath(recipe.station);
  return stationPath || recipe.kind;
}

/** Text shown for a category: translate when a pack provides a key, humanize otherwise. */
export function categoryTitle(category: string): TextComponent {
  return {
    translate: `itemframe.category.${category}`,
    fallback: humanizePath(category),
  };
}

/**
 * Infer `{ width, height }` from a flat list of grid slot ids.
 *
 * Recipe grids are square in vanilla (2×2 player grid, 3×3 crafting table), so
 * a perfect square is the only shape worth supporting; anything else degrades
 * to a single row instead of guessing.
 */
export function inferRecipeGrid(slotCount: number): RecipeBookGrid {
  const count = Math.max(0, Math.floor(slotCount));
  const size = Math.floor(Math.sqrt(count));
  if (size >= 1 && size * size === count) return { width: size, height: size };
  return { width: Math.max(1, count), height: 1 };
}

/** Normalise and validate a station id, returning `null` for "all stations". */
function normalizeStation(station: string | null | undefined): string | null {
  if (station === null || station === undefined) return null;
  return tryNormalizeId(station) ?? station;
}

/**
 * Case-insensitive searchable text for one recipe.
 *
 * Only things a player can see in the book are included — the result item ids,
 * the recipe id and its group/category. Ingredient ids are deliberately *not*
 * searchable: matching "#minecraft:planks" would make every plank recipe appear
 * when the user typed "plank" into a search about results.
 */
function searchTextOf(recipe: Recipe): string {
  const parts = [recipe.id, recipe.group, recipe.category];
  for (const output of recipe.outputs) parts.push(output.id);
  if (recipe.byproducts) for (const output of recipe.byproducts) parts.push(output.id);
  return parts.filter((part): part is string => typeof part === 'string').join(' ').toLowerCase();
}

/**
 * A filtered, paginated view of a recipe index.
 *
 * ```ts
 * const book = new RecipeBookModel({ index, station: 'minecraft:crafting_table' });
 * book.select(recipe);
 * const result = book.placeInto(state, ['craft.0', ..., 'craft.8']);
 * if (!result.placed) showMissing(result.missing);
 * ```
 */
export class RecipeBookModel {
  /** Typed change event source. */
  readonly events = new Emitter<RecipeBookEventMap>();
  /** Visible grid width. */
  readonly columns: number;
  /** Visible grid height. */
  readonly rows: number;
  /** Recipes visible per page. */
  readonly pageSize: number;

  private readonly index: RecipeIndex;
  private stationFilter: string | null;
  private categoryFilter: string | null = null;
  private searchQuery = '';
  private pageIndex = 0;
  private selectedRecipe: Recipe | null = null;
  /** Flat recipe list after the station filter; independent of query/category. */
  private stationCache: readonly Recipe[] | null = null;
  /** Station-scoped categories cache. */
  private categoryCache: readonly RecipeBookCategory[] | null = null;
  /** Fully filtered list cache. */
  private filteredCache: readonly Recipe[] | null = null;
  /** Aggregated collections cache (one per group, in first-seen order). */
  private collectionCache: readonly RecipeCollection[] | null = null;
  private readonly cycleMs: number;
  private readonly clock: () => number;
  /** Caller-supplied predicate, applied before pagination. */
  private filterFn: ((recipe: Recipe) => boolean) | null = null;
  private disposed = false;

  constructor(options: RecipeBookOptions) {
    if (!options || !options.index || !Array.isArray(options.index.recipes)) {
      throw new Error('RecipeBookModel requires a recipe index');
    }
    this.index = options.index;
    this.columns = Math.max(1, Math.floor(options.columns ?? 4));
    this.rows = Math.max(1, Math.floor(options.rows ?? 5));
    this.pageSize = this.columns * this.rows;
    this.stationFilter = normalizeStation(options.station);
    this.filterFn = options.filter ?? null;
    this.cycleMs = Math.max(1, Math.floor(options.cycleMs ?? 1500));
    this.clock = options.now ?? (() => Date.now());
    if (options.initialQuery) this.searchQuery = options.initialQuery.trim();
    if (options.initialCategory) {
      // Validate against the station scope so a stale bookmark cannot leave the
      // book permanently empty with no visible reason.
      this.categoryFilter = this.categories.some((category) => category.id === options.initialCategory)
        ? options.initialCategory
        : null;
    }
  }

  /** Visible grid width and height, as one object. */
  get grid(): RecipeBookGrid {
    return { width: this.columns, height: this.rows };
  }

  /** All recipes in the current station scope, unfiltered. */
  get stationRecipes(): readonly Recipe[] {
    if (!this.stationCache) {
      this.stationCache =
        this.stationFilter === null
          ? this.index.recipes
          : this.index.recipes.filter((recipe) => recipe.station === this.stationFilter);
    }
    return this.stationCache;
  }

  /** Station filter, or `null` when browsing every station. */
  get station(): string | null {
    return this.stationFilter;
  }

  /** Selected category id, or `null` for "all categories". */
  get category(): string | null {
    return this.categoryFilter;
  }

  /** Current search query, trimmed. */
  get query(): string {
    return this.searchQuery;
  }

  /** Zero-based page index. */
  get page(): number {
    return this.pageIndex;
  }

  /** Highest valid page index; `0` for an empty list. */
  get maxPage(): number {
    const count = this.visibleCollections.length;
    return count === 0 ? 0 : Math.ceil(count / this.pageSize) - 1;
  }

  /** Categories derived from the station-scoped recipes. */
  get categories(): readonly RecipeBookCategory[] {
    if (this.categoryCache) return this.categoryCache;
    const counts = new Map<string, number>();
    for (const recipe of this.stationRecipes) {
      const id = categoryOfRecipe(recipe);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const categories: RecipeBookCategory[] = [...counts.keys()]
      .sort()
      .map((id) => ({ id, title: categoryTitle(id), recipeCount: counts.get(id) ?? 0 }));
    this.categoryCache = categories;
    return categories;
  }

  /** Recipes after station, category and query filters. */
  get recipes(): readonly Recipe[] {
    if (this.filteredCache) return this.filteredCache;
    const query = this.searchQuery.toLowerCase();
    this.filteredCache = this.stationRecipes.filter((recipe) => {
      if (this.filterFn !== null && !this.filterFn(recipe)) return false;
      if (this.categoryFilter !== null && categoryOfRecipe(recipe) !== this.categoryFilter) {
        return false;
      }
      if (query.length === 0) return true;
      return searchTextOf(recipe).includes(query);
    });
    return this.filteredCache;
  }

  /** Rotation index; advances with the clock so every slot rotates together. */
  get currentCycleIndex(): number {
    return Math.floor(this.clock() / this.cycleMs);
  }

  /**
   * One slot per recipe, or per `group`.
   *
   * Recipes sharing a non-empty `group` and a category collapse into one collection
   * (the legacy book's `buildCollections`), displayed in first-seen order. The
   * caller-supplied filter is applied *inside* a collection: the slot stays visible
   * while at least one entry passes, and the rotation only cycles through those.
   */
  get collections(): readonly RecipeCollection[] {
    if (this.collectionCache) return this.collectionCache;
    const collections: RecipeCollection[] = [];
    const byGroup = new Map<string, RecipeCollection>();
    for (const recipe of this.stationRecipes) {
      const category = categoryOfRecipe(recipe);
      if (this.categoryFilter !== null && category !== this.categoryFilter) continue;
      const group = recipe.group?.trim() ?? '';
      const key = group ? `${category}:group:${group}` : `recipe:${recipe.id}`;
      const existing = byGroup.get(key);
      if (existing) {
        (existing.entries as Recipe[]).push(recipe);
        continue;
      }
      const collection: RecipeCollection = {
        id: group || recipe.id,
        group: group || null,
        category,
        entries: [recipe],
      };
      byGroup.set(key, collection);
      collections.push(collection);
    }
    this.collectionCache = collections;
    return collections;
  }

  /** Collections matching the query and with at least one filter-passing entry. */
  get visibleCollections(): readonly RecipeCollection[] {
    const query = this.searchQuery.toLowerCase();
    const filter = this.filterFn;
    return this.collections.filter((collection) => {
      if (filter !== null && !collection.entries.some((recipe) => filter(recipe))) return false;
      if (query.length === 0) return true;
      return collection.entries.some((recipe) => searchTextOf(recipe).includes(query));
    });
  }

  /** Collections on the current page. */
  get pageCollections(): readonly RecipeCollection[] {
    const start = this.pageIndex * this.pageSize;
    return this.visibleCollections.slice(start, start + this.pageSize);
  }

  /**
   * The recipe a slot shows at the current rotation index.
   *
   * With a filter active only passing entries are cycled (falling back to the whole
   * collection when nothing passes, like the legacy `displayedEntries`).
   */
  displayedRecipe(collection: RecipeCollection): Recipe | null {
    const filter = this.filterFn;
    const passing =
      filter === null ? collection.entries : collection.entries.filter((recipe) => filter(recipe));
    const pool = passing.length > 0 ? passing : collection.entries;
    if (pool.length === 0) return null;
    return pool[this.currentCycleIndex % pool.length] ?? null;
  }

  /** Number of recipes matching the current filters. */
  get recipeCount(): number {
    return this.recipes.length;
  }

  /** Recipes on the current page (at most `columns × rows`). */
  get pageRecipes(): readonly Recipe[] {
    const start = this.pageIndex * this.pageSize;
    return this.recipes.slice(start, start + this.pageSize);
  }

  /** Currently selected recipe, or `null`. */
  get selected(): Recipe | null {
    return this.selectedRecipe;
  }

  /**
   * Replace the caller-supplied predicate.
   *
   * Clearing the cache and rewinding to page 0 matters: after a filter change the
   * old page index may point past the end of a now-shorter list, which would show
   * an empty page with no way back.
   */
  setFilter(filter: ((recipe: Recipe) => boolean) | null): boolean {
    this.assertActive();
    this.filterFn = filter;
    this.filteredCache = null;
    this.collectionCache = null;
    this.pageIndex = 0;
    this.emit('filter');
    return true;
  }

  /**
   * Re-run the filters without changing the page.
   *
   * Use this when the *inputs* to a caller-supplied {@link RecipeBookOptions.filter}
   * change — a craftable-only view goes stale as soon as the player picks
   * something up — while {@link setFilter} is for changing the predicate itself.
   * The page is clamped so a shorter list cannot leave the book on an empty page.
   */
  invalidateFilters(): void {
    this.assertActive();
    this.filteredCache = null;
    this.collectionCache = null;
    const maxPage = this.maxPage;
    if (this.pageIndex > maxPage) this.pageIndex = maxPage;
    this.emit('filter');
  }

  /** Show one station's recipes, or every station with `null`. */
  setStation(station: string | null): boolean {    this.assertActive();
    const next = normalizeStation(station);
    if (next === this.stationFilter) return false;
    this.stationFilter = next;
    this.stationCache = null;
    this.categoryCache = null;
    this.filteredCache = null;
    this.collectionCache = null;
    // Drop a category selection that no longer exists so the list cannot be
    // permanently empty for a reason the user cannot see.
    if (
      this.categoryFilter !== null &&
      !this.categories.some((category) => category.id === this.categoryFilter)
    ) {
      this.categoryFilter = null;
    }
    this.pageIndex = 0;
    this.emit('station');
    return true;
  }

  /** Filter by category id; `null` clears the filter. Returns `true` when it changed. */
  setCategory(category: string | null): boolean {
    this.assertActive();
    const next = category === null ? null : category;
    if (next !== null && !this.categories.some((entry) => entry.id === next)) return false;
    if (next === this.categoryFilter) return false;
    this.categoryFilter = next;
    this.filteredCache = null;
    this.collectionCache = null;
    this.pageIndex = 0;
    this.emit('category');
    return true;
  }

  /** Change the search query. Returns `true` when it changed. */
  setQuery(query: string): boolean {
    this.assertActive();
    const next = typeof query === 'string' ? query.trim() : '';
    if (next === this.searchQuery) return false;
    this.searchQuery = next;
    this.filteredCache = null;
    this.collectionCache = null;
    this.pageIndex = 0;
    this.emit('query');
    return true;
  }

  /** Jump to a page; values are clamped into range. */
  setPage(page: number): boolean {
    this.assertActive();
    const next = Number.isFinite(page) ? Math.max(0, Math.min(this.maxPage, Math.floor(page))) : 0;
    if (next === this.pageIndex) return false;
    this.pageIndex = next;
    this.emit('page');
    return true;
  }

  /** Advance one page; returns `false` at the end. */
  nextPage(): boolean {
    return this.setPage(this.pageIndex + 1);
  }

  /** Go back one page; returns `false` at the start. */
  previousPage(): boolean {
    return this.setPage(this.pageIndex - 1);
  }

  /** Select a recipe by object or id; `null` clears the selection. */
  select(recipe: Recipe | string | null): boolean {
    this.assertActive();
    const next =
      typeof recipe === 'string'
        ? (this.index.recipes.find((candidate) => candidate.id === recipe) ?? null)
        : recipe;
    if (next === this.selectedRecipe) return false;
    this.selectedRecipe = next;
    this.emit('select');
    return true;
  }

  /**
   * Place the selected recipe into a crafting grid backed by `inventory`.
   *
   * `gridSlots` is the flat row-major list of slot ids; its length decides the
   * grid shape (4 → 2×2, 9 → 3×3). Returns `null` when nothing is selected.
   *
   * Items are taken from the inventory's *storage* slots only — never from the
   * grid itself and never from a virtual output slot — so placement cannot
   * consume the very cells it is about to fill.
   */
  placeInto(
    inventory: InventoryState,
    gridSlots: readonly SlotId[],
    options: PlaceIntoOptions = {},
  ): PlaceResult | null {
    this.assertActive();
    const recipe = this.selectedRecipe;
    if (!recipe) return null;
    if (!Array.isArray(gridSlots) || gridSlots.length === 0) {
      throw new Error('RecipeBookModel.placeInto needs at least one grid slot id');
    }

    const grid = inferRecipeGrid(gridSlots.length);
    const gridSet = new Set(gridSlots);
    const isStorageSlot = (slotId: SlotId): boolean => {
      if (gridSet.has(slotId)) return false;
      const role = inventory.getSlot(slotId)?.role;
      return role !== 'result' && role !== 'output';
    };

    const countItem = (id: string): number => {
      let total = 0;
      for (const slotId of inventory.slotIds) {
        if (!isStorageSlot(slotId)) continue;
        const stack = inventory.get(slotId);
        if (stack?.id === id) total += stack.count;
      }
      return total;
    };

    const consume = (id: string, count: number): number => {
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
    };

    return placeRecipe({
      recipe,
      grid,
      tags: options.tags ?? this.index.tags,
      stackLimit: options.stackLimit,
      allowReplace: options.allowReplace ?? false,
      getStack: (x, y) => {
        const slotId = gridSlots[y * grid.width + x];
        if (!slotId) return null;
        const stack = inventory.get(slotId);
        return stack ? { id: stack.id, count: stack.count } : null;
      },
      setStack: (x, y, stack) => {
        const slotId = gridSlots[y * grid.width + x];
        if (!slotId) return;
        inventory.set(slotId, stack ? { id: stack.id, count: stack.count } : null);
      },
      countItem,
      consume,
    });
  }

  /** Drop listeners; further changes throw. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.events.dispose();
  }

  // ------------------------------------------------------------------ internals

  private emit(reason: RecipeBookChangeReason): void {
    this.events.emit('changed', {
      reason,
      station: this.stationFilter,
      category: this.categoryFilter,
      page: this.pageIndex,
      query: this.searchQuery,
      recipeCount: this.recipes.length,
      selectedId: this.selectedRecipe?.id ?? null,
    });
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('RecipeBookModel has been disposed');
  }
}
