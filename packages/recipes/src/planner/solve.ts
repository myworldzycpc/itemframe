/**
 * Deterministic resource-constrained crafting solver.
 *
 * The model is a worklist over "requests": each request asks for N units of one
 * item, consumes stock first, then reusable leftovers, and only then expands a
 * recipe. Expansion is depth- and node-bounded so a hostile recipe graph degrades
 * into `unresolved` entries instead of hanging.
 *
 * Ordering is a real topological sort over the *instances* the solver chose —
 * not a retry loop — because a plan that depends on step order must be provably
 * consistent. Nothing here reads the clock or a random source.
 */

import { tryNormalizeId } from '@itemframe/core';

import { buildRecipeGraph, type RecipeGraph } from '../graph.ts';
import type { Ingredient, Recipe, RecipeIndex } from '../types.ts';
import type {
  ChooseRecipe,
  ItemId,
  Plan,
  PlanItemCount,
  PlanOptions,
  PlanStep,
  PlanUnresolved,
  PlanUnresolvedReason,
  StockAmount,
} from './types.ts';

const DEFAULT_MAX_DEPTH = 128;
const DEFAULT_MAX_NODES = 10_000;

/** Mutable working state of one solve. */
interface SolverState {
  readonly index: RecipeIndex;
  readonly graph: RecipeGraph;
  readonly allowCycles: boolean;
  readonly reuseLeftovers: boolean;
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly chooseRecipe: ChooseRecipe | undefined;
  readonly stock: Map<string, StockAmount>;
  readonly stockUsed: Map<string, number>;
  readonly base: Map<string, number>;
  readonly missing: Map<string, number>;
  readonly leftovers: Map<string, number>;
  readonly warnings: string[];
  readonly warningKeys: Set<string>;
  readonly unresolved: PlanUnresolved[];
  readonly unresolvedKeys: Set<string>;
  readonly steps: MutableStep[];
  readonly stepByRecipe: Map<string, number>;
  readonly path: string[];
  readonly pathSet: Set<string>;
  readonly decisions: Map<string, Recipe | null>;
  /** Component id → false when the component is acyclic. */
  readonly cyclicComponents: ReadonlySet<number>;
  nodes: number;
}

/** Step accumulator; converted to an immutable {@link PlanStep} at the end. */
interface MutableStep {
  readonly recipe: Recipe;
  crafts: number;
  readonly inputs: Map<string, number>;
  readonly outputs: Map<string, number>;
  readonly leftover: Map<string, number>;
}

/**
 * Solve a crafting plan.
 *
 * Deterministic by construction: targets and stock keys are normalised, recipes
 * and options are picked in sorted order, and all output maps are key-sorted.
 */
export function planCrafting(index: RecipeIndex, options: PlanOptions): Plan {
  const state = createState(index, options);
  const targets = normalizeTargets(options.targets);

  for (const target of targets) {
    request(state, target.id, target.count, 0, true);
  }

  const steps = finalizeSteps(state.steps, state.warnings, state.warningKeys);
  return {
    steps,
    base: filterPositive(state.base),
    stockUsed: filterPositive(state.stockUsed),
    leftovers: filterPositive(state.leftovers),
    missing: filterPositive(state.missing),
    unresolved: state.unresolved,
    warnings: state.warnings,
  };
}

function createState(index: RecipeIndex, options: PlanOptions): SolverState {
  const graph = buildRecipeGraph(index);
  const cyclicComponents = new Set<number>();
  for (const cycle of graph.findCycles()) {
    for (const item of cycle) {
      const component = graph.componentOf(item);
      if (component >= 0) cyclicComponents.add(component);
    }
  }
  return {
    index,
    graph,
    allowCycles: options.allowCycles === true,
    reuseLeftovers: options.reuseLeftovers !== false,
    maxDepth: normalizeLimit(options.maxDepth, DEFAULT_MAX_DEPTH),
    maxNodes: normalizeLimit(options.maxNodes, DEFAULT_MAX_NODES),
    chooseRecipe: options.chooseRecipe,
    stock: normalizeStock(options.stock),
    stockUsed: new Map(),
    base: new Map(),
    missing: new Map(),
    leftovers: new Map(),
    warnings: [],
    warningKeys: new Set(),
    unresolved: [],
    unresolvedKeys: new Set(),
    steps: [],
    stepByRecipe: new Map(),
    path: [],
    pathSet: new Set(),
    decisions: new Map(),
    cyclicComponents,
    nodes: 0,
  };
}

// ---------------------------------------------------------------------------
// the request loop
// ---------------------------------------------------------------------------

function request(
  state: SolverState,
  item: ItemId,
  count: number,
  depth: number,
  isTarget: boolean,
): void {
  if (count <= 0) return;
  const requested = count;
  let remaining = count;

  // 1. Stock first, as specified: owning the item always beats crafting it.
  const stockAmount = state.stock.get(item);
  if (stockAmount === 'infinite') {
    addCount(state.stockUsed, item, requested);
    return;
  }
  if (typeof stockAmount === 'number' && stockAmount > 0) {
    const take = Math.min(stockAmount, remaining);
    state.stock.set(item, stockAmount - take);
    addCount(state.stockUsed, item, take);
    remaining -= take;
  }

  // 2. Leftovers from earlier over-production (rounded-up crafts).
  let leftoverTaken = 0;
  if (remaining > 0 && state.reuseLeftovers) {
    const pooled = state.leftovers.get(item) ?? 0;
    if (pooled > 0) {
      const take = Math.min(pooled, remaining);
      if (pooled - take > 0) state.leftovers.set(item, pooled - take);
      else state.leftovers.delete(item);
      leftoverTaken = take;
      remaining -= take;
    }
  }
  if (remaining <= 0) return;

  const candidates = usableRecipes(state, item);
  if (candidates.length === 0) {
    accountLeaf(state, item, requested, leftoverTaken, remaining);
    if (isTarget) {
      addUnresolved(state, item, 'no-recipe', 'no recipe produces this item');
    }
    return;
  }

  // 3. Cycle handling: prefer recipes outside the item's own SCC; if every
  //    recipe loops back, treat the item as a material the user must obtain.
  //    Only a *target* in that situation is reported as unresolved; intermediate
  //    items quietly become base materials instead of polluting the plan.
  const viable = state.allowCycles ? candidates : withoutCyclicRecipes(state, item, candidates);
  if (viable.length === 0) {
    accountLeaf(state, item, requested, leftoverTaken, remaining);
    if (isTarget) {
      addUnresolved(state, item, 'cycle', 'all recipes for this item depend on the same cycle');
      pushWarning(state, `cycle blocks ${item}; treated as a base material`);
    }
    return;
  }

  if (state.pathSet.has(item)) {
    accountLeaf(state, item, requested, leftoverTaken, remaining);
    addUnresolved(state, item, 'cycle', 'recipe re-entered the current dependency chain');
    pushWarning(state, `cycle encountered while resolving ${item}`);
    return;
  }

  if (state.nodes >= state.maxNodes) {
    accountLeaf(state, item, requested, leftoverTaken, remaining);
    addUnresolved(state, item, 'budget', `node budget ${state.maxNodes} exhausted`);
    pushWarning(state, `node budget exhausted while resolving ${item}`);
    return;
  }
  state.nodes += 1;

  if (depth > state.maxDepth) {
    accountLeaf(state, item, requested, leftoverTaken, remaining);
    addUnresolved(state, item, 'depth', `depth limit ${state.maxDepth} exceeded`);
    pushWarning(state, `depth limit exceeded while resolving ${item}`);
    return;
  }

  const recipe = choose(state, item, viable);
  if (!recipe) {
    accountLeaf(state, item, requested, leftoverTaken, remaining);
    if (isTarget) addUnresolved(state, item, 'blocked', 'recipe selection declined to craft');
    return;
  }

  const primary = recipe.outputs.find(
    (output) => output.id === item && guaranteed(output.chance),
  );
  if (!primary || primary.count < 1) {
    accountLeaf(state, item, requested, leftoverTaken, remaining);
    if (isTarget) addUnresolved(state, item, 'blocked', 'chosen recipe does not guarantee the item');
    return;
  }

  const perCraft = Math.max(1, Math.floor(primary.count));
  const crafts = Math.ceil(remaining / perCraft);
  const produced = crafts * perCraft;
  const over = produced - remaining;

  const step = getOrCreateStep(state, recipe);
  step.crafts += crafts;
  for (const output of recipe.outputs) {
    if (!guaranteed(output.chance)) continue;
    addCount(step.outputs, output.id, output.count * crafts);
    if (output.id !== item) {
      // Additional deterministic outputs are real production: credit them too.
      addCount(step.leftover, output.id, output.count * crafts);
      addCount(state.leftovers, output.id, output.count * crafts);
    }
  }
  if (recipe.byproducts) {
    for (const byproduct of recipe.byproducts) {
      if (!guaranteed(byproduct.chance)) {
        pushWarning(
          state,
          `probabilistic byproduct ${byproduct.id} of ${recipe.id} ignored (chance ${byproduct.chance})`,
        );
        continue;
      }
      addCount(step.outputs, byproduct.id, byproduct.count * crafts);
      addCount(step.leftover, byproduct.id, byproduct.count * crafts);
      addCount(state.leftovers, byproduct.id, byproduct.count * crafts);
    }
  }
  if (over > 0) {
    addCount(step.leftover, item, over);
    addCount(state.leftovers, item, over);
  }

  state.path.push(item);
  state.pathSet.add(item);
  try {
    for (const ingredient of recipe.ingredients) {
      const amount = Math.max(1, Math.floor(ingredient.count)) * crafts;
      const option = pickIngredientOption(state, ingredient);
      if (!option) {
        const description = describeIngredient(ingredient);
        addCount(state.base, description, amount);
        addCount(state.missing, description, amount);
        addUnresolved(state, description, 'no-recipe', 'ingredient has no resolvable option');
        continue;
      }
      addCount(step.inputs, option, amount);
      request(state, option, amount, depth + 1, false);
    }
  } finally {
    state.path.pop();
    state.pathSet.delete(item);
  }
}

/**
 * Record a request that could not be expanded: it becomes a base material.
 *
 * `base` is gross (before stock) so `missing = base - stockUsed` stays true; the
 * units already covered by leftovers were produced earlier and must not be
 * counted twice.
 */
function accountLeaf(
  state: SolverState,
  item: ItemId,
  requested: number,
  leftoverTaken: number,
  remaining: number,
): void {
  addCount(state.base, item, requested - leftoverTaken);
  addCount(state.missing, item, remaining);
}

// ---------------------------------------------------------------------------
// recipe selection
// ---------------------------------------------------------------------------

/**
 * Recipes that guarantee `item` as a direct output, sorted by id.
 *
 * Recipes that only produce the item as a byproduct cannot be used as the
 * "recipe for" the item (the primary output drives the craft count).
 */
function usableRecipes(state: SolverState, item: ItemId): Recipe[] {
  const recipes = state.index.byOutput.get(item);
  if (!recipes) return [];
  const usable: Recipe[] = [];
  for (const recipe of recipes) {
    if (recipe.outputs.some((output) => output.id === item && guaranteed(output.chance))) {
      usable.push(recipe);
    }
  }
  return usable.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Drop recipes that consume an item from the same strongly connected component. */
function withoutCyclicRecipes(
  state: SolverState,
  item: ItemId,
  recipes: readonly Recipe[],
): Recipe[] {
  const component = state.graph.componentOf(item);
  if (component < 0 || !state.cyclicComponents.has(component)) return [...recipes];
  return recipes.filter((recipe) => !recipeTouchesComponent(state, recipe, component));
}

/** True when any input of the recipe belongs to the given SCC. */
function recipeTouchesComponent(
  state: SolverState,
  recipe: Recipe,
  component: number,
): boolean {
  for (const ingredient of recipe.ingredients) {
    for (const option of expandOptions(state, ingredient)) {
      if (state.graph.componentOf(option) === component) return true;
    }
  }
  return false;
}

/** True when every recipe for the item only works by going around its own SCC. */
function hasCyclicOnlyRecipes(state: SolverState, item: ItemId): boolean {
  const component = state.graph.componentOf(item);
  if (component < 0 || !state.cyclicComponents.has(component)) return false;
  const recipes = usableRecipes(state, item);
  if (recipes.length === 0) return false;
  return recipes.every((recipe) => recipeTouchesComponent(state, recipe, component));
}

function choose(state: SolverState, item: ItemId, candidates: readonly Recipe[]): Recipe | null {
  const cached = state.decisions.get(item);
  if (cached !== undefined) return cached;

  let selected: Recipe | null = null;
  if (state.chooseRecipe) {
    const result = state.chooseRecipe(item, candidates);
    if (result === null) {
      pushWarning(state, `chooseRecipe opted out of crafting ${item}`);
      selected = null;
    } else if (result !== undefined) {
      if (candidates.includes(result)) {
        selected = result;
      } else {
        pushWarning(state, `chooseRecipe returned a recipe that does not produce ${item}`);
        selected = defaultChoose(state, candidates);
      }
    } else {
      selected = defaultChoose(state, candidates);
    }
  } else {
    selected = defaultChoose(state, candidates);
  }
  state.decisions.set(item, selected);
  return selected;
}

/**
 * Deterministic default: fewest unresolved inputs, then fewest base materials,
 * then lowest recipe id.
 */
function defaultChoose(state: SolverState, candidates: readonly Recipe[]): Recipe | null {
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestUnresolved = Number.POSITIVE_INFINITY;
  let bestBase = Number.POSITIVE_INFINITY;
  for (const recipe of candidates) {
    let unresolved = 0;
    let base = 0;
    for (const ingredient of recipe.ingredients) {
      const options = expandOptions(state, ingredient);
      let satisfied = 0;
      for (const option of options) if (isObtainable(state, option)) satisfied += 1;
      if (satisfied === 0) unresolved += 1;
      base += options.length - satisfied;
    }
    if (
      unresolved < bestUnresolved ||
      (unresolved === bestUnresolved && base < bestBase) ||
      (unresolved === bestUnresolved && base === bestBase && recipe.id < best.id)
    ) {
      best = recipe;
      bestUnresolved = unresolved;
      bestBase = base;
    }
  }
  return best;
}

function isObtainable(state: SolverState, item: ItemId): boolean {
  const stock = state.stock.get(item);
  if (stock === 'infinite' || (typeof stock === 'number' && stock > 0)) return true;
  if (state.reuseLeftovers && (state.leftovers.get(item) ?? 0) > 0) return true;
  const recipes = usableRecipes(state, item);
  if (recipes.length === 0) return false;
  // A cyclic item whose every recipe loops through the same SCC cannot actually
  // be produced, so scoring it as "satisfied input" would mis-rank recipes.
  return !hasCyclicOnlyRecipes(state, item);
}

/**
 * Resolve one ingredient to a concrete item id.
 *
 * Tag members are expanded in declaration order; a stocked or leftover-covered
 * option wins over a bare one so plans prefer items the user already has.
 */
function pickIngredientOption(state: SolverState, ingredient: Ingredient): string | null {
  const candidates = expandOptions(state, ingredient);
  if (candidates.length === 0) return null;
  if (!state.reuseLeftovers) return candidates[0];
  let best = candidates[0];
  let bestScore = scoreOption(state, best);
  for (const candidate of candidates.slice(1)) {
    const score = scoreOption(state, candidate);
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

function scoreOption(state: SolverState, item: ItemId): number {
  const stock = state.stock.get(item);
  if (stock === 'infinite' || (typeof stock === 'number' && stock > 0)) return 0;
  if ((state.leftovers.get(item) ?? 0) > 0) return 1;
  return 2;
}

function expandOptions(state: SolverState, ingredient: Ingredient): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const option of ingredient.options) {
    if (option.startsWith('#')) {
      for (const member of state.index.tags.get(option.slice(1)) ?? []) {
        if (seen.has(member)) continue;
        seen.add(member);
        result.push(member);
      }
    } else {
      const id = tryNormalizeId(option) ?? option;
      if (seen.has(id)) continue;
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// steps
// ---------------------------------------------------------------------------

function getOrCreateStep(state: SolverState, recipe: Recipe): MutableStep {
  const existing = state.stepByRecipe.get(recipe.id);
  if (existing !== undefined) return state.steps[existing];
  const step: MutableStep = {
    recipe,
    crafts: 0,
    inputs: new Map(),
    outputs: new Map(),
    leftover: new Map(),
  };
  state.stepByRecipe.set(recipe.id, state.steps.length);
  state.steps.push(step);
  return step;
}

/**
 * Order steps so producers run before consumers, then freeze them.
 *
 * Kahn's algorithm over the chosen instances; ready steps are emitted in
 * creation order, which keeps the plan stable while still respecting every
 * `input → producing step` edge. A step-level cycle is impossible for acyclic
 * item graphs but leftovers could in theory create one, so the remainder is
 * appended with a warning instead of failing the whole plan.
 */
function finalizeSteps(
  steps: readonly MutableStep[],
  warnings: string[],
  warningKeys: Set<string>,
): PlanStep[] {
  const producerByItem = new Map<string, number>();
  for (let index = 0; index < steps.length; index += 1) {
    for (const item of steps[index].outputs.keys()) {
      if (!producerByItem.has(item)) producerByItem.set(item, index);
    }
  }

  const consumers: number[][] = steps.map(() => []);
  const indegree = new Array<number>(steps.length).fill(0);
  for (let index = 0; index < steps.length; index += 1) {
    const seenProducers = new Set<number>();
    for (const item of steps[index].inputs.keys()) {
      const producer = producerByItem.get(item);
      if (producer === undefined || producer === index) continue;
      if (seenProducers.has(producer)) continue;
      seenProducers.add(producer);
      consumers[producer].push(index);
      indegree[index] += 1;
    }
  }

  const ready: number[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    if (indegree[index] === 0) ready.push(index);
  }
  const ordered: number[] = [];
  while (ready.length > 0) {
    const index = ready.shift() as number;
    ordered.push(index);
    for (const consumer of consumers[index]) {
      indegree[consumer] -= 1;
      if (indegree[consumer] === 0) insertSortedNumber(ready, consumer);
    }
  }
  if (ordered.length !== steps.length) {
    for (let index = 0; index < steps.length; index += 1) {
      if (!ordered.includes(index)) ordered.push(index);
    }
    const key = 'step-order';
    if (!warningKeys.has(key)) {
      warningKeys.add(key);
      warnings.push('step dependencies contained a cycle; plan order may be inconsistent');
    }
  }

  return ordered.map((index) => {
    const step = steps[index];
    return {
      recipe: step.recipe,
      crafts: step.crafts,
      inputs: toCountList(step.inputs),
      outputs: toCountList(step.outputs),
      leftover: toCountList(step.leftover),
    };
  });
}

function toCountList(map: ReadonlyMap<string, number>): PlanItemCount[] {
  const list: PlanItemCount[] = [];
  for (const key of [...map.keys()].sort()) {
    const count = map.get(key) ?? 0;
    if (count > 0) list.push({ id: key, count });
  }
  return list;
}

function insertSortedNumber(list: number[], value: number): void {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle] < value) low = middle + 1;
    else high = middle;
  }
  list.splice(low, 0, value);
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** A `chance` output only counts when it is guaranteed. */
function guaranteed(chance: number | undefined): boolean {
  return chance === undefined || chance >= 1;
}

function accountUnresolvedKey(id: string, reason: PlanUnresolvedReason): string {
  return `${id}\u0000${reason}`;
}

function addUnresolved(
  state: SolverState,
  id: ItemId,
  reason: PlanUnresolvedReason,
  detail: string,
): void {
  const key = accountUnresolvedKey(id, reason);
  if (state.unresolvedKeys.has(key)) return;
  state.unresolvedKeys.add(key);
  state.unresolved.push({ id, reason, detail });
}

function pushWarning(state: SolverState, message: string): void {
  if (state.warningKeys.has(message)) return;
  state.warningKeys.add(message);
  state.warnings.push(message);
}

function addCount(map: Map<string, number>, key: string, count: number): void {
  if (count <= 0) return;
  map.set(key, (map.get(key) ?? 0) + count);
}

function normalizeTargets(targets: readonly { id: string; count: number }[] | undefined): {
  id: string;
  count: number;
}[] {
  const merged = new Map<string, number>();
  for (const target of targets ?? []) {
    if (!target || typeof target.id !== 'string') continue;
    const id = tryNormalizeId(target.id) ?? target.id;
    if (id.length === 0) continue;
    const count = Math.floor(target.count);
    if (!Number.isFinite(count) || count <= 0) continue;
    merged.set(id, (merged.get(id) ?? 0) + count);
  }
  return [...merged.keys()].sort().map((id) => ({ id, count: merged.get(id) as number }));
}

function normalizeStock(
  stock: PlanOptions['stock'],
): Map<string, StockAmount> {
  const result = new Map<string, StockAmount>();
  if (!stock) return result;
  const entries: Iterable<[string, StockAmount]> =
    stock instanceof Map
      ? stock.entries()
      : Object.entries(stock as Readonly<Record<string, StockAmount>>);
  for (const [rawId, amount] of entries) {
    const id = tryNormalizeId(rawId) ?? rawId;
    if (amount === 'infinite') {
      result.set(id, 'infinite');
      continue;
    }
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) continue;
    result.set(id, Math.floor(amount));
  }
  return result;
}

function normalizeLimit(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

function filterPositive(map: ReadonlyMap<string, number>): ReadonlyMap<string, number> {
  const result = new Map<string, number>();
  for (const key of [...map.keys()].sort()) {
    const count = map.get(key) ?? 0;
    if (count > 0) result.set(key, count);
  }
  return result;
}

function describeIngredient(ingredient: Ingredient): string {
  return ingredient.options.length === 1 ? ingredient.options[0] : ingredient.options.join(' | ');
}
