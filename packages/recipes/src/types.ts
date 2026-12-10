/**
 * Recipe data model.
 *
 * ItemFrame needs one recipe shape that can describe everything from a vanilla
 * shaped craft to a 41-station modded machine, without lying about any of them.
 * The rules that shaped it:
 *
 * - **Multiple recipes per output are normal.** Every vanilla plank has four
 *   crafting variants; the original single-recipe-per-item maps could not model
 *   that at all.
 * - **Ingredients are sets, not ids.** Tags, `{"item": ...}` lists and recipe
 *   alternatives all mean "any of these".
 * - **Outputs are a list.** Byproducts and deterministic multi-output machines
 *   are common; a single `result` field forces awkward special cases.
 * - **Catalysts are separate from ingredients.** A crafting table, a furnace or
 *   a smithing template is not consumed the way a plank is.
 * - **Ids are `namespace:path`.** No display names as keys, ever.
 *
 * The shape here is the *normalised* form. Parsing from vanilla JSON lives in
 * `parse.ts`; the pack index format in `index-format.ts`.
 */

import type { ResourceLocation } from '@itemframe/core';

/**
 * What kind of processing a recipe describes.
 *
 * `shaped` and `shapeless` are matched against a crafting grid; the rest are
 * single-input transformations (`smelting`, `stonecutting`, ...) or declarative
 * descriptors that a host handles itself (`special`).
 */
export type RecipeKind =
  | 'shaped'
  | 'shapeless'
  | 'smelting'
  | 'blasting'
  | 'smoking'
  | 'campfire_cooking'
  | 'stonecutting'
  | 'smithing_transform'
  | 'smithing_trim'
  | 'brewing'
  | 'special'
  | 'custom';

/**
 * One ingredient: "any of `options`, `count` times".
 *
 * `options` entries are either item ids or tag references (`#ns:path`). Mixing
 * both is legal and common (`{"tag": "planks"}` next to `{"item": "stick"}`).
 */
export interface Ingredient {
  /** Item ids and/or `#tag` references. Never empty. */
  options: readonly string[];
  /** How many of this ingredient are consumed. Defaults to 1. */
  count: number;
}

/** One output of a recipe. */
export interface RecipeOutput {
  id: ResourceLocation;
  count: number;
  /** Probability in `(0, 1]`; absent means always. */
  chance?: number;
}

/**
 * A recipe, normalised.
 *
 * Fields that do not apply to a kind are simply absent, so `recipe.kind` is the
 * discriminant callers switch on.
 */
export interface Recipe {
  /** Stable id: `namespace:path` derived from the recipe file path. */
  id: string;
  /** Workstation id, e.g. `minecraft:crafting_table`, `minecraft:furnace`. */
  station: ResourceLocation;
  kind: RecipeKind;
  /** Consumed inputs. For shaped recipes this is the flattened key usage. */
  ingredients: readonly Ingredient[];
  /** Produced items. Never empty for craftable recipes. */
  outputs: readonly RecipeOutput[];
  /**
   * Shaped layout for display and grid matching.
   *
   * Rows are padded to equal length; `null` marks an empty cell. Only present
   * for `shaped` recipes.
   */
  layout?: readonly (readonly (string | null)[])[];
  /**
   * Per-symbol ingredient map for shaped recipes.
   * `layout` holds symbols, `key` resolves them to ingredients.
   */
  key?: Readonly<Record<string, Ingredient>>;
  /** Items/tags that enable the recipe but are not consumed (tools, templates). */
  catalysts?: readonly Ingredient[];
  /** Extra guaranteed or probabilistic outputs. */
  byproducts?: readonly RecipeOutput[];
  /** Vanilla `group`; used to pick one variant per group in the recipe book. */
  group?: string;
  /** Vanilla `category` (`building`, `redstone`, `misc`, `equipment`). */
  category?: string;
  /** Crafting/smelting time in ticks, when the recipe declares one. */
  duration?: number;
  /** Experience granted by cooking recipes. */
  experience?: number;
  /** True when the recipe can be mirrored (vanilla shaped recipes can). */
  mirrorable?: boolean;
  /** Source pack/namespace for diagnostics and patch targeting. */
  source?: string;
}

/**
 * A queryable recipe collection.
 *
 * Build it once per pack (`buildRecipeIndex`) and treat it as immutable; runtime
 * edits go through `applyRecipePatch` which returns a new index.
 */
export interface RecipeIndex {
  /** Schema version of the index format this was built from. */
  readonly schema: number;
  /** Recipes in stable file order. */
  readonly recipes: readonly Recipe[];
  /** item id → recipes producing it. */
  readonly byOutput: ReadonlyMap<ResourceLocation, readonly Recipe[]>;
  /** station id → recipes used at that station. */
  readonly byStation: ReadonlyMap<ResourceLocation, readonly Recipe[]>;
  /** tag id (bare) → member ids, fully expanded. */
  readonly tags: ReadonlyMap<string, readonly string[]>;
  /** All item ids mentioned anywhere in the index. */
  readonly items: ReadonlySet<ResourceLocation>;
}

/** Options for {@link buildRecipeIndex}. */
export interface RecipeIndexOptions {
  /** Drop recipes whose type is not understood instead of keeping them as `custom`. */
  readonly strict?: boolean;
  /** Include recipes with no outputs (they are useless for planning). */
  readonly keepOutputless?: boolean;
  /** Called for every recipe that could not be parsed. */
  readonly onError?: (error: { id: string; message: string }) => void;
}

/** A crafting grid snapshot used for matching. */
export interface RecipeGrid {
  readonly width: number;
  readonly height: number;
  /** `null` for an empty cell. Row-major. */
  readonly slots: readonly (readonly (string | null)[])[];
}

/** Result of matching a grid against a recipe. */
export interface RecipeMatch {
  readonly recipe: Recipe;
  /** `true` when the recipe matched only after mirroring. */
  readonly mirrored: boolean;
}

/**
 * Expanded tag lookup: bare tag id (`minecraft:planks`) → member item ids.
 *
 * This is the shape of {@link RecipeIndex.tags}. Matching and placement take it
 * as an explicit argument instead of closing over an index, so a caller can
 * match against a single recipe without building an index first.
 */
export type TagMap = ReadonlyMap<string, readonly string[]>;
