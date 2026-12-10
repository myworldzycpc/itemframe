/**
 * Crafting calculator model.
 *
 * The calculator is a thin, stateful shell around `@itemframe/recipes`'
 * {@link planCrafting}: it keeps the user's target list and stock, re-runs the
 * planner on demand, and exposes the result in two shapes — a compact summary
 * for a header line and flat rows for a table. Keeping it a model (not a
 * component) means the same calculator drives a browser panel, a CLI or a test.
 *
 * The plan is invalidated by edits: `summary` is `null` until {@link run} is
 * called again. That is deliberate, because showing numbers for a target list
 * the user has already changed is worse than showing nothing.
 */

import { Emitter, normalizeId } from '@itemframe/core';
import {
  planCrafting,
  planTotals,
  type ChooseRecipe,
  type Plan,
  type RecipeIndex,
  type StockAmount,
} from '@itemframe/recipes';

/** One thing the calculator should produce. */
export interface CalculatorTarget {
  /** Canonical item id. */
  readonly id: string;
  /** How many units are wanted; always `>= 1`. */
  readonly count: number;
}

/** Options for {@link CalculatorModel}. */
export interface CalculatorOptions {
  /** Recipe data the planner works over. */
  readonly index: RecipeIndex;
  /** Initial targets, either full objects or bare item ids (count 1). */
  readonly targets?: readonly (CalculatorTarget | string)[];
  /** Initial stock; `'infinite'` marks a creative-style unlimited item. */
  readonly stock?: ReadonlyMap<string, StockAmount> | Readonly<Record<string, StockAmount>>;
  /** Optional recipe-selection hook forwarded to the planner. */
  readonly chooseRecipe?: ChooseRecipe;
  /** Planner expansion depth cap (see `PlanOptions.maxDepth`). */
  readonly maxDepth?: number;
  /** Planner node budget (see `PlanOptions.maxNodes`). */
  readonly maxNodes?: number;
}

/** Why the calculator changed. */
export type CalculatorChangeReason = 'target' | 'stock' | 'run' | 'reset';

/** Payload of the `changed` event. */
export interface CalculatorChangeEvent {
  readonly reason: CalculatorChangeReason;
  /** Snapshot of the targets after the change. */
  readonly targets: readonly CalculatorTarget[];
  /** True when a plan is available for the current targets/stock. */
  readonly hasPlan: boolean;
}

/** Event map of {@link CalculatorModel}. */
export type CalculatorEventMap = { changed: CalculatorChangeEvent };

/** Kinds of row produced by {@link CalculatorModel.toRows}. */
export type CalculatorRowKind = 'step' | 'base' | 'leftover' | 'missing' | 'unresolved';

/** One flat row for a results table. */
export interface CalculatorRow {
  readonly kind: CalculatorRowKind;
  /** Item id for material rows, first output id for step rows, unresolved id otherwise. */
  readonly id: string;
  /** Amount for `base` / `leftover` / `missing` rows. */
  readonly count?: number;
  /** Recipe executions for `step` rows. */
  readonly crafts?: number;
  /** Recipe id for `step` rows. */
  readonly recipeId?: string;
  /** Outputs of a `step`, ready for tooltips. */
  readonly outputs?: readonly { readonly id: string; readonly count: number }[];
  /** Why the planner could not resolve an `unresolved` row. */
  readonly reason?: string;
}

/** Aggregate numbers for a plan, ready for a summary line. */
export interface CalculatorSummary {
  /** Number of craft operations. */
  readonly steps: number;
  /** Total recipe executions across all steps. */
  readonly crafts: number;
  /** Total base material units before stock. */
  readonly base: number;
  /** Total units produced beyond what the plan consumes. */
  readonly leftovers: number;
  /** Total base material units still missing after stock. */
  readonly missing: number;
  /** Number of items the planner could not resolve. */
  readonly unresolved: number;
  /** Base materials by item id. */
  readonly baseItems: ReadonlyMap<string, number>;
  /** Leftover items by id. */
  readonly leftoversByItem: ReadonlyMap<string, number>;
  /** Missing items by id. */
  readonly missingByItem: ReadonlyMap<string, number>;
}

/** Resolve loose target input into a validated target. */
function normalizeTarget(target: CalculatorTarget | string): CalculatorTarget | null {
  if (typeof target === 'string') return { id: normalizeId(target), count: 1 };
  if (!target || typeof target !== 'object') return null;
  const id = normalizeId(target.id);
  const count = Number.isFinite(target.count) ? Math.floor(target.count) : 1;
  return { id, count: Math.max(1, count) };
}

/** Copy a stock source into a mutable map with canonical ids. */
function normalizeStock(
  stock: ReadonlyMap<string, StockAmount> | Readonly<Record<string, StockAmount>> | undefined,
): Map<string, StockAmount> {
  const result = new Map<string, StockAmount>();
  if (!stock) return result;
  const entries: Iterable<[string, StockAmount]> =
    stock instanceof Map ? stock.entries() : Object.entries(stock);
  for (const [rawId, amount] of entries) {
    const id = normalizeId(rawId);
    if (amount === 'infinite') {
      result.set(id, 'infinite');
      continue;
    }
    const count = Number.isFinite(amount) ? Math.floor(amount) : 0;
    if (count > 0) result.set(id, count);
  }
  return result;
}

/**
 * The calculator state machine.
 *
 * ```ts
 * const calc = new CalculatorModel({ index, targets: ['minecraft:stone_pickaxe'] });
 * calc.setStock('minecraft:oak_planks', 8);
 * const plan = calc.run();
 * render(calc.toRows());
 * ```
 */
export class CalculatorModel {
  /** Typed change event source. */
  readonly events = new Emitter<CalculatorEventMap>();

  private readonly index: RecipeIndex;
  private readonly chooseRecipe: ChooseRecipe | undefined;
  private readonly maxDepth: number | undefined;
  private readonly maxNodes: number | undefined;
  private targetList: CalculatorTarget[] = [];
  private stockMap: Map<string, StockAmount> = new Map();
  private planValue: Plan | null = null;
  private disposed = false;

  constructor(options: CalculatorOptions) {
    if (!options || !options.index || !Array.isArray(options.index.recipes)) {
      throw new Error('CalculatorModel requires a recipe index');
    }
    this.index = options.index;
    this.chooseRecipe = options.chooseRecipe;
    this.maxDepth = options.maxDepth;
    this.maxNodes = options.maxNodes;
    for (const target of options.targets ?? []) {
      const normalized = normalizeTarget(target);
      if (normalized) this.upsertTarget(normalized.id, normalized.count);
    }
    this.stockMap = normalizeStock(options.stock);
  }

  /** Current target list, in insertion order. */
  get targets(): readonly CalculatorTarget[] {
    return this.targetList.map((target) => ({ ...target }));
  }

  /** Current stock map. */
  get stock(): ReadonlyMap<string, StockAmount> {
    return new Map(this.stockMap);
  }

  /** Last plan produced by {@link run}, or `null` when the inputs changed. */
  get plan(): Plan | null {
    return this.planValue;
  }

  /** True when a plan is available for the current inputs. */
  get hasPlan(): boolean {
    return this.planValue !== null;
  }

  /** Summary of the current plan, or `null` when {@link run} has not been called. */
  get summary(): CalculatorSummary | null {
    const plan = this.planValue;
    if (!plan) return null;
    const totals = planTotals(plan);
    return {
      steps: totals.steps,
      crafts: totals.crafts,
      base: totals.base,
      leftovers: totals.leftovers,
      missing: totals.missing,
      unresolved: totals.unresolved,
      baseItems: new Map(plan.base),
      leftoversByItem: new Map(plan.leftovers),
      missingByItem: new Map(plan.missing),
    };
  }

  /** Add a target, or increase it when the item is already listed. */
  add(id: string, count = 1): this {
    this.assertActive();
    const itemId = normalizeId(id);
    const amount = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
    const changed = this.upsertTarget(itemId, amount);
    if (changed) this.invalidate('target');
    return this;
  }

  /** Remove a target. Returns `true` when it existed. */
  remove(id: string): boolean {
    this.assertActive();
    const itemId = normalizeId(id);
    const index = this.targetList.findIndex((target) => target.id === itemId);
    if (index < 0) return false;
    this.targetList.splice(index, 1);
    this.invalidate('target');
    return true;
  }

  /**
   * Set a target's count. `0` (or less) removes the target.
   * Returns `true` when anything changed.
   */
  setCount(id: string, count: number): boolean {
    this.assertActive();
    const itemId = normalizeId(id);
    const index = this.targetList.findIndex((target) => target.id === itemId);
    const amount = Number.isFinite(count) ? Math.floor(count) : 0;
    if (index < 0) {
      if (amount <= 0) return false;
      this.upsertTarget(itemId, amount);
      this.invalidate('target');
      return true;
    }
    if (amount <= 0) {
      this.targetList.splice(index, 1);
      this.invalidate('target');
      return true;
    }
    if (this.targetList[index].count === amount) return false;
    this.targetList[index] = { id: itemId, count: amount };
    this.invalidate('target');
    return true;
  }

  /** Replace the whole target list. */
  setTargets(targets: readonly (CalculatorTarget | string)[]): void {
    this.assertActive();
    this.targetList = [];
    for (const target of targets) {
      const normalized = normalizeTarget(target);
      if (normalized) this.upsertTarget(normalized.id, normalized.count);
    }
    this.invalidate('target');
  }

  /** Remove every target. */
  clearTargets(): void {
    this.assertActive();
    if (this.targetList.length === 0) return;
    this.targetList = [];
    this.invalidate('target');
  }

  /** Set how many of an item the player already owns; `0` removes the entry. */
  setStock(id: string, amount: StockAmount): boolean {
    this.assertActive();
    const itemId = normalizeId(id);
    if (amount === 'infinite') {
      if (this.stockMap.get(itemId) === 'infinite') return false;
      this.stockMap.set(itemId, 'infinite');
      this.invalidate('stock');
      return true;
    }
    const count = Number.isFinite(amount) ? Math.floor(amount) : 0;
    if (count <= 0) {
      if (!this.stockMap.has(itemId)) return false;
      this.stockMap.delete(itemId);
      this.invalidate('stock');
      return true;
    }
    if (this.stockMap.get(itemId) === count) return false;
    this.stockMap.set(itemId, count);
    this.invalidate('stock');
    return true;
  }

  /** Remove an item from stock. Returns `true` when it existed. */
  removeStock(id: string): boolean {
    this.assertActive();
    if (!this.stockMap.delete(normalizeId(id))) return false;
    this.invalidate('stock');
    return true;
  }

  /** Clear every stock entry. */
  clearStock(): void {
    this.assertActive();
    if (this.stockMap.size === 0) return;
    this.stockMap = new Map();
    this.invalidate('stock');
  }

  /**
   * Run the planner for the current targets and stock.
   *
   * Always returns a plan: the planner degrades gracefully (unresolved items are
   * reported inside the plan) instead of throwing for ordinary data. It may
   * throw `recipe/planner-unresolved` only for malformed options, which this
   * model never produces.
   */
  run(): Plan {
    this.assertActive();
    const plan = planCrafting(this.index, {
      targets: this.targetList,
      stock: new Map(this.stockMap),
      chooseRecipe: this.chooseRecipe,
      maxDepth: this.maxDepth,
      maxNodes: this.maxNodes,
    });
    this.planValue = plan;
    this.emit('run');
    return plan;
  }

  /** Drop the current plan and clear targets/stock. */
  reset(): void {
    this.assertActive();
    this.targetList = [];
    this.stockMap = new Map();
    this.planValue = null;
    this.emit('reset');
  }

  /**
   * Flatten the current plan into rows for a table renderer.
   *
   * Order is stable and meaningful: craft steps in dependency order, then base
   * materials, then what is missing, then leftovers (usually empty), then
   * unresolved entries. Ids are sorted inside each material group so the table
   * does not jump between identical runs.
   */
  toRows(): readonly CalculatorRow[] {
    const plan = this.planValue;
    if (!plan) return [];
    const rows: CalculatorRow[] = [];

    for (const step of plan.steps) {
      rows.push({
        kind: 'step',
        id: step.recipe.outputs[0]?.id ?? step.recipe.id,
        recipeId: step.recipe.id,
        crafts: step.crafts,
        outputs: step.outputs.map((output) => ({ id: output.id, count: output.count })),
      });
    }
    for (const [id, count] of sortedEntries(plan.base)) {
      rows.push({ kind: 'base', id, count });
    }
    for (const [id, count] of sortedEntries(plan.missing)) {
      rows.push({ kind: 'missing', id, count });
    }
    for (const [id, count] of sortedEntries(plan.leftovers)) {
      rows.push({ kind: 'leftover', id, count });
    }
    for (const unresolved of plan.unresolved) {
      rows.push({ kind: 'unresolved', id: unresolved.id, reason: unresolved.reason });
    }
    return rows;
  }

  /** Drop listeners; further changes throw. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.events.dispose();
  }

  // ------------------------------------------------------------------ internals

  /** Insert or add to a target; returns `true` when the list changed. */
  private upsertTarget(id: string, count: number): boolean {
    const amount = Math.max(1, Math.floor(count));
    const index = this.targetList.findIndex((target) => target.id === id);
    if (index >= 0) {
      this.targetList[index] = { id, count: this.targetList[index].count + amount };
      return true;
    }
    this.targetList.push({ id, count: amount });
    return true;
  }

  /** A plan computed for older inputs is meaningless: drop it, then notify. */
  private invalidate(reason: CalculatorChangeReason): void {
    this.planValue = null;
    this.emit(reason);
  }

  private emit(reason: CalculatorChangeReason): void {
    this.events.emit('changed', {
      reason,
      targets: this.targets,
      hasPlan: this.planValue !== null,
    });
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('CalculatorModel has been disposed');
  }
}

/** `Map` entries sorted by key, for deterministic rendering. */
function sortedEntries(map: ReadonlyMap<string, number>): [string, number][] {
  return [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
