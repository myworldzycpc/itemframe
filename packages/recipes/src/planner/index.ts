/**
 * `@itemframe/recipes/planner` — goal + stock → deterministic crafting plan.
 *
 * Importing the subpath keeps the planner (and therefore the graph machinery it
 * uses) out of bundles that only need recipe lookup. The root entry point
 * re-exports the same API for convenience.
 */

export { planCrafting } from './solve.ts';
export { formatPlan, planTotals } from './format.ts';
export type {
  ChooseRecipe,
  ItemId,
  Plan,
  PlanItemCount,
  PlanOptions,
  PlanStep,
  PlanTarget,
  PlanTotals,
  PlanUnresolved,
  PlanUnresolvedReason,
  Stock,
  StockAmount,
} from './types.ts';
