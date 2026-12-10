/**
 * Fill a crafting grid with the inputs of one recipe.
 *
 * This is the "one-click fill" primitive behind a recipe book button. It is
 * deliberately callback based instead of owning a grid type: the caller decides
 * where stacks live (inventory model, DOM widgets, tests) and how items are
 * taken from storage.
 *
 * Two rules make the result useful to a UI:
 *
 * - existing stacks are reused before new cells are occupied (so filling a grid
 *   twice does not spread a stack over several slots);
 * - failures are reported as exact "you still need N × item" counts instead of a
 *   single boolean.
 */

import { DEFAULT_STACK_LIMIT, tryNormalizeId } from '@itemframe/core';

import { ingredientMatches } from './match.ts';
import type { Ingredient, Recipe, TagMap } from './types.ts';

/** One stack as read from / written to the grid. */
export interface GridStack {
  readonly id: string;
  readonly count: number;
}

/** Read the stack currently occupying a grid cell. */
export type GetGridStack = (x: number, y: number) => GridStack | null;
/** Write (or clear, with `null`) the stack of a grid cell. */
export type SetGridStack = (x: number, y: number, stack: GridStack | null) => void;
/** How many of an item the host currently has available. */
export type CountItem = (id: string) => number;
/**
 * Take up to `count` items from storage and return how many were actually
 * taken. Hosts that cannot fail may omit it (all requested items are assumed
 * available).
 */
export type ConsumeItem = (id: string, count: number) => number;

/** Grid dimensions; the actual slots are accessed through `getStack`. */
export interface PlaceGrid {
  readonly width: number;
  readonly height: number;
}

/** Options shared by {@link placeRecipe} and {@link canPlaceRecipe}. */
export interface PlaceRecipeOptions {
  readonly recipe: Recipe;
  readonly grid: PlaceGrid;
  readonly getStack: GetGridStack;
  readonly setStack: SetGridStack;
  /** Expanded tags used to resolve `#tag` ingredients to concrete items. */
  readonly tags?: TagMap;
  /** Per-item stack limit; defaults to `64`. */
  readonly stackLimit?: number | ((id: string) => number);
  /** Availability hint used to pick between tag/multi-option ingredients. */
  readonly countItem?: CountItem;
  /** Storage hook; defaults to "all requested items are available". */
  readonly consume?: ConsumeItem;
  /** Try the mirrored shaped layout when the normal one does not fit. */
  readonly allowMirror?: boolean;
  /** Overwrite cells holding an incompatible item instead of failing placement. */
  readonly allowReplace?: boolean;
}

/** One unresolved ingredient amount, ready for "you need N more X" messages. */
export interface PlaceMissing {
  readonly option: string;
  readonly count: number;
}

/** Result of {@link placeRecipe}. */
export interface PlaceResult {
  /** True when every required item could be placed. */
  readonly placed: boolean;
  /** Amounts that could not be placed, sorted by option id. */
  readonly missing: readonly PlaceMissing[];
  /** True when the mirrored shaped layout was used. */
  readonly mirrored: boolean;
  /** Units actually written into the grid. */
  readonly placedItems: number;
}

/** Options of {@link canPlaceRecipe}: everything except the storage hook. */
export type CanPlaceRecipeOptions = Omit<PlaceRecipeOptions, 'consume'>;

/** Options of {@link maxCrafts}. */
export interface MaxCraftsOptions {
  readonly recipe: Recipe;
  readonly grid: PlaceGrid;
  readonly countItem: CountItem;
  /** Per-item stack limit; defaults to `64`. */
  readonly stackLimit?: number | ((id: string) => number);
  /** Expanded tags; without them tag ingredients count as unavailable. */
  readonly tags?: TagMap;
}

/**
 * Place a recipe into the grid, consuming items through `consume`.
 *
 * Placement is best effort: whatever is available is placed, and the returned
 * `missing` lists the rest. The grid is only written for cells that actually
 * receive items, so a failed placement leaves unrelated cells untouched.
 */
export function placeRecipe(options: PlaceRecipeOptions): PlaceResult {
  const analysis = analyzePlacement(options);
  return commitPlacement(options, analysis);
}

/**
 * Check whether a recipe could be placed without consuming anything.
 *
 * Uses `countItem` for availability; when it is omitted every item is assumed
 * available, so the check only validates layout and tags.
 */
export function canPlaceRecipe(options: CanPlaceRecipeOptions): boolean {
  const analysis = analyzePlacement({ ...options, consume: undefined });
  if (sumMissing(analysis.unresolved) > 0) return false;
  for (const [item, want] of aggregateWants(analysis.additions)) {
    const available = options.countItem?.(item) ?? Number.POSITIVE_INFINITY;
    if (available < want) return false;
  }
  return true;
}

/**
 * Upper bound on how many times the recipe can be crafted with the given items.
 *
 * The bound is intentionally per-ingredient and ignores items shared by several
 * ingredients of the same recipe (e.g. two "any plank" slots): it is a display
 * helper, not a substitution for the planner. Returns `Infinity` when the recipe
 * consumes nothing.
 */
export function maxCrafts(options: MaxCraftsOptions): number {
  const { recipe, grid, countItem } = options;
  if (recipe.kind !== 'shaped' && recipe.kind !== 'shapeless') return 0;
  if (recipe.ingredients.length === 0) return Number.POSITIVE_INFINITY;

  const limit = (id: string): number => resolveStackLimit(options.stackLimit, id);
  const availableFor = (ingredient: Ingredient): number => {
    const seen = new Set<string>();
    let total = 0;
    for (const option of ingredient.options) {
      if (option.startsWith('#')) {
        for (const member of expansionOf(option, options.tags)) {
          if (seen.has(member)) continue;
          seen.add(member);
          total += Math.max(0, countItem(member));
        }
      } else {
        const id = tryNormalizeId(option) ?? option;
        if (seen.has(id)) continue;
        seen.add(id);
        total += Math.max(0, countItem(id));
      }
    }
    return total;
  };

  // Group identical requirements (same options + count) so shaped layouts with
  // repeated symbols count once per craft.
  const requirements = new Map<string, { ingredient: Ingredient; perCraft: number }>();
  const addRequirement = (ingredient: Ingredient, amount: number): void => {
    const key = `${ingredient.options.join('|')}#${ingredient.count}`;
    const existing = requirements.get(key);
    if (existing) existing.perCraft += amount;
    else requirements.set(key, { ingredient, perCraft: amount });
  };

  let stacksPerCraft = 0;
  if (recipe.kind === 'shaped') {
    const cells = shapedCells(recipe);
    if (cells.length === 0) return 0;
    const bounds = boundsOf(cells);
    if (bounds.width > grid.width || bounds.height > grid.height) return 0;
    for (const cell of cells) addRequirement(cell.ingredient, Math.max(1, Math.floor(cell.ingredient.count)));
    // A shaped cell can hold at most one stack, and the layout already fits.
    stacksPerCraft = cells.length;
  } else {
    for (const ingredient of recipe.ingredients) {
      const amount = Math.max(1, Math.floor(ingredient.count));
      addRequirement(ingredient, amount);
      const candidates = expansionOfIngredient(ingredient, options.tags);
      const itemLimit = candidates.length > 0 ? limit(candidates[0]) : limit('');
      stacksPerCraft += Math.ceil(amount / itemLimit);
    }
  }
  if (stacksPerCraft > grid.width * grid.height) return 0;

  let crafts = Number.POSITIVE_INFINITY;
  for (const { ingredient, perCraft } of requirements.values()) {
    if (perCraft <= 0) continue;
    const available = availableFor(ingredient);
    crafts = Math.min(crafts, Math.floor(available / perCraft));
  }
  return crafts === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : Math.max(0, crafts);
}

// ---------------------------------------------------------------------------
// planning (pure: only reads the grid through getStack)
// ---------------------------------------------------------------------------

interface Addition {
  /** Cell index (`y * width + x`). */
  readonly index: number;
  readonly item: string;
  readonly count: number;
  /** When true the cell held an incompatible stack that is being replaced. */
  readonly replace: boolean;
}

interface Analysis {
  readonly original: readonly (GridStack | null)[];
  readonly additions: readonly Addition[];
  /** Ingredient failures that could not be resolved to a concrete item. */
  readonly unresolved: ReadonlyMap<string, number>;
  readonly mirrored: boolean;
}

function analyzePlacement(options: PlaceRecipeOptions): Analysis {
  const width = Math.max(0, Math.floor(options.grid.width));
  const height = Math.max(0, Math.floor(options.grid.height));
  const original: (GridStack | null)[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const stack = options.getStack(x, y);
      original.push(stack ? { id: stack.id, count: Math.max(0, Math.floor(stack.count)) } : null);
    }
  }
  if (width === 0 || height === 0) {
    return { original, additions: [], unresolved: allIngredientsUnresolved(options.recipe), mirrored: false };
  }

  if (options.recipe.kind === 'shaped') {
    return analyzeShaped(options, width, height, original);
  }
  if (options.recipe.kind === 'shapeless') {
    return analyzeShapeless(options, width, height, original);
  }
  return {
    original,
    additions: [],
    unresolved: allIngredientsUnresolved(options.recipe),
    mirrored: false,
  };
}

interface ShapedCell {
  readonly x: number;
  readonly y: number;
  readonly ingredient: Ingredient;
}

function analyzeShaped(
  options: PlaceRecipeOptions,
  width: number,
  height: number,
  original: (GridStack | null)[],
): Analysis {
  const layout = options.recipe.layout;
  const key = options.recipe.key;
  if (!layout || !key) {
    return { original, additions: [], unresolved: allIngredientsUnresolved(options.recipe), mirrored: false };
  }
  const allowMirror = options.allowMirror ?? options.recipe.mirrorable !== false;

  const orientations: { cells: ShapedCell[]; mirrored: boolean }[] = [
    { cells: layoutCells(layout, key, false), mirrored: false },
  ];
  if (allowMirror) orientations.push({ cells: layoutCells(layout, key, true), mirrored: true });

  for (const orientation of orientations) {
    if (orientation.cells.length === 0) continue;
    const placement = placeShapedOrientation(orientation.cells, width, height, original, options);
    if (placement) return { original, ...placement, mirrored: orientation.mirrored };
  }
  // Layout fits nowhere: report the unresolved ingredients so the UI can say why.
  return { original, additions: [], unresolved: allIngredientsUnresolved(options.recipe), mirrored: false };
}

function placeShapedOrientation(
  cells: readonly ShapedCell[],
  width: number,
  height: number,
  original: readonly (GridStack | null)[],
  options: PlaceRecipeOptions,
): { additions: Addition[]; unresolved: Map<string, number> } | null {
  const bounds = boundsOf(cells);
  if (bounds.width > width || bounds.height > height) return null;

  let best: { offsetX: number; offsetY: number; reuse: number } | null = null;
  for (let offsetY = 0; offsetY + bounds.height <= height; offsetY += 1) {
    for (let offsetX = 0; offsetX + bounds.width <= width; offsetX += 1) {
      let valid = true;
      let reuse = 0;
      for (const cell of cells) {
        const index = (offsetY + cell.y) * width + offsetX + cell.x;
        const stack = original[index];
        if (!stack) continue;
        if (ingredientMatches(cell.ingredient, stack.id, options.tags)) {
          reuse += Math.min(stack.count, Math.max(1, cell.ingredient.count));
        } else if (!options.allowReplace) {
          valid = false;
          break;
        }
      }
      if (!valid) continue;
      if (!best || reuse > best.reuse) best = { offsetX, offsetY, reuse };
    }
  }
  if (!best) return null;

  const additions: Addition[] = [];
  const unresolved = new Map<string, number>();
  for (const cell of cells) {
    const index = (best.offsetY + cell.y) * width + best.offsetX + cell.x;
    const existing = original[index];
    const required = Math.max(1, Math.floor(cell.ingredient.count));
    const item = existing && ingredientMatches(cell.ingredient, existing.id, options.tags)
      ? existing.id
      : resolveItem(cell.ingredient, options, existing);
    if (!item) {
      addCount(unresolved, describeIngredient(cell.ingredient), required);
      continue;
    }
    const limit = resolveStackLimit(options.stackLimit, item);
    const hasCompatible = existing !== null && ingredientMatches(cell.ingredient, existing.id, options.tags);
    const already = hasCompatible ? Math.min(existing.count, required) : 0;
    const replaces = existing !== null && !hasCompatible;
    const room = Math.max(0, limit - already);
    const add = Math.min(room, required - already);
    if (add > 0) additions.push({ index, item, count: add, replace: replaces });
    const stillMissing = required - already - add;
    if (stillMissing > 0) addCount(unresolved, item, stillMissing);
  }
  return { additions, unresolved };
}

function analyzeShapeless(
  options: PlaceRecipeOptions,
  width: number,
  height: number,
  original: (GridStack | null)[],
): Analysis {
  /** Mutable copy of the grid used to simulate the placement. */
  interface MutableStack {
    id: string;
    count: number;
  }
  const working: (MutableStack | null)[] = original.map((stack) => (stack ? { ...stack } : null));
  // How many units of already-present items have not been credited to an
  // ingredient yet. A cell may satisfy several ingredients when it holds a stack.
  const credited = original.map((stack) => (stack ? stack.count : 0));
  const additions: Addition[] = [];
  const unresolved = new Map<string, number>();

  for (const ingredient of options.recipe.ingredients) {
    let need = Math.max(1, Math.floor(ingredient.count));
    // 1. Count existing units that already match this ingredient.
    for (let index = 0; index < original.length && need > 0; index += 1) {
      const stack = original[index];
      if (!stack || credited[index] <= 0) continue;
      if (!ingredientMatches(ingredient, stack.id, options.tags)) continue;
      const take = Math.min(credited[index], need);
      credited[index] -= take;
      need -= take;
    }
    if (need <= 0) continue;

    const item = chooseShapelessItem(ingredient, working, options);
    if (!item) {
      addCount(unresolved, describeIngredient(ingredient), need);
      continue;
    }
    const limit = resolveStackLimit(options.stackLimit, item);
    // 2. Top up matching stacks before using empty cells.
    for (let index = 0; index < working.length && need > 0; index += 1) {
      const stack = working[index];
      if (!stack || stack.id !== item) continue;
      const room = limit - stack.count;
      if (room <= 0) continue;
      const add = Math.min(room, need);
      stack.count += add;
      need -= add;
      additions.push({ index, item, count: add, replace: false });
    }
    // 3. Open new stacks in empty cells.
    for (let index = 0; index < working.length && need > 0; index += 1) {
      if (working[index] !== null) continue;
      const add = Math.min(limit, need);
      if (add <= 0) break;
      working[index] = { id: item, count: add };
      need -= add;
      additions.push({ index, item, count: add, replace: false });
    }
    if (need > 0) addCount(unresolved, item, need);
  }
  return { original, additions, unresolved, mirrored: false };
}

// ---------------------------------------------------------------------------
// commit
// ---------------------------------------------------------------------------

function commitPlacement(options: PlaceRecipeOptions, analysis: Analysis): PlaceResult {
  const wants = aggregateWants(analysis.additions);
  const available = new Map<string, number>();
  for (const item of [...wants.keys()].sort()) {
    const want = wants.get(item) ?? 0;
    const got = options.consume ? options.consume(item, want) : want;
    available.set(item, Math.max(0, Math.min(want, Math.floor(Number.isFinite(got) ? got : want))));
  }

  const missing = new Map<string, number>(analysis.unresolved);
  const finals = new Map<number, { item: string; count: number }>();
  let placedItems = 0;
  for (const addition of analysis.additions) {
    const left = available.get(addition.item) ?? 0;
    const take = Math.min(left, addition.count);
    available.set(addition.item, left - take);
    if (take < addition.count) addCount(missing, addition.item, addition.count - take);
    if (take <= 0) continue;
    const existing = finals.get(addition.index);
    const baseCount = existing
      ? existing.count
      : addition.replace
        ? 0
        : (analysis.original[addition.index]?.count ?? 0);
    finals.set(addition.index, { item: addition.item, count: baseCount + take });
    placedItems += take;
  }

  const width = Math.max(0, Math.floor(options.grid.width));
  for (const [index, stack] of finals) {
    const x = index % width;
    const y = Math.floor(index / width);
    options.setStack(x, y, { id: stack.item, count: stack.count });
  }

  const missingList = [...missing]
    .filter(([, count]) => count > 0)
    .map(([option, count]) => ({ option, count }))
    .sort((a, b) => (a.option < b.option ? -1 : a.option > b.option ? 1 : 0));
  return { placed: missingList.length === 0, missing: missingList, mirrored: analysis.mirrored, placedItems };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function layoutCells(
  layout: readonly (readonly (string | null)[])[],
  key: Readonly<Record<string, Ingredient>>,
  mirrored: boolean,
): ShapedCell[] {
  const cells: ShapedCell[] = [];
  for (let y = 0; y < layout.length; y += 1) {
    const row = layout[y];
    for (let x = 0; x < row.length; x += 1) {
      const symbol = row[mirrored ? row.length - 1 - x : x];
      if (symbol === null) continue;
      const ingredient = key[symbol];
      if (!ingredient) continue;
      cells.push({ x, y, ingredient });
    }
  }
  return cells;
}

/** Normalised shaped layout cells (cropped coordinates), used by maxCrafts. */
function shapedCells(recipe: Recipe): ShapedCell[] {
  if (!recipe.layout || !recipe.key) return [];
  return layoutCells(recipe.layout, recipe.key, false);
}

function boundsOf(cells: readonly ShapedCell[]): { width: number; height: number } {
  let maxX = -1;
  let maxY = -1;
  for (const cell of cells) {
    if (cell.x > maxX) maxX = cell.x;
    if (cell.y > maxY) maxY = cell.y;
  }
  return { width: maxX + 1, height: maxY + 1 };
}

function resolveItem(
  ingredient: Ingredient,
  options: PlaceRecipeOptions,
  existing: GridStack | null,
): string | null {
  const candidates = expansionOfIngredient(ingredient, options.tags);
  if (candidates.length === 0) return null;
  if (existing && candidates.includes(existing.id)) return existing.id;
  if (!options.countItem) return candidates[0];
  let best = candidates[0];
  let bestCount = -1;
  for (const candidate of candidates) {
    const count = options.countItem(candidate);
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function chooseShapelessItem(
  ingredient: Ingredient,
  working: readonly (GridStack | null)[],
  options: PlaceRecipeOptions,
): string | null {
  const candidates = expansionOfIngredient(ingredient, options.tags);
  if (candidates.length === 0) return null;
  // Prefer an item that already occupies a cell: that stack can be topped up.
  const present = new Map<string, number>();
  for (const stack of working) {
    if (!stack) continue;
    if (!ingredientMatches(ingredient, stack.id, options.tags)) continue;
    present.set(stack.id, (present.get(stack.id) ?? 0) + stack.count);
  }
  let best = candidates[0];
  let bestScore = -1;
  for (const candidate of candidates) {
    const score = (present.get(candidate) ?? 0) * 1_000_000 + (options.countItem?.(candidate) ?? 0);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

function expansionOf(option: string, tags: TagMap | undefined): readonly string[] {
  if (!option.startsWith('#')) {
    const id = tryNormalizeId(option) ?? option;
    return [id];
  }
  if (!tags) return [];
  return tags.get(option.slice(1)) ?? tags.get(option) ?? [];
}

function expansionOfIngredient(ingredient: Ingredient, tags: TagMap | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const option of ingredient.options) {
    for (const item of expansionOf(option, tags)) {
      if (seen.has(item)) continue;
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

function allIngredientsUnresolved(recipe: Recipe): Map<string, number> {
  const unresolved = new Map<string, number>();
  for (const ingredient of recipe.ingredients) {
    addCount(unresolved, describeIngredient(ingredient), Math.max(1, Math.floor(ingredient.count)));
  }
  return unresolved;
}

function aggregateWants(additions: readonly Addition[]): Map<string, number> {
  const wants = new Map<string, number>();
  for (const addition of additions) addCount(wants, addition.item, addition.count);
  return wants;
}

function sumMissing(missing: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const count of missing.values()) total += count;
  return total;
}

function describeIngredient(ingredient: Ingredient): string {
  return ingredient.options.length === 1 ? ingredient.options[0] : ingredient.options.join(' | ');
}

function resolveStackLimit(
  limit: number | ((id: string) => number) | undefined,
  item: string,
): number {
  const value = typeof limit === 'function' ? limit(item) : (limit ?? DEFAULT_STACK_LIMIT);
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.floor(value);
}

function addCount(map: Map<string, number>, key: string, count: number): void {
  if (count <= 0) return;
  map.set(key, (map.get(key) ?? 0) + count);
}
