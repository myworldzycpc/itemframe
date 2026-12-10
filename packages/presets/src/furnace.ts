/**
 * Furnace-family simulation.
 *
 * A furnace is a tiny state machine, but the exact timing of fuel and cooking
 * ticks is what makes it *feel* like vanilla: one coal must smelt exactly eight
 * items, the last burn tick must not cook a ninth one, and the remaining burn
 * time must keep counting down after the last input item is gone. Getting those
 * boundaries wrong is the difference between "a progress bar" and a furnace, so
 * this module models ticks explicitly instead of working with durations.
 *
 * Everything here is pure data: no DOM, no timers. The host calls
 * {@link FurnaceSimulation.tick} from its game loop (or from `setInterval` in a
 * browser demo), which makes the whole simulation testable in Node.
 *
 * Two lookup seams keep the package independent of item and recipe data:
 * {@link FuelLookup} answers "how long does this burn?" and {@link SmeltLookup}
 * answers "what does this item become?". `@itemframe/recipes` provides the
 * latter through {@link createSmeltLookup}.
 */

import {
  getDeclaredMaxStackSize,
  idPath,
  normalizeStack,
  sameItem,
  tryNormalizeId,
  DEFAULT_STACK_LIMIT,
  type ItemStack,
  type ItemStackInput,
} from '@itemframe/core';
import type { RecipeIndex, RecipeKind } from '@itemframe/recipes';

/** Answers "how many ticks does one unit of this item burn for?" (`0` = not a fuel). */
export interface FuelLookup {
  burnTicks(itemId: string): number;
}

/** One smelting result, normalised for the simulation. */
export interface SmeltRecipe {
  /** What appears in the output slot. */
  readonly output: ItemStack;
  /** Ticks of cooking required (reacts to the station kind, not the fuel). */
  readonly duration: number;
  /** Experience granted when one item completes. */
  readonly experience: number;
}

/** Answers "what does this input smelt into?" (`null` = no recipe). */
export interface SmeltLookup {
  recipeFor(inputId: string): SmeltRecipe | null;
}

/** Tag membership used to resolve `#minecraft:coals` etc. */
export type FuelTagMembers =
  | Readonly<Record<string, readonly string[]>>
  | ReadonlyMap<string, readonly string[]>;

/** Options for {@link createFuelLookup}. */
export interface FuelLookupOptions {
  /**
   * Expanded tag membership. Merged over {@link DEFAULT_FUEL_TAGS}, so a pack
   * only has to list the tags it changes.
   */
  readonly tagMembers?: FuelTagMembers;
  /** Exact item id → burn ticks. Highest priority, including to disable a fuel. */
  readonly overrides?: Readonly<Record<string, number>>;
}

/**
 * The vanilla burn times this preset ships with.
 *
 * Kept as named constants (rather than inline numbers) because they are the
 * spec the tests assert and the README documents.
 */
export const VANILLA_BURN_TICKS = Object.freeze({
  coal: 1600,
  charcoal: 1600,
  lavaBucket: 20000,
  blazeRod: 2400,
  stick: 100,
  planks: 300,
  logs: 300,
  woodenTool: 200,
  driedKelpBlock: 4001,
});

/** Raw values of the exact-id fuel table, keyed by canonical item id. */
const EXACT_BURN_TICKS: ReadonlyMap<string, number> = new Map([
  ['minecraft:coal', VANILLA_BURN_TICKS.coal],
  ['minecraft:charcoal', VANILLA_BURN_TICKS.charcoal],
  ['minecraft:lava_bucket', VANILLA_BURN_TICKS.lavaBucket],
  ['minecraft:blaze_rod', VANILLA_BURN_TICKS.blazeRod],
  ['minecraft:stick', VANILLA_BURN_TICKS.stick],
  ['minecraft:dried_kelp_block', VANILLA_BURN_TICKS.driedKelpBlock],
]);

/** Overworld log species, used to synthesise the default `logs_that_burn` tag. */
const LOG_SPECIES = [
  'oak',
  'spruce',
  'birch',
  'jungle',
  'acacia',
  'dark_oak',
  'mangrove',
  'cherry',
  'pale_oak',
] as const;

/** Build the vanilla `#minecraft:logs_that_burn` membership: logs, wood and stripped variants. */
function vanillaLogsThatBurn(): readonly string[] {
  const ids: string[] = [];
  for (const species of LOG_SPECIES) {
    ids.push(
      `minecraft:${species}_log`,
      `minecraft:${species}_wood`,
      `minecraft:stripped_${species}_log`,
      `minecraft:stripped_${species}_wood`,
    );
  }
  ids.sort();
  return ids;
}

/**
 * Default tag expansion for the two fuel tags the vanilla fuel table needs.
 *
 * Baking this in means `createFuelLookup()` works on a bare host without a
 * resource pack; a real pack passes its own `tagMembers` and the defaults are
 * overridden per tag.
 */
export const DEFAULT_FUEL_TAGS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'minecraft:coals': Object.freeze(['minecraft:coal', 'minecraft:charcoal']),
  'minecraft:logs_that_burn': Object.freeze(vanillaLogsThatBurn()),
});

/** `planks`, `oak_planks`, `bamboo_planks`, ... */
function isPlanksPath(path: string): boolean {
  return path === 'planks' || path.endsWith('_planks');
}

/** `oak_log`, `stripped_oak_wood`, `mymod:rubber_log`, ... */
const LOG_PATH = /^(stripped_)?[a-z0-9_]+_(log|wood)$/;

/** The five vanilla wooden tools; everything else made of planks is not listed here. */
const WOODEN_TOOLS: ReadonlySet<string> = new Set([
  'wooden_sword',
  'wooden_pickaxe',
  'wooden_axe',
  'wooden_shovel',
  'wooden_hoe',
]);

/** Canonicalise a tag id so `#minecraft:coals` and `minecraft:coals` are one key. */
function tagKey(tag: string): string {
  const bare = tag.startsWith('#') ? tag.slice(1) : tag;
  return tryNormalizeId(bare) ?? bare.toLowerCase();
}

/** Copy a tag source into a mutable map with canonical keys and filtered members. */
function copyTags(source: FuelTagMembers | undefined): Map<string, readonly string[]> {
  const result = new Map<string, readonly string[]>();
  if (!source) return result;
  const entries: Iterable<[string, readonly string[]]> =
    source instanceof Map ? source.entries() : Object.entries(source);
  for (const [tag, members] of entries) {
    const normalized: string[] = [];
    for (const member of members) {
      const id = tryNormalizeId(member);
      if (id) normalized.push(id);
    }
    result.set(tagKey(tag), normalized);
  }
  return result;
}

/** A lookup backed by a fixed table; invalid ids burn for nothing instead of throwing. */
function lookupFromTable(table: ReadonlyMap<string, number>): FuelLookup {
  return {
    burnTicks(itemId: string): number {
      const id = tryNormalizeId(itemId);
      return id ? (table.get(id) ?? 0) : 0;
    },
  };
}

/** Clamp a burn value to a sane non-negative integer. */
function sanitizeTicks(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

/**
 * The vanilla fuel table, with pack tags and per-item overrides layered on top.
 *
 * Resolution order (first match wins):
 * 1. `overrides` — lets a pack or test disable/retune any item;
 * 2. the exact vanilla table (coal, charcoal, lava bucket, blaze rod, stick,
 *    dried kelp block);
 * 3. tag membership (`#minecraft:coals` → 1600, `#minecraft:logs_that_burn` → 300);
 * 4. path heuristics for packs that ship no tags: `*_planks` → 300,
 *    `*_log` / `*_wood` → 300, `wooden_*` tools → 200.
 *
 * Unknown items burn for `0` ticks, i.e. they are not fuel.
 */
export function createFuelLookup(options: FuelLookupOptions = {}): FuelLookup {
  const overrides = new Map<string, number>();
  for (const [rawId, ticks] of Object.entries(options.overrides ?? {})) {
    const id = tryNormalizeId(rawId);
    if (id) overrides.set(id, sanitizeTicks(ticks));
  }

  const tags = copyTags(DEFAULT_FUEL_TAGS);
  // Custom tags override per tag id; tags the caller did not mention keep the
  // vanilla membership, so `createFuelLookup({ tagMembers })` stays additive.
  for (const [tag, members] of copyTags(options.tagMembers)) {
    tags.set(tag, members);
  }
  const coals = tags.get('minecraft:coals');
  const logs = tags.get('minecraft:logs_that_burn');

  return {
    burnTicks(itemId: string): number {
      const id = tryNormalizeId(itemId);
      if (!id) return 0;

      const override = overrides.get(id);
      if (override !== undefined) return override;

      const exact = EXACT_BURN_TICKS.get(id);
      if (exact !== undefined) return exact;

      if (coals?.includes(id)) return VANILLA_BURN_TICKS.coal;
      if (logs?.includes(id)) return VANILLA_BURN_TICKS.logs;

      const path = idPath(id);
      if (WOODEN_TOOLS.has(path)) return VANILLA_BURN_TICKS.woodenTool;
      if (isPlanksPath(path)) return VANILLA_BURN_TICKS.planks;
      if (LOG_PATH.test(path)) return VANILLA_BURN_TICKS.logs;
      return 0;
    },
  };
}

/** Recipe kinds a furnace-family station can cook. */
export type CookingKind = Extract<RecipeKind, 'smelting' | 'blasting' | 'smoking' | 'campfire_cooking'>;

/** Every cooking kind, in the order a generic lookup scans them. */
export const COOKING_KINDS: readonly CookingKind[] = Object.freeze([
  'smelting',
  'blasting',
  'smoking',
  'campfire_cooking',
]);

/** Ticks per item when a recipe does not declare its own duration. */
export const COOK_TIMES: Readonly<Record<CookingKind, number>> = Object.freeze({
  smelting: 200,
  blasting: 100,
  smoking: 100,
  campfire_cooking: 600,
});

/** Options for {@link createSmeltLookup}. */
export interface SmeltLookupOptions {
  /** Kinds to register; defaults to {@link COOKING_KINDS}. Pass one for a station. */
  readonly kinds?: readonly CookingKind[];
  /** Only register recipes used at this station id (e.g. `minecraft:furnace`). */
  readonly station?: string;
}

/**
 * Build a {@link SmeltLookup} from a recipe index.
 *
 * Every concrete option of every ingredient is registered, including tag
 * members expanded through `index.tags` — the furnace only sees an item id, so
 * `#minecraft:ores` has to be flattened here. The first recipe for an input
 * wins (index order is stable file order), which keeps the result deterministic
 * for packs with competing recipes.
 */
export function createSmeltLookup(index: RecipeIndex, options: SmeltLookupOptions = {}): SmeltLookup {
  const kinds = new Set<CookingKind>(options.kinds ?? COOKING_KINDS);
  const table = new Map<string, SmeltRecipe>();

  const register = (itemId: string, recipe: SmeltRecipe): void => {
    if (!table.has(itemId)) table.set(itemId, recipe);
  };

  for (const recipe of index.recipes) {
    if (!kinds.has(recipe.kind as CookingKind)) continue;
    if (options.station !== undefined && recipe.station !== options.station) continue;

    const output = recipe.outputs[0];
    if (!output) continue;
    const kind = recipe.kind as CookingKind;
    const duration = sanitizeTicks(recipe.duration ?? COOK_TIMES[kind]);
    if (duration <= 0) continue;
    const smelt: SmeltRecipe = {
      output: { id: output.id, count: Math.max(1, Math.floor(output.count)) },
      duration,
      experience: Math.max(0, recipe.experience ?? 0),
    };

    for (const ingredient of recipe.ingredients) {
      for (const option of ingredient.options) {
        if (option.startsWith('#')) {
          const members = index.tags.get(option.slice(1)) ?? index.tags.get(option) ?? [];
          for (const member of members) register(member, smelt);
          continue;
        }
        const id = tryNormalizeId(option);
        if (id) register(id, smelt);
      }
    }
  }

  return {
    recipeFor(inputId: string): SmeltRecipe | null {
      const id = tryNormalizeId(inputId);
      return id ? (table.get(id) ?? null) : null;
    },
  };
}

/** Options for {@link FurnaceSimulation}. */
export interface FurnaceSimulationOptions {
  /** Burn-time source. Use {@link createFuelLookup} for vanilla rules. */
  readonly fuel: FuelLookup;
  /** Smelting source. Use {@link createSmeltLookup} for recipe data. */
  readonly smelt: SmeltLookup;
  /**
   * How many result items fit in the output slot. Defaults to the stack's
   * declared `max_stack_size` component, else 64.
   */
  readonly stackLimit?: number | ((result: ItemStack) => number);
  /**
   * Items returned to the fuel slot when one unit of a fuel is consumed.
   * Defaults to {@link DEFAULT_FUEL_RESIDUE} (lava bucket → bucket).
   */
  readonly fuelResidue?: Readonly<Record<string, ItemStackInput>>;
}

/**
 * Vanilla fuel residues: consuming a lava bucket leaves an empty bucket.
 *
 * `fuelResidue` is a data table rather than a hard-coded switch so a modded
 * machine can return its own containers without re-implementing the tick loop.
 */
export const DEFAULT_FUEL_RESIDUE: Readonly<Record<string, ItemStackInput>> = Object.freeze({
  'minecraft:lava_bucket': 'minecraft:bucket',
});

/** Canonicalise a residue table, dropping invalid ids and empty stacks. */
function copyResidues(
  source: Readonly<Record<string, ItemStackInput>> | undefined,
): Map<string, ItemStack> {
  const result = new Map<string, ItemStack>();
  for (const [rawId, input] of Object.entries(source ?? {})) {
    const id = tryNormalizeId(rawId);
    const stack = normalizeStack(input);
    if (id && stack) result.set(id, stack);
  }
  return result;
}

/**
 * One vanilla furnace, ticking in place.
 *
 * The model owns its three stacks. Fields are mutable for hosts and tests, but
 * stack contents are never mutated in place: the simulation replaces
 * `input` / `fuel` / `output` with new records, so a caller that shares a stack
 * object with something else cannot be surprised by it changing.
 *
 * Timing rules (the reason this class exists):
 * - one tick burns one tick of fuel;
 * - cooking advances exactly one tick per burning tick, so a coal (1600 ticks)
 *   completes exactly eight 200-tick smelts;
 * - fuel is consumed only while idle, and only when an input item is present;
 * - when the current fuel is exhausted, the remaining burn time is gone and the
 *   furnace goes dark — it does not bank leftover heat;
 * - burning continues after the last input item is consumed (the fuel is
 *   already spent, matching vanilla);
 * - when a recipe is present but the output slot is full, cooking *pauses*
 *   rather than advancing into a loss.
 */
export class FurnaceSimulation {
  /** Current input stack, or `null`. */
  input: ItemStack | null = null;
  /** Current fuel stack, or `null`. */
  fuel: ItemStack | null = null;
  /** Current output stack, or `null` (virtual when hosted through `InventoryState`). */
  output: ItemStack | null = null;
  /** Burn ticks remaining for the current fuel. */
  burnTime = 0;
  /** Burn ticks the current fuel started with. Reset to `0` when the burn ends. */
  burnTotal = 0;
  /** Ticks of cooking accumulated towards the current recipe. */
  cookProgress = 0;
  /** Ticks the current recipe needs; `0` while no recipe matches the input. */
  cookTotal = 0;
  /** Experience banked by completed smelts. */
  experience = 0;

  private readonly fuelLookup: FuelLookup;
  private readonly smeltLookup: SmeltLookup;
  private readonly stackLimit: number | ((result: ItemStack) => number) | undefined;
  private readonly residues: ReadonlyMap<string, ItemStack>;

  constructor(options: FurnaceSimulationOptions) {
    if (!options || !options.fuel || !options.smelt) {
      throw new Error('FurnaceSimulation requires both a fuel and a smelt lookup');
    }
    this.fuelLookup = options.fuel;
    this.smeltLookup = options.smelt;
    this.stackLimit = options.stackLimit;
    this.residues = copyResidues(options.fuelResidue ?? DEFAULT_FUEL_RESIDUE);
  }

  /** True while fuel is burning. */
  get lit(): boolean {
    return this.burnTime > 0;
  }

  /** True when the current input has a smelting recipe. */
  get canSmelt(): boolean {
    const input = this.input;
    return input !== null && this.smeltLookup.recipeFor(input.id) !== null;
  }

  /**
   * Advance the simulation by `ticks` game ticks.
   *
   * Fractions are floored and negative/non-finite values are ignored: a host's
   * variable frame delta must never rewind the furnace.
   */
  tick(ticks = 1): void {
    const count = Number.isFinite(ticks) ? Math.max(0, Math.floor(ticks)) : 0;
    for (let index = 0; index < count; index += 1) this.step();
  }

  /** Empty the furnace and reset every counter. */
  reset(): void {
    this.input = null;
    this.fuel = null;
    this.output = null;
    this.burnTime = 0;
    this.burnTotal = 0;
    this.cookProgress = 0;
    this.cookTotal = 0;
    this.experience = 0;
  }

  /** True when the output slot could accept one more `result` without loss. */
  canAccept(result: ItemStack): boolean {
    if (!this.output) return true;
    if (!sameItem(this.output, result)) return false;
    return this.output.count + result.count <= this.limitFor(result);
  }

  // ------------------------------------------------------------------ internals

  /** One game tick: burn first, then cook (vanilla evaluates `isLit` after decrementing). */
  private step(): void {
    const recipe = this.input ? this.smeltLookup.recipeFor(this.input.id) : null;
    this.cookTotal = recipe ? Math.max(1, Math.floor(recipe.duration)) : 0;
    if (!recipe) this.cookProgress = 0;

    // Existing fuel burns down one tick at a time. The tick that takes burnTime
    // to zero does not cook: a full fuel bar powers exactly `burnTotal` smelts.
    if (this.burnTime > 0) {
      this.burnTime -= 1;
      if (this.burnTime === 0) this.burnTotal = 0;
    }

    // Idle furnace with an input: look for fuel. An input with no recipe still
    // burns fuel (the player may be about to add the right item), matching the
    // simplified rule of the preset API: input + fuel → lit.
    if (this.burnTime === 0 && this.input !== null && this.fuel !== null) {
      this.ignite();
    }

    if (this.burnTime === 0 || !recipe) return;
    if (!this.canAccept(recipe.output)) {
      // Pause rather than reset: output-full is transient, and losing 199 ticks
      // of progress because a chest was full is exactly the frustration vanilla
      // avoids by not starting the recipe in the first place.
      return;
    }

    this.cookProgress += 1;
    if (this.cookProgress >= this.cookTotal) this.finish(recipe);
  }

  /** Consume one unit of fuel and grant its full burn time. */
  private ignite(): void {
    const fuel = this.fuel;
    if (!fuel) return;
    const total = sanitizeTicks(this.fuelLookup.burnTicks(fuel.id));
    if (total <= 0) return;

    const remaining = fuel.count - 1;
    const residue = this.residues.get(fuel.id) ?? null;
    if (remaining > 0) {
      // A stackable fuel keeps its remaining units. A residue cannot be placed
      // next to them, so it is only returned by fuels that do not stack (buckets).
      this.fuel = { ...fuel, count: remaining };
    } else {
      this.fuel = residue ? { ...residue } : null;
    }
    this.burnTotal = total;
    this.burnTime = total;
  }

  /** Move one completed smelt into the output slot and bank its experience. */
  private finish(recipe: SmeltRecipe): void {
    if (this.input) {
      this.input = this.input.count > 1 ? { ...this.input, count: this.input.count - 1 } : null;
    }
    const result = recipe.output;
    this.output = this.output
      ? { ...this.output, count: this.output.count + result.count }
      : { ...result };
    this.experience += Math.max(0, recipe.experience);
    this.cookProgress = 0;
  }

  /** Resolve the output stack limit for the current candidate result. */
  private limitFor(result: ItemStack): number {
    if (typeof this.stackLimit === 'function') {
      const value = this.stackLimit(result);
      return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
    }
    if (typeof this.stackLimit === 'number') {
      return Number.isFinite(this.stackLimit) && this.stackLimit >= 1
        ? Math.floor(this.stackLimit)
        : 1;
    }
    return getDeclaredMaxStackSize(result) ?? DEFAULT_STACK_LIMIT;
  }
}

/**
 * Convenience lookup for tests and static demos: a table of item id → burn ticks.
 *
 * Unlike {@link createFuelLookup} this is literal only; it is the smallest
 * possible {@link FuelLookup} and documents what the interface needs.
 */
export function fuelLookupFrom(table: Readonly<Record<string, number>>): FuelLookup {
  const normalized = new Map<string, number>();
  for (const [rawId, ticks] of Object.entries(table)) {
    const id = tryNormalizeId(rawId);
    if (id) normalized.set(id, sanitizeTicks(ticks));
  }
  return lookupFromTable(normalized);
}
