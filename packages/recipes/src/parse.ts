/**
 * Vanilla recipe JSON → {@link Recipe}.
 *
 * A data pack is untrusted input: one broken recipe must not take the index
 * down, so every structural problem is reported by returning `null` instead of
 * throwing. `buildRecipeIndex` turns those `null`s into diagnostics.
 *
 * The parser is intentionally forgiving about *shapes* (string results, `id`
 * instead of `item`, single ingredient instead of an array) because modded packs
 * keep old spellings alive, and strict about *meaning* (a shaped recipe whose
 * layout uses a symbol missing from `key` is not a shaped recipe).
 */

import { isTag, normalizeTag, tryNormalizeId } from '@itemframe/core';

import type { Ingredient, Recipe, RecipeKind, RecipeOutput } from './types.ts';

type JsonRecord = Record<string, unknown>;

/** Workstations implied by vanilla recipe types. */
const STATION = {
  crafting: 'minecraft:crafting_table',
  furnace: 'minecraft:furnace',
  blastFurnace: 'minecraft:blast_furnace',
  smoker: 'minecraft:smoker',
  campfire: 'minecraft:campfire',
  stonecutter: 'minecraft:stonecutter',
  smithing: 'minecraft:smithing_table',
  brewing: 'minecraft:brewing_stand',
} as const;

/** Vanilla `type` path → recipe kind. */
const KIND_BY_TYPE_PATH: Readonly<Record<string, RecipeKind>> = {
  crafting_shaped: 'shaped',
  crafting_shapeless: 'shapeless',
  smelting: 'smelting',
  blasting: 'blasting',
  smoking: 'smoking',
  campfire_cooking: 'campfire_cooking',
  stonecutting: 'stonecutting',
  smithing_transform: 'smithing_transform',
  smithing_trim: 'smithing_trim',
  brewing: 'brewing',
};

/** Station used by each vanilla transformation kind. */
const STATION_BY_KIND: Readonly<Partial<Record<RecipeKind, string>>> = {
  shaped: STATION.crafting,
  shapeless: STATION.crafting,
  special: STATION.crafting,
  smelting: STATION.furnace,
  blasting: STATION.blastFurnace,
  smoking: STATION.smoker,
  campfire_cooking: STATION.campfire,
  stonecutting: STATION.stonecutter,
  smithing_transform: STATION.smithing,
  smithing_trim: STATION.smithing,
  brewing: STATION.brewing,
};

/** Context for {@link parseRecipe}; `id` is normally derived from the file path. */
export interface ParseRecipeContext {
  /** Stable recipe id, e.g. `minecraft:oak_planks`. */
  readonly id: string;
  /** Where the JSON came from, for diagnostics (file path or pack name). */
  readonly source?: string;
  /** Return `null` for unknown recipe types instead of keeping them as `custom`. */
  readonly strict?: boolean;
}

/**
 * Parse one vanilla-style recipe file.
 *
 * Returns `null` when the input cannot be described as a recipe at all
 * (missing/unknown `type` in strict mode, malformed layout, invalid ids).
 * Unknown but well-formed modular recipe types become `custom` recipes that at
 * least carry their generic ingredients and outputs.
 */
export function parseRecipe(json: unknown, context: ParseRecipeContext): Recipe | null {
  const record = asRecord(json);
  if (!record) return null;

  const rawType = asString(record.type);
  const typeId = rawType === null ? null : tryNormalizeId(rawType);
  if (!typeId) return null;
  // `namespace:path` — only the path decides the semantics; the namespace keeps
  // `mymod:crafting_shaped` working even though vanilla spells it `minecraft:`.
  const typePath = typeId.slice(typeId.indexOf(':') + 1);
  const kind = KIND_BY_TYPE_PATH[typePath] ?? classifyUnknown(typePath, record, context.strict);
  if (kind === null) return null;

  const id = tryNormalizeId(context.id) ?? context.id;
  const source = context.source;

  switch (kind) {
    case 'shaped':
      return withSource(parseShaped(record, id, kind), source);
    case 'shapeless':
      return withSource(parseShapeless(record, id, kind), source);
    case 'smelting':
    case 'blasting':
    case 'smoking':
    case 'campfire_cooking':
      return withSource(parseCooking(record, id, kind), source);
    case 'stonecutting':
      return withSource(parseStonecutting(record, id, kind), source);
    case 'smithing_transform':
      return withSource(parseSmithingTransform(record, id, kind), source);
    case 'smithing_trim':
      return withSource(parseSmithingTrim(record, id, kind), source);
    case 'brewing':
      return withSource(parseGeneric(record, id, kind, STATION.brewing), source);
    case 'special':
      return withSource(parseSpecial(record, id, kind), source);
    case 'custom':
      return withSource(parseGeneric(record, id, kind, typeId), source);
    default:
      return null;
  }
}

/** `crafting_special_*` and other declarative crafting descriptors. */
function classifyUnknown(
  typePath: string,
  record: JsonRecord,
  strict: boolean | undefined,
): RecipeKind | null {
  if (typePath.startsWith('crafting_special_') || typePath === 'crafting_decorated_pot') {
    return 'special';
  }
  // `minecraft:crafting_transmute` and modded `crafting_*` recipes without a
  // specialised parser still carry a normal result; keeping them as `custom`
  // preserves them in the index instead of silently dropping real content.
  void record;
  return strict ? null : 'custom';
}

function withSource(recipe: Recipe | null, source: string | undefined): Recipe | null {
  if (!recipe || source === undefined) return recipe;
  return { ...recipe, source };
}

function parseShaped(record: JsonRecord, id: string, kind: 'shaped'): Recipe | null {
  const patternRows = readPattern(record.pattern);
  if (!patternRows) return null;
  const width = Math.max(...patternRows.map((row) => row.length));
  if (width === 0) return null;

  const keyRaw = asRecord(record.key);
  if (!keyRaw) return null;
  const key: Record<string, Ingredient> = {};
  for (const [symbol, raw] of Object.entries(keyRaw)) {
    if (symbol.length === 0) return null;
    const ingredient = normalizeIngredient(raw);
    if (!ingredient) return null;
    key[symbol] = ingredient;
  }

  const layout: (string | null)[][] = [];
  const usage = new Map<string, number>();
  const firstSeen: string[] = [];
  for (const row of patternRows) {
    const padded = row.padEnd(width, ' ');
    const cells: (string | null)[] = [];
    for (const symbol of padded) {
      if (symbol === ' ') {
        cells.push(null);
        continue;
      }
      if (!(symbol in key)) return null; // symbol without ingredient is malformed
      cells.push(symbol);
      if (!usage.has(symbol)) firstSeen.push(symbol);
      usage.set(symbol, (usage.get(symbol) ?? 0) + 1);
    }
    layout.push(cells);
  }
  if (firstSeen.length === 0) return null; // an all-empty layout is not craftable

  const ingredients: Ingredient[] = firstSeen.map((symbol) => {
    const entry = key[symbol];
    return { options: entry.options, count: entry.count * (usage.get(symbol) ?? 0) };
  });

  const outputs = normalizeOutputs(record.result);
  const recipe: Recipe = {
    id,
    station: STATION.crafting,
    kind,
    ingredients,
    outputs,
    layout,
    key,
    mirrorable: typeof record.mirrorable === 'boolean' ? record.mirrorable : true,
  };
  copyDisplayFields(record, recipe);
  copyByproducts(record, recipe);
  return recipe;
}

function parseShapeless(record: JsonRecord, id: string, kind: 'shapeless'): Recipe | null {
  const raw = record.ingredients ?? record.ingredient;
  const ingredients: Ingredient[] = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const ingredient = normalizeIngredient(entry);
      if (!ingredient) return null;
      ingredients.push(ingredient);
    }
  } else {
    const ingredient = normalizeIngredient(raw);
    if (!ingredient) return null;
    ingredients.push(ingredient);
  }
  if (ingredients.length === 0) return null;

  const recipe: Recipe = {
    id,
    station: STATION.crafting,
    kind,
    ingredients,
    outputs: normalizeOutputs(record.result),
  };
  copyDisplayFields(record, recipe);
  copyByproducts(record, recipe);
  return recipe;
}

function parseCooking(
  record: JsonRecord,
  id: string,
  kind: 'smelting' | 'blasting' | 'smoking' | 'campfire_cooking',
): Recipe | null {
  // Cooking `ingredient` may be an alternatives array (vanilla uses it for
  // "smelt any golden tool into nuggets"), so it goes through the same
  // multi-option normaliser as crafting ingredients.
  const ingredient = normalizeIngredient(record.ingredient ?? record.ingredients);
  if (!ingredient) return null;

  const recipe: Recipe = {
    id,
    station: STATION_BY_KIND[kind] ?? STATION.furnace,
    kind,
    ingredients: [ingredient],
    outputs: normalizeOutputs(record.result),
  };
  const duration = firstNumber(record.cookingtime, record.cooking_time, record.time, record.duration);
  if (duration !== undefined) recipe.duration = duration;
  const experience = firstNumber(record.experience, record.xp);
  if (experience !== undefined) recipe.experience = experience;
  copyDisplayFields(record, recipe);
  copyByproducts(record, recipe);
  return recipe;
}

function parseStonecutting(record: JsonRecord, id: string, kind: 'stonecutting'): Recipe | null {
  const ingredient = normalizeIngredient(record.ingredient ?? record.ingredients);
  if (!ingredient) return null;
  const recipe: Recipe = {
    id,
    station: STATION.stonecutter,
    kind,
    ingredients: [ingredient],
    outputs: normalizeOutputs(record.result),
  };
  copyDisplayFields(record, recipe);
  copyByproducts(record, recipe);
  const duration = firstNumber(record.time, record.duration);
  if (duration !== undefined) recipe.duration = duration;
  return recipe;
}

function parseSmithingTransform(
  record: JsonRecord,
  id: string,
  kind: 'smithing_transform',
): Recipe | null {
  const template = normalizeIngredient(record.template);
  const base = normalizeIngredient(record.base);
  const addition = normalizeIngredient(record.addition);
  if (!base && !addition) return null;

  // `base` is both the item being transformed and an enabling item, so it is
  // listed as consumed ingredient *and* as a catalyst: UIs that highlight the
  // equipment slot read `catalysts`, planners that subtract consumed items read
  // `ingredients`. The template is never consumed.
  const ingredients: Ingredient[] = [];
  if (base) ingredients.push(base);
  if (addition) ingredients.push(addition);
  const catalysts: Ingredient[] = [];
  if (template) catalysts.push(template);
  if (base) catalysts.push(base);

  const recipe: Recipe = {
    id,
    station: STATION.smithing,
    kind,
    ingredients,
    catalysts,
    outputs: normalizeOutputs(record.result),
  };
  copyDisplayFields(record, recipe);
  copyByproducts(record, recipe);
  return recipe;
}

function parseSmithingTrim(record: JsonRecord, id: string, kind: 'smithing_trim'): Recipe | null {
  const template = normalizeIngredient(record.template);
  const base = normalizeIngredient(record.base);
  const addition = normalizeIngredient(record.addition);
  if (!template && !base && !addition) return null;

  const ingredients: Ingredient[] = [];
  if (base) ingredients.push(base);
  if (addition) ingredients.push(addition);
  const catalysts: Ingredient[] = [];
  if (template) catalysts.push(template);

  const recipe: Recipe = {
    id,
    station: STATION.smithing,
    kind,
    ingredients,
    catalysts,
    // Trims keep the base item; there is no output, only a cosmetic change.
    outputs: [],
  };
  // `pattern` names the trim pattern (`minecraft:bolt`), which is the closest
  // thing a trim recipe has to a variant `group`.
  const pattern = asString(record.pattern);
  if (pattern) {
    const patternId = tryNormalizeId(pattern);
    if (patternId) recipe.group = patternId;
  }
  copyDisplayFields(record, recipe, { group: false });
  return recipe;
}

function parseSpecial(record: JsonRecord, id: string, kind: 'special'): Recipe {
  const recipe: Recipe = {
    id,
    station: STATION.crafting,
    kind,
    ingredients: [],
    outputs: [],
  };
  copyDisplayFields(record, recipe);
  return recipe;
}

/**
 * Fallback for modular machines: keep whatever ingredients/outputs the JSON
 * declares and use the recipe type as the station id (the best available guess
 * without a mod-specific adapter).
 */
function parseGeneric(
  record: JsonRecord,
  id: string,
  kind: 'custom' | 'brewing',
  station: string,
): Recipe {
  const recipe: Recipe = {
    id,
    station,
    kind,
    ingredients: genericIngredients(record),
    outputs: genericOutputs(record),
  };
  const catalysts = genericIngredients(record, record.catalysts ?? record.catalyst ?? record.tools);
  if (catalysts.length > 0) recipe.catalysts = catalysts;
  const duration = firstNumber(
    record.duration,
    record.time,
    record.cookingtime,
    record.cooking_time,
  );
  if (duration !== undefined) recipe.duration = duration;
  const experience = firstNumber(record.experience, record.xp);
  if (experience !== undefined) recipe.experience = experience;
  copyDisplayFields(record, recipe);
  copyByproducts(record, recipe);
  return recipe;
}

// ---------------------------------------------------------------------------
// ingredient / output normalisation
// ---------------------------------------------------------------------------

/**
 * Normalise one ingredient declaration.
 *
 * Accepts every spelling vanilla and its ecosystem use in practice:
 * `"ns:item"`, `"#ns:tag"`, `{"item": ...}`, `{"id": ...}`, `{"tag": ...}`,
 * arrays of those (multi-option) and an optional positive `count`.
 * Returns `null` when nothing usable remains.
 */
export function normalizeIngredient(value: unknown): Ingredient | null {
  const options: string[] = [];
  const counts: number[] = [];
  if (!collectIngredient(value, options, counts, 0)) return null;
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const option of options) {
    if (seen.has(option)) continue;
    seen.add(option);
    unique.push(option);
  }
  if (unique.length === 0) return null;
  const count = counts.length > 0 ? Math.max(...counts) : 1;
  return { options: unique, count: count > 0 ? count : 1 };
}

function collectIngredient(
  value: unknown,
  options: string[],
  counts: number[],
  depth: number,
): boolean {
  if (depth > 8) return false; // guard against pathological nested JSON
  if (typeof value === 'string') {
    const option = optionFromString(value);
    if (!option) return false;
    options.push(option);
    return true;
  }
  if (Array.isArray(value)) {
    let any = false;
    for (const entry of value) {
      if (collectIngredient(entry, options, counts, depth + 1)) any = true;
    }
    return any;
  }
  const record = asRecord(value);
  if (!record) return false;

  let any = false;
  const count = positiveInteger(record.count);
  if (count !== undefined) counts.push(count);

  if (Array.isArray(record.tag)) {
    for (const entry of record.tag) {
      if (typeof entry === 'string') {
        const option = tagOption(entry);
        if (option) {
          options.push(option);
          any = true;
        }
      }
    }
  } else if (typeof record.tag === 'string') {
    const option = tagOption(record.tag);
    if (option) {
      options.push(option);
      any = true;
    }
  }
  for (const field of ['item', 'id'] as const) {
    const raw = record[field];
    if (Array.isArray(raw)) {
      for (const entry of raw) {
        if (typeof entry === 'string') {
          const item = tryNormalizeId(entry);
          if (item) {
            options.push(item);
            any = true;
          }
        }
      }
    } else if (typeof raw === 'string') {
      // `id` is also the tag field on some modded ingredients; if the string
      // starts with `#`, treat it as a tag reference rather than an item id.
      const option = optionFromString(raw);
      if (option) {
        options.push(option);
        any = true;
      }
    }
  }
  return any;
}

function optionFromString(value: string): string | null {
  if (isTag(value)) return tagOption(value);
  return tryNormalizeId(value);
}

function tagOption(value: string): string | null {
  try {
    return `#${normalizeTag(value)}`;
  } catch {
    return null;
  }
}

/**
 * Normalise a result/output declaration.
 *
 * Accepts `"ns:item"` and `{"id": ..., "count": ..., "chance": ...}` (the
 * legacy `{"item": ...}` spelling is accepted too).
 */
export function normalizeOutput(value: unknown): RecipeOutput | null {
  if (typeof value === 'string') {
    const id = tryNormalizeId(value);
    return id ? { id, count: 1 } : null;
  }
  const record = asRecord(value);
  if (!record) return null;
  const rawId = asString(record.id) ?? asString(record.item);
  const id = rawId === null ? null : tryNormalizeId(rawId);
  if (!id) return null;
  const count = positiveInteger(record.count) ?? 1;
  const chance = asNumber(record.chance);
  if (chance !== undefined && chance > 0 && chance < 1) {
    return { id, count, chance };
  }
  return { id, count };
}

function normalizeOutputs(value: unknown): RecipeOutput[] {
  if (value === undefined || value === null) return [];
  const entries = Array.isArray(value) ? value : [value];
  const outputs: RecipeOutput[] = [];
  for (const entry of entries) {
    const output = normalizeOutput(entry);
    if (output) outputs.push(output);
  }
  return outputs;
}

function genericIngredients(record: JsonRecord, field?: unknown): Ingredient[] {
  const raw = field !== undefined ? field : (record.ingredients ?? record.ingredient);
  const ingredients: Ingredient[] = [];
  if (raw === undefined || raw === null) return ingredients;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const ingredient = normalizeIngredient(entry);
      if (ingredient) ingredients.push(ingredient);
    }
  } else {
    const ingredient = normalizeIngredient(raw);
    if (ingredient) ingredients.push(ingredient);
  }
  return ingredients;
}

function genericOutputs(record: JsonRecord): RecipeOutput[] {
  for (const field of ['results', 'outputs', 'result', 'output'] as const) {
    const raw = record[field];
    if (raw === undefined || raw === null) continue;
    const outputs = normalizeOutputs(raw);
    if (outputs.length > 0) return outputs;
  }
  return [];
}

// ---------------------------------------------------------------------------
// small JSON helpers
// ---------------------------------------------------------------------------

function readPattern(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const rows: string[] = [];
  for (const row of value) {
    if (typeof row === 'string') {
      rows.push(row);
      continue;
    }
    // Tolerate char-array rows (`["#", "#"]`) used by old generators.
    if (Array.isArray(row) && row.every((cell) => typeof cell === 'string')) {
      rows.push(row.join(''));
      continue;
    }
    return null;
  }
  return rows;
}

function copyDisplayFields(
  record: JsonRecord,
  recipe: Recipe,
  options: { group?: boolean } = {},
): void {
  const group = asString(record.group);
  if (group !== null && (options.group ?? true)) recipe.group = group;
  const category = asString(record.category);
  if (category !== null) recipe.category = category;
}

function copyByproducts(record: JsonRecord, recipe: Recipe): void {
  const raw = record.byproducts ?? record.byproduct;
  if (raw === undefined || raw === null) return;
  const entries = Array.isArray(raw) ? raw : [raw];
  const byproducts: RecipeOutput[] = [];
  for (const entry of entries) {
    const output = normalizeOutput(entry);
    if (output) byproducts.push(output);
  }
  if (byproducts.length > 0) recipe.byproducts = byproducts;
}

function asRecord(value: unknown): JsonRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as JsonRecord;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function positiveInteger(value: unknown): number | undefined {
  const number = asNumber(value);
  if (number === undefined) return undefined;
  const floored = Math.floor(number);
  return floored >= 1 ? floored : undefined;
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const number = asNumber(value);
    if (number !== undefined) return number;
  }
  return undefined;
}
