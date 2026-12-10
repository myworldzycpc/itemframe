/**
 * Pack data → {@link RecipeIndex}.
 *
 * Building is a boundary operation: it is the only place where untrusted JSON is
 * parsed, ids are canonicalised and tags are expanded. Everything downstream
 * (matching, placement, graph, planner) can then assume a consistent index.
 *
 * The index is treated as immutable. {@link applyRecipePatches} creates a new one
 * from a recipe list, which is why the constructor is factored out here.
 */

import { MAX_TAG_DEPTH, normalizeTag, tryNormalizeId } from '@itemframe/core';

import { parseRecipe } from './parse.ts';
import type { RecipePackData, RawTagMap } from './index-format.ts';
import type { Recipe, RecipeIndex, RecipeIndexOptions, TagMap } from './types.ts';

/** Schema version written by this package. */
export const RECIPE_INDEX_SCHEMA = 1;

/** Kinds that exist without producing an item; never dropped as "outputless". */
const OUTPUTLESS_KINDS = new Set<Recipe['kind']>(['special', 'smithing_trim']);

/** Diagnostic sink shared by the builders. */
export type IndexDiagnosticHandler = (error: { id: string; message: string }) => void;

/**
 * Derive the stable recipe id from a file path.
 *
 * Accepted spellings (all resolve to `minecraft:oak_planks`):
 * `recipe/oak_planks.json`, `data/minecraft/recipe/oak_planks.json`,
 * `oak_planks.json`. A leading path segment becomes the namespace
 * (`mymod/recipe/thing.json` → `mymod:thing`).
 *
 * Returns `null` when the remaining path is not a valid resource location.
 */
export function deriveRecipeId(path: string): string | null {
  if (typeof path !== 'string') return null;
  let normalized = path.trim().replace(/\\/g, '/');
  if (normalized.endsWith('.json')) normalized = normalized.slice(0, -'.json'.length);
  if (normalized.length === 0) return null;

  let namespace: string | null = null;
  const colon = normalized.indexOf(':');
  if (colon >= 0) {
    namespace = normalized.slice(0, colon);
    normalized = normalized.slice(colon + 1);
  }

  const segments = normalized.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) return null;

  const recipeMarker = segments.findIndex(
    (segment) => segment === 'recipe' || segment === 'recipes',
  );
  let pathOnly: string;
  if (recipeMarker >= 0) {
    const before = segments.slice(0, recipeMarker);
    pathOnly = segments.slice(recipeMarker + 1).join('/');
    if (namespace === null) {
      if (before.length === 1 && before[0] !== 'data') namespace = before[0];
      else if (before.length >= 2 && before[0] === 'data') namespace = before[1];
    }
  } else if (segments[0] === 'data' && segments.length >= 3 && namespace === null) {
    namespace = segments[1];
    pathOnly = segments.slice(2).join('/');
  } else {
    pathOnly = segments.join('/');
  }
  if (!pathOnly) return null;
  return tryNormalizeId(namespace ? `${namespace}:${pathOnly}` : pathOnly);
}

/**
 * Expand raw tag declarations transitively.
 *
 * Cycles (a tag may reference itself through other tags) are cut and reported
 * through `onError`; the offending reference is simply ignored. Members are
 * deduplicated and sorted so the index is byte-identical regardless of the
 * order declarations happened to be loaded in.
 */
export function expandTags(
  rawTags: RawTagMap | undefined,
  onError?: IndexDiagnosticHandler,
): Map<string, readonly string[]> {
  const declarations = new Map<string, readonly string[]>();
  if (rawTags) {
    const keys = Object.keys(rawTags).sort();
    for (const key of keys) {
      const tag = tryNormalizeTag(key);
      if (!tag) {
        onError?.({ id: key, message: 'invalid tag id' });
        continue;
      }
      const values = rawTags[key] ?? [];
      const entries: string[] = [];
      for (const value of values) {
        if (typeof value !== 'string') continue;
        if (value.startsWith('#')) {
          const nested = tryNormalizeTag(value);
          if (nested) entries.push(`#${nested}`);
          else onError?.({ id: key, message: `invalid nested tag reference "${value}"` });
          continue;
        }
        const item = tryNormalizeId(value);
        if (item) entries.push(item);
        else onError?.({ id: key, message: `invalid item id "${value}"` });
      }
      declarations.set(tag, entries);
    }
  }

  const cache = new Map<string, readonly string[]>();
  const stack: string[] = [];

  const expand = (tag: string): readonly string[] => {
    const cached = cache.get(tag);
    if (cached) return cached;
    if (stack.includes(tag)) {
      onError?.({ id: `#${tag}`, message: 'tag cycle detected; cyclic reference ignored' });
      return [];
    }
    const entries = declarations.get(tag);
    if (!entries) return []; // referenced but undeclared: expand to nothing
    if (stack.length >= MAX_TAG_DEPTH) {
      onError?.({ id: `#${tag}`, message: `tag nesting exceeds ${MAX_TAG_DEPTH} levels` });
      return [];
    }
    stack.push(tag);
    const members = new Set<string>();
    for (const entry of entries) {
      if (entry.startsWith('#')) {
        for (const member of expand(entry.slice(1))) members.add(member);
      } else {
        members.add(entry);
      }
    }
    stack.pop();
    const expanded = [...members].sort();
    cache.set(tag, expanded);
    return expanded;
  };

  const result = new Map<string, readonly string[]>();
  for (const tag of [...declarations.keys()].sort()) {
    result.set(tag, expand(tag));
  }
  return result;
}

/**
 * Build a {@link RecipeIndex} from already-normalised recipes.
 *
 * Exposed separately because patching needs to rebuild the derived maps without
 * re-parsing JSON. The recipes are kept in the given order.
 */
export function createRecipeIndex(
  recipes: readonly Recipe[],
  tags: TagMap,
  schema: number = RECIPE_INDEX_SCHEMA,
): RecipeIndex {
  const byOutput = new Map<string, Recipe[]>();
  const byStation = new Map<string, Recipe[]>();
  for (const recipe of recipes) {
    for (const output of recipe.outputs) {
      appendToMap(byOutput, output.id, recipe);
    }
    // Byproducts are real products: the planner credits them and the recipe
    // book must be able to find the recipe from them too.
    if (recipe.byproducts) {
      for (const output of recipe.byproducts) appendToMap(byOutput, output.id, recipe);
    }
    appendToMap(byStation, recipe.station, recipe);
  }

  const items = new Set<string>();
  for (const recipe of recipes) {
    for (const output of recipe.outputs) items.add(output.id);
    if (recipe.byproducts) for (const output of recipe.byproducts) items.add(output.id);
    addIngredientItems(items, recipe.ingredients);
    if (recipe.catalysts) addIngredientItems(items, recipe.catalysts);
  }
  for (const members of tags.values()) {
    for (const member of members) items.add(member);
  }

  return {
    schema,
    recipes,
    byOutput: sortedMap(byOutput),
    byStation: sortedMap(byStation),
    tags,
    items: new Set([...items].sort()),
  };
}

/**
 * Build a recipe index from raw pack data.
 *
 * The optional `options` argument wins over `data.options` when both are given.
 * Recipe paths are sorted before parsing so the result does not depend on
 * filesystem enumeration order.
 */
export function buildRecipeIndex(
  data: RecipePackData,
  options?: RecipeIndexOptions,
): RecipeIndex {
  const effective: RecipeIndexOptions = { ...data.options, ...options };
  const onError = effective.onError;
  const tags = expandTags(data.tags, onError);

  const schema =
    typeof data.schema === 'number' && Number.isFinite(data.schema) && data.schema >= 0
      ? data.schema
      : RECIPE_INDEX_SCHEMA;

  const recipes: Recipe[] = [];
  for (const path of Object.keys(data.recipes ?? {}).sort()) {
    const raw = data.recipes[path];
    const id = deriveRecipeId(path);
    if (!id) {
      onError?.({ id: path, message: 'cannot derive a recipe id from the file path' });
      continue;
    }
    const recipe = parseRecipe(raw, { id, source: path, strict: effective.strict });
    if (!recipe) {
      onError?.({ id, message: 'unsupported or malformed recipe' });
      continue;
    }
    if (!shouldKeepRecipe(recipe, effective)) continue;
    recipes.push(recipe);
  }

  return createRecipeIndex(recipes, tags, schema);
}

/** Whether a parsed recipe is useful enough to live in the index. */
function shouldKeepRecipe(recipe: Recipe, options: RecipeIndexOptions): boolean {
  if (options.keepOutputless) return true;
  if (recipe.outputs.length > 0) return true;
  if ((recipe.byproducts?.length ?? 0) > 0) return true;
  // Special/trim recipes are descriptors: they have no item product but the UI
  // and pack tooling still need them.
  return OUTPUTLESS_KINDS.has(recipe.kind);
}

function tryNormalizeTag(value: string): string | null {
  try {
    return normalizeTag(value);
  } catch {
    return null;
  }
}

function addIngredientItems(target: Set<string>, ingredients: readonly Recipe['ingredients'][number][]): void {
  for (const ingredient of ingredients) {
    for (const option of ingredient.options) {
      if (!option.startsWith('#')) target.add(option);
    }
  }
}

function appendToMap<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function sortedMap<T>(map: Map<string, T[]>): ReadonlyMap<string, T[]> {
  const sorted = new Map<string, T[]>();
  for (const key of [...map.keys()].sort()) sorted.set(key, map.get(key) as T[]);
  return sorted;
}
