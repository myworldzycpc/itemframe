/**
 * `@itemframe/recipes` — recipe data, matching, placement, graphs and planning.
 *
 * The package is split by concern but a single dependency-free entry point is
 * exported for hosts that use most of it:
 *
 * - `parse` / `index-build`: pack JSON → normalised {@link RecipeIndex};
 * - `match` / `place`: crafting-grid queries and one-click grid filling;
 * - `graph`: item dependency graph, cycles, reachability, classification;
 * - `patch`: ordered runtime recipe overrides with cycle validation;
 * - `planner`: target + stock → deterministic, topologically ordered plan
 *   (also available from the `@itemframe/recipes/planner` subpath).
 *
 * Everything is a pure function over plain data: no DOM, no Node APIs, no
 * mutable module state and no runtime dependency besides `@itemframe/core`.
 */

export type {
  Ingredient,
  Recipe,
  RecipeGrid,
  RecipeIndex,
  RecipeIndexOptions,
  RecipeKind,
  RecipeMatch,
  RecipeOutput,
  TagMap,
} from './types.ts';

export type { RawRecipeJson, RawRecipeMap, RawTagMap, RecipePackData } from './index-format.ts';

export { normalizeIngredient, normalizeOutput, parseRecipe, type ParseRecipeContext } from './parse.ts';

export {
  buildRecipeIndex,
  createRecipeIndex,
  deriveRecipeId,
  expandTags,
  RECIPE_INDEX_SCHEMA,
  type IndexDiagnosticHandler,
} from './index-build.ts';

export {
  findRecipes,
  gridRows,
  ingredientMatches,
  ingredientOptionMatches,
  matchRecipe,
  type FindRecipesOptions,
  type IngredientSpec,
} from './match.ts';

export {
  canPlaceRecipe,
  maxCrafts,
  placeRecipe,
  type CanPlaceRecipeOptions,
  type ConsumeItem,
  type CountItem,
  type GetGridStack,
  type GridStack,
  type MaxCraftsOptions,
  type PlaceGrid,
  type PlaceMissing,
  type PlaceRecipeOptions,
  type PlaceResult,
  type SetGridStack,
} from './place.ts';

export {
  buildRecipeGraph,
  type ItemClass,
  type RecipeGraph,
} from './graph.ts';

export {
  applyRecipePatch,
  applyRecipePatches,
  type ApplyRecipePatchesOptions,
  type RecipePatch,
  type RecipePatchError,
  type RecipePatchResult,
} from './patch.ts';

export {
  formatPlan,
  planCrafting,
  planTotals,
  type ChooseRecipe,
  type ItemId,
  type Plan,
  type PlanItemCount,
  type PlanOptions,
  type PlanStep,
  type PlanTarget,
  type PlanTotals,
  type PlanUnresolved,
  type PlanUnresolvedReason,
  type Stock,
  type StockAmount,
} from './planner/index.ts';
