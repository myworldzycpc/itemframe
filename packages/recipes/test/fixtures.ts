/**
 * Shared test fixtures.
 *
 * The recipes below are hand-written JSON in vanilla shapes (the same shapes the
 * real data packs use); no data is copied from the GPL reference project.
 */

import { buildRecipeIndex } from '../src/index.ts';
import type { GridStack, RecipeIndex } from '../src/index.ts';

/** A recipe JSON object; values are validated by the parser, not here. */
type RecipeJson = Record<string, unknown>;

/** Build an index from a `path -> JSON` map plus optional tags. */
export function buildIndex(
  recipes: Record<string, RecipeJson>,
  tags: Record<string, string[]> = {},
): RecipeIndex {
  return buildRecipeIndex({ recipes, tags });
}

/** `minecraft:planks` / `minecraft:oak_logs` tags used by the synthetic pack. */
export const WOOD_TAGS: Record<string, string[]> = {
  'minecraft:planks': ['minecraft:oak_planks'],
  'minecraft:oak_logs': ['minecraft:oak_log'],
};

function shaped(
  pattern: string[],
  key: Record<string, unknown>,
  result: { id: string; count?: number },
  extra: RecipeJson = {},
): RecipeJson {
  return { type: 'minecraft:crafting_shaped', pattern, key, result, ...extra };
}

function shapeless(
  ingredients: unknown[],
  result: { id: string; count?: number },
  extra: RecipeJson = {},
): RecipeJson {
  return { type: 'minecraft:crafting_shapeless', ingredients, result, ...extra };
}

/**
 * A 12-recipe graph: logs -> planks -> sticks -> wooden tools, plus a few
 * intermediate items so the planner has alternative branches to weigh.
 */
export function woodRecipes(): Record<string, RecipeJson> {
  return {
    'recipe/oak_planks.json': shapeless(
      ['#minecraft:oak_logs'],
      { id: 'minecraft:oak_planks', count: 4 },
      { category: 'building', group: 'planks' },
    ),
    'recipe/stick.json': shaped(
      ['#', '#'],
      { '#': '#minecraft:planks' },
      { id: 'minecraft:stick', count: 4 },
      { group: 'sticks' },
    ),
    'recipe/crafting_table.json': shaped(
      ['##', '##'],
      { '#': '#minecraft:planks' },
      { id: 'minecraft:crafting_table' },
    ),
    'recipe/wooden_pickaxe.json': shaped(
      ['###', ' X ', ' X '],
      { '#': '#minecraft:planks', X: 'minecraft:stick' },
      { id: 'minecraft:wooden_pickaxe' },
      { category: 'equipment' },
    ),
    'recipe/wooden_axe.json': shaped(
      ['##', '#X', ' X'],
      { '#': '#minecraft:planks', X: 'minecraft:stick' },
      { id: 'minecraft:wooden_axe' },
    ),
    'recipe/wooden_sword.json': shaped(
      ['#', '#', 'X'],
      { '#': '#minecraft:planks', X: 'minecraft:stick' },
      { id: 'minecraft:wooden_sword' },
    ),
    'recipe/wooden_shovel.json': shaped(
      ['#', 'X', 'X'],
      { '#': '#minecraft:planks', X: 'minecraft:stick' },
      { id: 'minecraft:wooden_shovel' },
    ),
    'recipe/wooden_hoe.json': shaped(
      ['##', ' X', ' X'],
      { '#': '#minecraft:planks', X: 'minecraft:stick' },
      { id: 'minecraft:wooden_hoe' },
    ),
    'recipe/chest.json': shaped(
      ['###', '# #', '###'],
      { '#': '#minecraft:planks' },
      { id: 'minecraft:chest' },
    ),
    'recipe/trapdoor.json': shaped(
      ['###', '###'],
      { '#': '#minecraft:planks' },
      { id: 'minecraft:trapdoor', count: 2 },
    ),
    'recipe/ladder.json': shaped(
      ['X X', 'XXX'],
      { X: 'minecraft:stick' },
      { id: 'minecraft:ladder', count: 3 },
    ),
    'recipe/fence.json': shaped(
      ['#X#', '#X#'],
      { '#': '#minecraft:planks', X: 'minecraft:stick' },
      { id: 'minecraft:fence', count: 3 },
    ),
  };
}

/** Index for {@link woodRecipes}. */
export function woodIndex(): RecipeIndex {
  return buildIndex(woodRecipes(), WOOD_TAGS);
}

/** A custom (modded-style) recipe JSON; used where vanilla shapes are noise. */
export function customRecipe(
  ingredient: unknown,
  result: { id: string; count?: number },
  extra: RecipeJson = {},
): RecipeJson {
  return { type: 'test:custom', ingredient, result, ...extra };
}

/** Mutable grid helper for placement tests. */
export interface MutableGrid {
  readonly width: number;
  readonly height: number;
  readonly cells: (GridStack | null)[];
  getStack(x: number, y: number): GridStack | null;
  setStack(x: number, y: number, stack: GridStack | null): void;
  /** Grid snapshot in the shape `matchRecipe` / `findRecipes` expect. */
  slots(): (string | null)[][];
  /** Put a stack at a cell (test setup). */
  put(x: number, y: number, id: string, count?: number): void;
}

/** Create an empty mutable grid of the given size. */
export function makeGrid(width: number, height: number): MutableGrid {
  const cells: (GridStack | null)[] = new Array(width * height).fill(null);
  const index = (x: number, y: number): number => y * width + x;
  return {
    width,
    height,
    cells,
    getStack(x, y) {
      return cells[index(x, y)] ?? null;
    },
    setStack(x, y, stack) {
      cells[index(x, y)] = stack;
    },
    slots() {
      const rows: (string | null)[][] = [];
      for (let y = 0; y < height; y += 1) {
        const row: (string | null)[] = [];
        for (let x = 0; x < width; x += 1) row.push(cells[index(x, y)]?.id ?? null);
        rows.push(row);
      }
      return rows;
    },
    put(x, y, id, count = 1) {
      cells[index(x, y)] = { id, count };
    },
  };
}

/** Stock-backed `countItem` + `consume` pair for placement tests. */
export function stockStore(initial: Record<string, number>): {
  stock: Map<string, number>;
  countItem: (id: string) => number;
  consume: (id: string, count: number) => number;
} {
  const stock = new Map(Object.entries(initial));
  return {
    stock,
    countItem: (id) => stock.get(id) ?? 0,
    consume: (id, count) => {
      const available = stock.get(id) ?? 0;
      const taken = Math.min(available, count);
      if (taken > 0) stock.set(id, available - taken);
      return taken;
    },
  };
}
