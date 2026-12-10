/**
 * Shared fixtures for the presets test suite.
 *
 * A small but realistic recipe index: a plank → stick → crafting-table chain, a
 * furnace/blast-furnace ore, a smoker and a campfire recipe, plus tags. Building
 * it through `createRecipeIndex` (rather than hand-writing the derived maps)
 * keeps the tests honest about the shape `@itemframe/recipes` actually provides.
 */

import { createRecipeIndex, type Recipe, type RecipeIndex } from '@itemframe/recipes';

/** Tag expansion used by every fixture recipe. */
export const TEST_TAGS: ReadonlyMap<string, readonly string[]> = new Map([
  ['minecraft:oak_logs', ['minecraft:oak_log']],
  ['minecraft:planks', ['minecraft:oak_planks']],
  ['minecraft:ores', ['minecraft:iron_ore', 'minecraft:copper_ore']],
]);

/** The base fixtures; `createTestIndex(extra)` appends more. */
const BASE_RECIPES: readonly Recipe[] = [
  {
    id: 'minecraft:oak_planks',
    station: 'minecraft:crafting_table',
    kind: 'shapeless',
    ingredients: [{ options: ['#minecraft:oak_logs'], count: 1 }],
    outputs: [{ id: 'minecraft:oak_planks', count: 4 }],
    category: 'building',
  },
  {
    id: 'minecraft:stick',
    station: 'minecraft:crafting_table',
    kind: 'shaped',
    ingredients: [{ options: ['#minecraft:planks'], count: 2 }],
    outputs: [{ id: 'minecraft:stick', count: 4 }],
    layout: [['P'], ['P']],
    key: { P: { options: ['#minecraft:planks'], count: 1 } },
    category: 'misc',
  },
  {
    id: 'minecraft:crafting_table',
    station: 'minecraft:crafting_table',
    kind: 'shaped',
    ingredients: [{ options: ['#minecraft:planks'], count: 4 }],
    outputs: [{ id: 'minecraft:crafting_table', count: 1 }],
    layout: [
      ['P', 'P'],
      ['P', 'P'],
    ],
    key: { P: { options: ['#minecraft:planks'], count: 1 } },
    category: 'misc',
  },
  {
    id: 'minecraft:iron_ingot',
    station: 'minecraft:furnace',
    kind: 'smelting',
    ingredients: [{ options: ['minecraft:iron_ore'], count: 1 }],
    outputs: [{ id: 'minecraft:iron_ingot', count: 1 }],
    experience: 0.7,
    duration: 200,
  },
  {
    id: 'minecraft:iron_ingot_blasting',
    station: 'minecraft:blast_furnace',
    kind: 'blasting',
    ingredients: [{ options: ['minecraft:iron_ore'], count: 1 }],
    outputs: [{ id: 'minecraft:iron_ingot', count: 1 }],
    experience: 0.7,
  },
  {
    id: 'minecraft:cooked_porkchop',
    station: 'minecraft:smoker',
    kind: 'smoking',
    ingredients: [{ options: ['minecraft:porkchop'], count: 1 }],
    outputs: [{ id: 'minecraft:cooked_porkchop', count: 1 }],
    experience: 0.35,
  },
  {
    id: 'minecraft:cooked_beef',
    station: 'minecraft:campfire',
    kind: 'campfire_cooking',
    ingredients: [{ options: ['minecraft:beef'], count: 1 }],
    outputs: [{ id: 'minecraft:cooked_beef', count: 1 }],
    experience: 0.35,
  },
  {
    id: 'minecraft:copper_ingot',
    station: 'minecraft:furnace',
    kind: 'smelting',
    ingredients: [{ options: ['#minecraft:ores'], count: 1 }],
    outputs: [{ id: 'minecraft:copper_ingot', count: 1 }],
    experience: 0.5,
  },
];

/** Build a recipe index for tests, optionally appending extra recipes. */
export function createTestIndex(extra: readonly Recipe[] = []): RecipeIndex {
  return createRecipeIndex([...BASE_RECIPES, ...extra], TEST_TAGS);
}

/** Convenience item stack shape used across model tests. */
export function stack(id: string, count: number): { id: string; count: number } {
  return { id, count };
}
