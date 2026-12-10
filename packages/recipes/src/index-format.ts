/**
 * Raw pack data accepted by {@link buildRecipeIndex}.
 *
 * This is deliberately separate from {@link Recipe}: it models the *files* a
 * data pack ships (arbitrary JSON keyed by path), while {@link Recipe} is the
 * normalised result of parsing them. Keeping the two apart means a pack can be
 * rejected at the boundary without leaking half-normalised objects into the
 * rest of the library.
 */

import type { RecipeIndexOptions } from './types.ts';

/** One recipe file's JSON. Its shape is validated by the parser, not here. */
export type RawRecipeJson = Readonly<Record<string, unknown>>;

/**
 * Recipe JSON keyed by the path inside the data pack.
 *
 * Both `recipe/oak_planks.json` and `data/minecraft/recipe/oak_planks.json`
 * spellings are understood; see `deriveRecipeId` for the exact rules.
 */
export type RawRecipeMap = Readonly<Record<string, RawRecipeJson>>;

/** Tag values keyed by tag id; `#ns:other` entries reference other tags. */
export type RawTagMap = Readonly<Record<string, readonly string[]>>;

/** Input of {@link buildRecipeIndex}. */
export interface RecipePackData {
  /** Recipe JSON keyed by path (with or without the `.json` extension). */
  readonly recipes: RawRecipeMap;
  /** Tag JSON keyed by tag id (with or without the leading `#`). */
  readonly tags?: RawTagMap;
  /** Index schema version written into the result. Defaults to `1`. */
  readonly schema?: number;
  /** Parsing/indexing options; may also be passed as the second argument. */
  readonly options?: RecipeIndexOptions;
}
