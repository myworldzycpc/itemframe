/**
 * Crafting-grid matching.
 *
 * Matching is a pure, allocation-light comparison: shaped recipes are compared
 * cell by cell after both sides have been cropped to their non-empty bounding
 * boxes (so a 2×2 recipe matches in any corner of a 3×3 grid), shapeless recipes
 * are matched as a small bipartite assignment (so duplicate items and tags work).
 */

import { tryNormalizeId } from '@itemframe/core';

import type {
  Ingredient,
  Recipe,
  RecipeGrid,
  RecipeIndex,
  RecipeKind,
  RecipeMatch,
  TagMap,
} from './types.ts';

/** A single-item id, a list of options, or a full {@link Ingredient}. */
export type IngredientSpec = Ingredient | readonly string[] | string;

/** Options for {@link findRecipes}. */
export interface FindRecipesOptions {
  /** Only recipes used at this station id. */
  readonly station?: string;
  /** Recipe kinds to consider; defaults to `shaped` and `shapeless`. */
  readonly kinds?: readonly RecipeKind[];
  /** Stop after this many matches. */
  readonly limit?: number;
}

/**
 * True when `itemId` satisfies one ingredient.
 *
 * Options may be item ids or `#tag` references; a tag matches when the expanded
 * tag contains the item. `itemId === null` (an empty grid cell) never matches.
 */
export function ingredientMatches(
  spec: IngredientSpec,
  itemId: string | null,
  tags?: TagMap,
): boolean {
  if (itemId === null) return false;
  const id = tryNormalizeId(itemId) ?? itemId;
  const options = ingredientOptions(spec);
  for (const option of options) {
    if (option.startsWith('#')) {
      const members = tagMembers(tags, option);
      if (members?.includes(id)) return true;
      continue;
    }
    const normalized = tryNormalizeId(option) ?? option;
    if (normalized === id) return true;
  }
  return false;
}

/** True when one ingredient option (item id or `#tag`) matches `itemId`. */
export function ingredientOptionMatches(option: string, itemId: string | null, tags?: TagMap): boolean {
  if (itemId === null) return false;
  const id = tryNormalizeId(itemId) ?? itemId;
  if (option.startsWith('#')) {
    return tagMembers(tags, option)?.includes(id) ?? false;
  }
  return (tryNormalizeId(option) ?? option) === id;
}

/**
 * Match a recipe against a crafting grid.
 *
 * Only `shaped` and `shapeless` recipes participate; a furnace recipe has no
 * grid shape and always returns `false`. Mirrored shaped layouts count as a
 * match (vanilla allows mirroring unless the recipe explicitly opts out).
 */
export function matchRecipe(recipe: Recipe, grid: RecipeGrid, tags?: TagMap): boolean {
  if (recipe.kind === 'shaped') {
    const result = matchShaped(recipe, grid, tags);
    return result !== null;
  }
  if (recipe.kind === 'shapeless') return matchShapeless(recipe, grid, tags);
  return false;
}

/**
 * Find every shaped/shapeless recipe matching `grid`.
 *
 * Results follow index recipe order (stable file order) and report whether the
 * match required the mirrored layout.
 */
export function findRecipes(
  index: RecipeIndex,
  grid: RecipeGrid,
  options: FindRecipesOptions = {},
): RecipeMatch[] {
  const kinds = options.kinds ?? (['shaped', 'shapeless'] as const);
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const matches: RecipeMatch[] = [];
  if (limit <= 0) return matches;

  for (const recipe of index.recipes) {
    if (!kinds.includes(recipe.kind)) continue;
    if (options.station !== undefined && recipe.station !== options.station) continue;
    if (recipe.kind === 'shaped') {
      const matched = matchShaped(recipe, grid, index.tags);
      if (matched !== null) {
        matches.push({ recipe, mirrored: matched });
      }
    } else if (recipe.kind === 'shapeless') {
      if (matchShapeless(recipe, grid, index.tags)) matches.push({ recipe, mirrored: false });
    }
    if (matches.length >= limit) break;
  }
  return matches;
}

// ---------------------------------------------------------------------------
// shaped
// ---------------------------------------------------------------------------

/**
 * Match a shaped layout, returning `null` when it does not fit and `false`/`true`
 * (mirrored) when it does.
 */
function matchShaped(recipe: Recipe, grid: RecipeGrid, tags: TagMap | undefined): boolean | null {
  const layout = recipe.layout;
  const key = recipe.key;
  if (!layout || !key || layout.length === 0) return null;
  const gridCrop = cropRows(gridRows(grid));
  if (!gridCrop) return null;

  const normal = cropRows(layout as (string | null)[][]);
  if (normal && compareShaped(normal, gridCrop, key, tags)) return false;
  if (recipe.mirrorable !== false) {
    const mirroredLayout = (layout as (string | null)[][]).map((row) => [...row].reverse());
    const mirrored = cropRows(mirroredLayout);
    if (mirrored && compareShaped(mirrored, gridCrop, key, tags)) return true;
  }
  return null;
}

function compareShaped(
  pattern: Cropped,
  grid: Cropped,
  key: Readonly<Record<string, Ingredient>>,
  tags: TagMap | undefined,
): boolean {
  if (pattern.width !== grid.width || pattern.height !== grid.height) return false;
  for (let y = 0; y < pattern.height; y += 1) {
    for (let x = 0; x < pattern.width; x += 1) {
      const symbol = pattern.rows[y][x];
      const item = grid.rows[y][x];
      if (symbol === null) {
        if (item !== null) return false; // empty pattern cell must be empty
        continue;
      }
      const ingredient = key[symbol];
      if (!ingredient) return false;
      if (!ingredientMatches(ingredient, item, tags)) return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// shapeless
// ---------------------------------------------------------------------------

function matchShapeless(recipe: Recipe, grid: RecipeGrid, tags: TagMap | undefined): boolean {
  const items = collectGridItems(grid);
  const units: Ingredient[] = [];
  for (const ingredient of recipe.ingredients) {
    const count = ingredient.count > 0 ? Math.floor(ingredient.count) : 1;
    for (let i = 0; i < count; i += 1) units.push(ingredient);
  }
  if (units.length !== items.length) return false;
  if (units.length === 0) return true;
  // Matching a 9-cell grid is bounded, but trying the most constrained unit
  // first prunes the common tag-heavy cases massively.
  const order = units
    .map((unit, index) => ({ unit, index }))
    .sort((a, b) => a.unit.options.length - b.unit.options.length || a.index - b.index);
  const used = new Array<boolean>(items.length).fill(false);

  const search = (k: number): boolean => {
    if (k === order.length) return true;
    const { unit } = order[k];
    for (let i = 0; i < items.length; i += 1) {
      if (used[i]) continue;
      if (!ingredientMatches(unit, items[i], tags)) continue;
      used[i] = true;
      if (search(k + 1)) return true;
      used[i] = false;
    }
    return false;
  };
  return search(0);
}

function collectGridItems(grid: RecipeGrid): string[] {
  const items: string[] = [];
  for (let y = 0; y < grid.height; y += 1) {
    const row = grid.slots[y] ?? [];
    for (let x = 0; x < grid.width; x += 1) {
      const item = row[x] ?? null;
      if (item !== null) items.push(item);
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// cropping helpers
// ---------------------------------------------------------------------------

/** A rectangle cropped to the non-empty cells of a layout/grid. */
interface Cropped {
  readonly width: number;
  readonly height: number;
  readonly rows: (string | null)[][];
}

/** Normalise a grid to `height × width` rows without relying on ragged callers. */
export function gridRows(grid: RecipeGrid): (string | null)[][] {
  const rows: (string | null)[][] = [];
  for (let y = 0; y < grid.height; y += 1) {
    const source = grid.slots[y] ?? [];
    const row: (string | null)[] = [];
    for (let x = 0; x < grid.width; x += 1) row.push(source[x] ?? null);
    rows.push(row);
  }
  return rows;
}

/** Crop rows to their non-empty bounding box, `null` when fully empty. */
function cropRows(rows: readonly (readonly (string | null)[])[]): Cropped | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < rows.length; y += 1) {
    const row = rows[y];
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== null) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0 || maxY < 0) return null;
  const cropped: (string | null)[][] = [];
  for (let y = minY; y <= maxY; y += 1) {
    cropped.push(rows[y].slice(minX, maxX + 1).slice());
  }
  return { width: maxX - minX + 1, height: maxY - minY + 1, rows: cropped };
}

// ---------------------------------------------------------------------------
// misc
// ---------------------------------------------------------------------------

function ingredientOptions(spec: IngredientSpec): readonly string[] {
  if (typeof spec === 'string') return [spec];
  if (Array.isArray(spec)) return spec as readonly string[];
  return (spec as Ingredient).options;
}

function tagMembers(tags: TagMap | undefined, option: string): readonly string[] | undefined {
  if (!tags) return undefined;
  const bare = option.slice(1);
  return tags.get(bare) ?? tags.get(option);
}
