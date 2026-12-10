/**
 * Loading the prebuilt recipe index at runtime.
 *
 * The CLI writes raw recipe JSON into `index/recipes.json`, not normalised
 * recipes. The runtime re-parses it with the same `buildRecipeIndex` the CLI
 * used, so there is exactly one definition of what a recipe means — storing the
 * normalised form would freeze the parser's output shape into a file format.
 *
 * The second job of this module is bridging recipes to the inventory: a crafting
 * output is virtual, so the inventory asks a provider for it. {@link RecipeRuntime}
 * builds that provider from a grid configuration.
 */

import type { InventoryResultProvider, InventoryState } from '@itemframe/inventory';
import type { PackReader } from '@itemframe/assets';
import type { ItemStack } from '@itemframe/core';
import {
  buildRecipeIndex,
  findRecipes,
  type RecipeGrid,
  type RecipeIndex,
  type RecipeMatch,
} from '@itemframe/recipes';

/** Where a screen's crafting grid lives. */
export interface CraftingConfig {
  readonly width: number;
  readonly height: number;
  /** Slot ids in row-major order. */
  readonly slots: readonly string[];
  /** Slot id of the virtual output. */
  readonly result: string;
}

/** Recipe queries plus the inventory bridge. */
export interface RecipeRuntime {
  readonly index: RecipeIndex;
  /** First matching recipe for a grid, or `null`. */
  find(grid: RecipeGrid): RecipeMatch | null;
  /** Read the crafting grid out of an inventory. */
  readGrid(inventory: InventoryState, config: CraftingConfig): RecipeGrid;
  /**
   * Build the result provider for a screen.
   * `getInventory` is a thunk because the provider is constructed before the
   * inventory exists (the inventory's constructor needs the provider).
   */
  providerFor(
    getInventory: () => InventoryState | null,
    config: CraftingConfig,
  ): InventoryResultProvider;
}

/** On-disk shape written by `itemframe-cli pack build`. */
interface StoredRecipeIndex {
  readonly schema?: number;
  readonly recipes?: Record<string, Record<string, unknown>>;
  readonly tags?: Record<string, readonly string[]>;
}

/**
 * Load `index/recipes.json` from a pack.
 * Returns `null` when the pack has no recipe index, which is normal for a
 * resource pack and for packs built with `--skip-recipes`.
 */
export async function loadRecipeIndex(reader: PackReader): Promise<RecipeRuntime | null> {
  const stored = await reader.readJSON<StoredRecipeIndex>('index/recipes.json');
  if (!stored || !stored.recipes) return null;

  const index = buildRecipeIndex({
    recipes: stored.recipes,
    tags: stored.tags ?? {},
  });

  return createRecipeRuntime(index);
}

/** Wrap an existing index with the inventory bridge. */
export function createRecipeRuntime(index: RecipeIndex): RecipeRuntime {
  const readGrid = (inventory: InventoryState, config: CraftingConfig): RecipeGrid => {
    const slots: (string | null)[][] = [];
    for (let row = 0; row < config.height; row++) {
      const line: (string | null)[] = [];
      for (let col = 0; col < config.width; col++) {
        const slotId = config.slots[row * config.width + col];
        const stack = slotId ? inventory.get(slotId) : null;
        line.push(stack ? stack.id : null);
      }
      slots.push(line);
    }
    return { width: config.width, height: config.height, slots };
  };

  const find = (grid: RecipeGrid): RecipeMatch | null => {
    const matches = findRecipes(index, grid);
    return matches.length > 0 ? matches[0] : null;
  };

  const providerFor = (
    getInventory: () => InventoryState | null,
    config: CraftingConfig,
  ): InventoryResultProvider => ({
    get(slotId: string): ItemStack | null {
      if (slotId !== config.result) return null;
      const inventory = getInventory();
      if (!inventory) return null;
      const match = find(readGrid(inventory, config));
      if (!match) return null;
      const output = match.recipe.outputs[0];
      if (!output) return null;
      return { id: output.id, count: Math.max(1, output.count) };
    },

    consume(slotId: string): void {
      if (slotId !== config.result) return;
      const inventory = getInventory();
      if (!inventory) return;
      // One of each ingredient, exactly like the vanilla crafting table.
      for (const gridSlot of config.slots) {
        const stack = inventory.get(gridSlot);
        if (!stack) continue;
        if (stack.count <= 1) {
          inventory.set(gridSlot, null, 'take-result');
        } else {
          inventory.set(gridSlot, { ...stack, count: stack.count - 1 }, 'take-result');
        }
      }
    },
  });

  return { index, find, readGrid, providerFor };
}
