/**
 * Planner data model.
 *
 * The planner answers "what do I have to craft, in which order, to end up with
 * these items, given what I already own?". It is a pure function of the index
 * and the options: the same input always yields the same plan.
 */

import type { Recipe } from '../types.ts';

/** An item id (`namespace:path`). */
export type ItemId = string;

/** Stock is either a finite amount or infinite (`-1` magic values are gone). */
export type StockAmount = number | 'infinite';

/** Item → owned amount. */
export type Stock = ReadonlyMap<ItemId, StockAmount>;

/** One thing the plan must deliver. */
export interface PlanTarget {
  readonly id: ItemId;
  readonly count: number;
}

/**
 * Pick the recipe to use for an item.
 *
 * Returning `null` opts out of crafting the item (it is treated as a material
 * the user must obtain); returning `undefined` falls back to the deterministic
 * default ordering.
 */
export type ChooseRecipe = (
  item: ItemId,
  recipes: readonly Recipe[],
) => Recipe | null | undefined;

/** Options of {@link planCrafting}. */
export interface PlanOptions {
  /** Items that must be produced. Duplicates are merged, order is normalised. */
  readonly targets: readonly PlanTarget[];
  /** Items already owned (finite counts or `'infinite'`). */
  readonly stock?: Stock | Readonly<Record<ItemId, StockAmount>>;
  /** Optional recipe-selection hook; defaults to a deterministic heuristic. */
  readonly chooseRecipe?: ChooseRecipe;
  /** Reuse over-production for later requirements. Defaults to `true`. */
  readonly reuseLeftovers?: boolean;
  /** Maximum expansion depth. Defaults to `128`. */
  readonly maxDepth?: number;
  /** Maximum number of recipe expansions before degrading gracefully. Defaults to `10000`. */
  readonly maxNodes?: number;
  /** Allow expanding recipes that depend on their own strongly connected component. */
  readonly allowCycles?: boolean;
}

/** Why an item could not be resolved. */
export type PlanUnresolvedReason = 'no-recipe' | 'cycle' | 'depth' | 'budget' | 'blocked';

/** One item the plan could not resolve. */
export interface PlanUnresolved {
  readonly id: ItemId;
  readonly reason: PlanUnresolvedReason;
  /** Optional human readable extra context. */
  readonly detail?: string;
}

/** An item id plus an amount, used for step inputs/outputs. */
export interface PlanItemCount {
  readonly id: ItemId;
  readonly count: number;
}

/** One craft operation in the plan. */
export interface PlanStep {
  readonly recipe: Recipe;
  /** How many times the recipe is executed. */
  readonly crafts: number;
  /** Consumed inputs, sorted by id and aggregated across executions. */
  readonly inputs: readonly PlanItemCount[];
  /** Produced outputs (guaranteed outputs of the recipe), sorted by id. */
  readonly outputs: readonly PlanItemCount[];
  /** Units produced beyond what this step's parent consumed (credited to the pool). */
  readonly leftover: readonly PlanItemCount[];
}

/** The solved plan. */
export interface Plan {
  /** Craft operations in dependency order (inputs before consumers). */
  readonly steps: readonly PlanStep[];
  /** Gross base material demand, before stock is applied. */
  readonly base: ReadonlyMap<ItemId, number>;
  /** Stock consumed by the plan. */
  readonly stockUsed: ReadonlyMap<ItemId, number>;
  /** Over-production that remains unused at the end of the plan. */
  readonly leftovers: ReadonlyMap<ItemId, number>;
  /** Base materials still missing after stock: `base - stockUsed`, clamped at 0. */
  readonly missing: ReadonlyMap<ItemId, number>;
  /** Items that could not be resolved, in discovery order. */
  readonly unresolved: readonly PlanUnresolved[];
  /** Non-fatal notes (probabilistic outputs, degraded solves, cycles). */
  readonly warnings: readonly string[];
}

/** Aggregate numbers for a plan, ready for a summary line in a UI. */
export interface PlanTotals {
  /** Number of craft operations. */
  readonly steps: number;
  /** Total recipe executions across all steps. */
  readonly crafts: number;
  /** Total base material units. */
  readonly base: number;
  /** Total stock units consumed. */
  readonly stockUsed: number;
  /** Total missing units. */
  readonly missing: number;
  /** Total leftover units. */
  readonly leftovers: number;
  /** Number of unresolved items. */
  readonly unresolved: number;
}
