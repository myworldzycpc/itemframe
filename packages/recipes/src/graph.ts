/**
 * Item dependency graph over a recipe index.
 *
 * Nodes are item ids, an edge `A → B` means "a recipe for A may consume B"
 * (tags expand to their members, multi-option ingredients to every alternative).
 * The graph is the shared foundation for cycle detection, recipe-unlock
 * reachability and the planner's deterministic ordering.
 *
 * All traversals sort ids before walking, so the same index always produces the
 * same components, cycles and orders. Tarjan is iterative: recipe graphs in real
 * mod packs can be thousands of items deep and recursive DFS would blow the
 * stack.
 */

import { ItemFrameError } from '@itemframe/core';

import type { Ingredient, Recipe, RecipeIndex, TagMap } from './types.ts';

/** How an item can be obtained from a pack's perspective. */
export type ItemClass = 'craftable' | 'no-recipe' | 'cycle' | 'unobtainable';

/** Read-only dependency graph built once per index. */
export interface RecipeGraph {
  /** Every item id mentioned by the index, sorted. */
  readonly nodes: readonly string[];
  /** Item → items that a recipe for it may consume. */
  readonly edges: ReadonlyMap<string, readonly string[]>;
  /** Dependencies of one item (empty when unknown). */
  dependenciesOf(item: string): readonly string[];
  /** Items whose recipes may consume `item` (empty when none). */
  dependentsOf(item: string): readonly string[];
  /** All strongly connected components, sorted deterministically. */
  stronglyConnectedComponents(): readonly (readonly string[])[];
  /** Component index of an item (Tarjan order), or `-1` when unknown. */
  componentOf(item: string): number;
  /** One entry per nontrivial component / self-dependency, members sorted. */
  findCycles(): readonly (readonly string[])[];
  /** True when the item depends on itself directly or transitively. */
  isCyclic(item: string): boolean;
  /**
   * Dependency-first order of `items` (defaults to every node) via Kahn's
   * algorithm. Throws `recipe/cycle` for nodes that can never become ready.
   */
  topologicalOrder(items?: Iterable<string>): readonly string[];
  /**
   * Items obtainable by crafting, starting from `seedItems` (which are assumed
   * to be obtainable already). Breadth-first over satisfiable recipes.
   */
  reachableFrom(seedItems: Iterable<string>): ReadonlySet<string>;
  /** Classify how (or whether) an item can be obtained. */
  classify(item: string): ItemClass;
}

/** Build the item dependency graph for an index. */
export function buildRecipeGraph(index: RecipeIndex): RecipeGraph {
  const nodeSet = new Set<string>(index.items);
  for (const recipe of index.recipes) {
    for (const output of recipe.outputs) nodeSet.add(output.id);
    if (recipe.byproducts) for (const output of recipe.byproducts) nodeSet.add(output.id);
    for (const ingredient of allInputs(recipe)) {
      for (const option of ingredient.options) {
        if (!option.startsWith('#')) nodeSet.add(option);
      }
    }
  }
  const nodes = [...nodeSet].sort();

  const edges = new Map<string, string[]>();
  for (const node of nodes) edges.set(node, []);
  const dependents = new Map<string, string[]>();
  for (const node of nodes) dependents.set(node, []);

  const addEdge = (from: string, to: string): void => {
    // Self-loops are kept: an item whose recipe consumes itself is a real cycle.
    addToAll(edges, from, to);
    addToAll(dependents, to, from);
  };

  for (const recipe of index.recipes) {
    const products = recipeProducts(recipe);
    if (products.length === 0) continue;
    const dependencies = new Set<string>();
    for (const ingredient of allInputs(recipe)) {
      for (const option of expandOptions(ingredient, index.tags)) dependencies.add(option);
    }
    if (dependencies.size === 0) continue;
    const sorted = [...dependencies].sort();
    for (const product of products) {
      for (const dependency of sorted) addEdge(product, dependency);
    }
  }
  // Deduplicate + sort every adjacency list for deterministic traversal.
  for (const node of nodes) {
    edges.set(node, uniqueSorted(edges.get(node) ?? []));
    dependents.set(node, uniqueSorted(dependents.get(node) ?? []));
  }

  let scc: { components: string[][]; componentOf: Map<string, number> } | null = null;
  const ensureScc = (): { components: string[][]; componentOf: Map<string, number> } => {
    if (scc) return scc;
    scc = tarjan(nodes, edges);
    return scc;
  };

  let cycleItems: Set<string> | null = null;
  const ensureCycleItems = (): Set<string> => {
    if (cycleItems) return cycleItems;
    const result = new Set<string>();
    const { components } = ensureScc();
    for (let index = 0; index < components.length; index += 1) {
      const component = components[index];
      const isCycle =
        component.length > 1 ||
        (component.length === 1 && (edges.get(component[0]) ?? []).includes(component[0]));
      if (!isCycle) continue;
      for (const item of component) result.add(item);
    }
    cycleItems = result;
    return cycleItems;
  };

  const baseItems = (): string[] =>
    nodes.filter((node) => (index.byOutput.get(node) ?? []).length === 0);

  let craftableFromBase: ReadonlySet<string> | null = null;
  const ensureCraftable = (): ReadonlySet<string> => {
    if (craftableFromBase) return craftableFromBase;
    craftableFromBase = computeReachable(baseItems(), index);
    return craftableFromBase;
  };

  const graph: RecipeGraph = {
    nodes,
    edges,
    dependenciesOf: (item) => edges.get(item) ?? EMPTY,
    dependentsOf: (item) => dependents.get(item) ?? EMPTY,
    stronglyConnectedComponents: () => ensureScc().components,
    componentOf: (item) => ensureScc().componentOf.get(item) ?? -1,
    findCycles: () => {
      const { components } = ensureScc();
      const cycles: string[][] = [];
      for (const component of components) {
        const cyclic =
          component.length > 1 ||
          (component.length === 1 && (edges.get(component[0]) ?? []).includes(component[0]));
        if (cyclic) cycles.push([...component]);
      }
      return cycles.sort(compareStringArrays);
    },
    isCyclic: (item) => ensureCycleItems().has(item),
    topologicalOrder: (items) => topologicalOrder(nodes, edges, items),
    reachableFrom: (seeds) => {
      const seedList = [...new Set(normalizeSeeds(seeds))].sort();
      if (seedList.length === 0) return new Set<string>();
      return computeReachable(seedList, index);
    },
    classify: (item) => {
      if (!nodeSet.has(item)) return 'no-recipe';
      const products = index.byOutput.get(item) ?? [];
      if (products.length === 0) return 'no-recipe';
      if (ensureCraftable().has(item)) return 'craftable';
      if (ensureCycleItems().has(item)) return 'cycle';
      return 'unobtainable';
    },
  };
  return graph;
}

// ---------------------------------------------------------------------------
// traversal
// ---------------------------------------------------------------------------

const EMPTY: readonly string[] = [];

/**
 * Labels via iterative Tarjan.
 *
 * Returns components in deterministic order: members sorted, components sorted
 * by their smallest member. The component index is stable across calls.
 */
function tarjan(
  nodes: readonly string[],
  edges: ReadonlyMap<string, readonly string[]>,
): { components: string[][]; componentOf: Map<string, number> } {
  const indexOf = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const found: string[][] = [];
  let nextIndex = 0;

  for (const root of nodes) {
    if (indexOf.has(root)) continue;
    // Explicit DFS frames instead of recursion: { node, edgeIndex }.
    const frames: { node: string; edgeIndex: number }[] = [{ node: root, edgeIndex: 0 }];
    indexOf.set(root, nextIndex);
    lowLink.set(root, nextIndex);
    nextIndex += 1;
    stack.push(root);
    onStack.add(root);

    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      const adjacency = edges.get(frame.node) ?? EMPTY;
      if (frame.edgeIndex < adjacency.length) {
        const next = adjacency[frame.edgeIndex];
        frame.edgeIndex += 1;
        if (!indexOf.has(next)) {
          indexOf.set(next, nextIndex);
          lowLink.set(next, nextIndex);
          nextIndex += 1;
          stack.push(next);
          onStack.add(next);
          frames.push({ node: next, edgeIndex: 0 });
        } else if (onStack.has(next)) {
          const candidate = indexOf.get(next) as number;
          if (candidate < (lowLink.get(frame.node) as number)) {
            lowLink.set(frame.node, candidate);
          }
        }
        continue;
      }

      frames.pop();
      const nodeLow = lowLink.get(frame.node) as number;
      if (frames.length > 0) {
        const parent = frames[frames.length - 1].node;
        if (nodeLow < (lowLink.get(parent) as number)) lowLink.set(parent, nodeLow);
      }
      if (nodeLow === indexOf.get(frame.node)) {
        const component: string[] = [];
        for (;;) {
          const popped = stack.pop() as string;
          onStack.delete(popped);
          component.push(popped);
          if (popped === frame.node) break;
        }
        component.sort();
        found.push(component);
      }
    }
  }

  found.sort(compareStringArrays);
  const componentOf = new Map<string, number>();
  for (let index = 0; index < found.length; index += 1) {
    for (const item of found[index]) componentOf.set(item, index);
  }
  return { components: found, componentOf };
}

function topologicalOrder(
  nodes: readonly string[],
  edges: ReadonlyMap<string, readonly string[]>,
  requested: Iterable<string> | undefined,
): readonly string[] {
  const selected = requested === undefined ? [...nodes] : [...new Set(requested)];
  const selectedSet = new Set(selected);
  const remaining = new Map<string, number>();
  const dependentsWithin = new Map<string, string[]>();
  for (const node of selected) dependentsWithin.set(node, []);
  for (const node of selected) {
    let count = 0;
    for (const dependency of edges.get(node) ?? EMPTY) {
      if (!selectedSet.has(dependency)) continue;
      count += 1;
      dependentsWithin.get(dependency)?.push(node);
    }
    remaining.set(node, count);
  }
  for (const [node, list] of dependentsWithin) {
    list.sort();
    dependentsWithin.set(node, list);
  }

  const ready: string[] = [];
  for (const node of selected) {
    if ((remaining.get(node) ?? 0) === 0) insertSorted(ready, node);
  }
  const order: string[] = [];
  while (ready.length > 0) {
    const node = ready.shift() as string;
    order.push(node);
    for (const dependent of dependentsWithin.get(node) ?? EMPTY) {
      const count = (remaining.get(dependent) ?? 0) - 1;
      remaining.set(dependent, count);
      if (count === 0) insertSorted(ready, dependent);
    }
  }

  if (order.length !== selected.length) {
    const blocked = selected.filter((node) => !order.includes(node)).sort();
    throw new ItemFrameError(
      'recipe/cycle',
      `Cannot order items: cyclic dependency involving ${blocked.slice(0, 5).join(', ')}`,
      { items: blocked },
    );
  }
  return order;
}

/**
 * Worklist BFS: seed items are obtainable; a recipe unlocks once every input
 * group has at least one obtainable option, then all of its products unlock.
 */
function computeReachable(seeds: readonly string[], index: RecipeIndex): ReadonlySet<string> {
  const known = new Set<string>(seeds);
  const queue: string[] = [...seeds];
  const recipeList = index.recipes;
  /** Per recipe: remaining unsatisfied input groups, and a per-group flag. */
  const groups = recipeList.map((recipe) => recipeInputGroups(recipe));
  const unsatisfied = groups.map((list) => list.length);
  const satisfied = groups.map((list) => new Array<boolean>(list.length).fill(false));
  const byCandidate = new Map<string, { recipe: number; group: number }[]>();
  for (let recipeIndex = 0; recipeIndex < groups.length; recipeIndex += 1) {
    const recipeGroups = groups[recipeIndex];
    for (let groupIndex = 0; groupIndex < recipeGroups.length; groupIndex += 1) {
      const candidates = new Set<string>();
      for (const option of recipeGroups[groupIndex].options) {
        if (option.startsWith('#')) {
          for (const member of index.tags.get(option.slice(1)) ?? []) candidates.add(member);
        } else {
          candidates.add(option);
        }
      }
      for (const candidate of candidates) {
        const list = byCandidate.get(candidate);
        if (list) list.push({ recipe: recipeIndex, group: groupIndex });
        else byCandidate.set(candidate, [{ recipe: recipeIndex, group: groupIndex }]);
      }
    }
  }

  const unlock = (recipeIndex: number): void => {
    const recipe = recipeList[recipeIndex];
    for (const product of recipeProducts(recipe)) {
      if (known.has(product)) continue;
      known.add(product);
      queue.push(product);
    }
  };

  // Recipes with no input groups are immediately craftable.
  for (let recipeIndex = 0; recipeIndex < recipeList.length; recipeIndex += 1) {
    if (unsatisfied[recipeIndex] === 0) unlock(recipeIndex);
  }

  // `queue` doubles as the BFS frontier; an index pointer avoids O(n²) shifts.
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const item = queue[cursor];
    const entries = byCandidate.get(item);
    if (!entries) continue;
    for (const entry of entries) {
      if (satisfied[entry.recipe][entry.group]) continue;
      satisfied[entry.recipe][entry.group] = true;
      unsatisfied[entry.recipe] -= 1;
      if (unsatisfied[entry.recipe] === 0) unlock(entry.recipe);
    }
  }

  return known;
}

/** Every required input of a recipe, catalysts included (they are needed too). */
function allInputs(recipe: Recipe): readonly Ingredient[] {
  if (!recipe.catalysts || recipe.catalysts.length === 0) return recipe.ingredients;
  return [...recipe.ingredients, ...recipe.catalysts];
}

/** Input groups used by {@link computeReachable}; catalysts are requirements. */
function recipeInputGroups(recipe: Recipe): readonly Ingredient[] {
  return allInputs(recipe);
}

function recipeProducts(recipe: Recipe): string[] {
  const products: string[] = [];
  for (const output of recipe.outputs) products.push(output.id);
  if (recipe.byproducts) for (const output of recipe.byproducts) products.push(output.id);
  return products;
}

function expandOptions(ingredient: Ingredient, tags: TagMap): string[] {
  const result: string[] = [];
  for (const option of ingredient.options) {
    if (option.startsWith('#')) {
      for (const member of tags.get(option.slice(1)) ?? []) result.push(member);
    } else {
      result.push(option);
    }
  }
  return result;
}

function normalizeSeeds(seeds: Iterable<string>): string[] {
  const result: string[] = [];
  for (const seed of seeds) if (typeof seed === 'string' && seed.length > 0) result.push(seed);
  return result;
}

// ---------------------------------------------------------------------------
// small utilities
// ---------------------------------------------------------------------------

function addToAll(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function uniqueSorted(values: readonly string[]): string[] {
  const result = [...new Set(values)].sort();
  return result;
}

function compareStringArrays(a: readonly string[], b: readonly string[]): number {
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return a.length - b.length;
}

function insertSorted(list: string[], value: string): void {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle] < value) low = middle + 1;
    else high = middle;
  }
  list.splice(low, 0, value);
}
