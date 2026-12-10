/**
 * Runtime recipe patches.
 *
 * Packs override *files*; patches override *semantics* and are applied on top of
 * an already built index (think a user fixing a broken mod recipe in the UI).
 * They are deliberately ordered and validated: a patch that would leave an
 * unresolvable dependency cycle is rejected instead of corrupting the index.
 *
 * The input index is never mutated: a new index is returned.
 */

import { tryNormalizeId } from '@itemframe/core';

import { buildRecipeGraph } from './graph.ts';
import { createRecipeIndex } from './index-build.ts';
import type { Recipe, RecipeIndex } from './types.ts';

/** One ordered set of recipe overrides. `null` deletes, an object upserts. */
export interface RecipePatch {
  /** Stable patch id, used for ordering, diagnostics and de-duplication. */
  readonly id: string;
  /** Human readable patch name. */
  readonly name: string;
  /** Disabled patches are ignored. */
  readonly enabled: boolean;
  /** Lower priority is applied first; later patches override earlier ones. */
  readonly priority: number;
  /** Recipe id → full recipe to upsert, or `null` to delete it. */
  readonly data: Readonly<Record<string, Recipe | null>>;
}

/** Options for {@link applyRecipePatches}. */
export interface ApplyRecipePatchesOptions {
  /**
   * Reject patches that introduce an item dependency cycle that cannot be
   * resolved by stock or alternative recipes. Defaults to `true`.
   */
  readonly validateCycles?: boolean;
}

/** One rejected/invalid patch entry. */
export interface RecipePatchError {
  /** Id of the patch responsible. */
  readonly patch: string;
  /** Recipe id the entry targeted (empty for patch-level failures). */
  readonly recipe: string;
  /** Human readable reason. */
  readonly message: string;
}

/** Outcome of applying patches. */
export interface RecipePatchResult {
  readonly index: RecipeIndex;
  /** Number of patches that were applied in full or in part. */
  readonly applied: number;
  readonly errors: readonly RecipePatchError[];
  readonly warnings: readonly string[];
}

/**
 * Apply every enabled patch in priority order.
 *
 * Ordering is `(priority asc, id asc, input order)`; later patches win where two
 * patches touch the same recipe. Every applied patch is validated against the
 * previous state, so a single bad patch is skipped while the rest still apply.
 */
export function applyRecipePatches(
  index: RecipeIndex,
  patches: readonly RecipePatch[],
  options: ApplyRecipePatchesOptions = {},
): RecipePatchResult {
  const validateCycles = options.validateCycles !== false;
  const errors: RecipePatchError[] = [];
  const warnings: string[] = [];

  const patchIds = new Map<string, number>();
  for (const patch of patches) {
    if (!patch || typeof patch.id !== 'string') continue;
    patchIds.set(patch.id, (patchIds.get(patch.id) ?? 0) + 1);
  }
  for (const patchId of [...patchIds.keys()].sort()) {
    if ((patchIds.get(patchId) ?? 0) > 1) {
      warnings.push(`duplicate patch id "${patchId}"; patches are applied in priority order`);
    }
  }

  const ordered = patches
    .map((patch, inputOrder) => ({ patch, inputOrder }))
    .filter((entry) => entry.patch && entry.patch.enabled !== false)
    .sort((a, b) => {
      const priorityA = Number.isFinite(a.patch.priority) ? a.patch.priority : 0;
      const priorityB = Number.isFinite(b.patch.priority) ? b.patch.priority : 0;
      if (priorityA !== priorityB) return priorityA - priorityB;
      if (a.patch.id !== b.patch.id) return a.patch.id < b.patch.id ? -1 : 1;
      return a.inputOrder - b.inputOrder;
    });

  let current = new Map<string, Recipe>();
  for (const recipe of index.recipes) current.set(recipe.id, recipe);
  let currentCycleItems = validateCycles ? cycleItemsOf(recipesOf(current), index) : new Set<string>();
  const touchedBy = new Map<string, string>();

  let applied = 0;
  for (const { patch } of ordered) {
    if (!patch || typeof patch.id !== 'string') {
      errors.push({ patch: String(patch?.id ?? ''), recipe: '', message: 'patch has no id' });
      continue;
    }
    const candidate = new Map(current);
    const data = patch.data && typeof patch.data === 'object' ? patch.data : {};
    const patchErrors: RecipePatchError[] = [];
    const pendingTouches: { recipeId: string; warning?: string }[] = [];

    for (const key of Object.keys(data).sort()) {
      const value = data[key];
      const recipeId = tryNormalizeId(key) ?? key;
      if (value === null) {
        if (candidate.delete(recipeId) || candidate.delete(key)) continue;
        warnings.push(`patch "${patch.id}": deletes unknown recipe "${recipeId}"`);
        continue;
      }
      const problem = validatePatchRecipe(key, recipeId, value);
      if (problem) {
        patchErrors.push({ patch: patch.id, recipe: key, message: problem });
        continue;
      }
      const previous = touchedBy.get(recipeId);
      const warning =
        previous !== undefined && previous !== patch.id
          ? `patch "${patch.id}" overrides recipe "${recipeId}" already patched by "${previous}"`
          : undefined;
      pendingTouches.push({ recipeId, warning });
      candidate.set(recipeId, value as Recipe);
    }

    if (candidate.size === 0 && current.size > 0) {
      patchErrors.push({ patch: patch.id, recipe: '', message: 'patch would delete every recipe' });
    }

    if (validateCycles && patchErrors.length === 0) {
      const candidateIndex = createRecipeIndex(recipesOf(candidate), index.tags, index.schema);
      const nextCycleItems = cycleItemsOf(recipesOf(candidate), index, candidateIndex);
      const introduced = [...nextCycleItems].filter((item) => !currentCycleItems.has(item)).sort();
      if (introduced.length > 0) {
        patchErrors.push({
          patch: patch.id,
          recipe: introduced[0],
          message: `patch introduces an unresolvable cycle involving: ${introduced.join(', ')}`,
        });
      } else {
        currentCycleItems = nextCycleItems;
      }
    }

    if (patchErrors.length > 0) {
      errors.push(...patchErrors);
      continue; // reject this patch, keep the previously applied state
    }
    current = candidate;
    for (const touch of pendingTouches) {
      if (touch.warning) warnings.push(touch.warning);
      touchedBy.set(touch.recipeId, patch.id);
    }
    applied += 1;
  }

  return {
    index: createRecipeIndex(recipesOf(current), index.tags, index.schema),
    applied,
    errors,
    warnings,
  };
}

/** Convenience wrapper around {@link applyRecipePatches} for a single patch. */
export function applyRecipePatch(
  index: RecipeIndex,
  patch: RecipePatch,
  options: ApplyRecipePatchesOptions = {},
): RecipePatchResult {
  return applyRecipePatches(index, [patch], options);
}

// ---------------------------------------------------------------------------
// validation helpers
// ---------------------------------------------------------------------------

function validatePatchRecipe(key: string, recipeId: string, value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return 'patch value must be a recipe object or null';
  const recipe = value as Partial<Recipe> & Record<string, unknown>;
  if (typeof recipe.id !== 'string') return 'recipe has no id';
  if (recipe.id !== recipeId) {
    return `recipe id "${recipe.id}" does not match its key "${key}"`;
  }
  if (typeof recipe.kind !== 'string') return 'recipe has no kind';
  if (typeof recipe.station !== 'string') return 'recipe has no station';
  if (!Array.isArray(recipe.ingredients)) return 'recipe.ingredients must be an array';
  if (!Array.isArray(recipe.outputs)) return 'recipe.outputs must be an array';
  for (const ingredient of recipe.ingredients) {
    if (
      !ingredient ||
      !Array.isArray((ingredient as { options?: unknown }).options) ||
      (ingredient as { options?: unknown[] }).options?.length === 0
    ) {
      return 'recipe contains an ingredient without options';
    }
  }
  return null;
}

/**
 * Items that sit in an unresolvable cycle: members of a dependency cycle that
 * cannot be reached from base materials through any alternative recipe.
 */
function cycleItemsOf(
  recipes: readonly Recipe[],
  sourceIndex: RecipeIndex,
  built?: RecipeIndex,
): Set<string> {
  const index = built ?? createRecipeIndex(recipes, sourceIndex.tags, sourceIndex.schema);
  const graph = buildRecipeGraph(index);
  const result = new Set<string>();
  for (const node of graph.nodes) {
    if (graph.classify(node) === 'cycle') result.add(node);
  }
  return result;
}

function recipesOf(map: ReadonlyMap<string, Recipe>): Recipe[] {
  return [...map.values()];
}
