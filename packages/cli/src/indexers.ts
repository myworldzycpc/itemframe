/**
 * Index building.
 *
 * A "prebuilt pack" is not just a copy of `assets/` and `data/`: scanning 1,400
 * recipes or 1,400 models at page load costs seconds of network round trips. The
 * CLI therefore precomputes the indexes the runtime wants, and the manifest
 * points at them.
 *
 * Every index is content-addressed by its inputs and written deterministically,
 * so rebuilding an unchanged pack produces byte-identical files.
 */

import { idPath, splitId } from '@itemframe/core';
import type { PackReader } from '@itemframe/assets';
import { buildRecipeIndex, type RecipeIndex } from '@itemframe/recipes';

/** Everything the CLI can precompute. */
export interface BuiltIndexes {
  /** Item ids that have an item model or item definition. */
  readonly items: readonly string[];
  /** Model ids (`item/...`, `block/...`) that exist in the pack. */
  readonly models: readonly string[];
  /** `translation key -> text` for one locale. */
  readonly names: Readonly<Record<string, string>>;
  /** Tag id (bare) -> member ids, fully expanded per tag file. */
  readonly tags: Readonly<Record<string, readonly string[]>>;
  /** Normalised recipe index, or `null` when the pack has no recipes. */
  readonly recipes: RecipeIndex | null;
  /**
   * Raw recipe JSON keyed by data-pack path.
   *
   * The on-disk index stores the *raw* files rather than the normalised recipes:
   * the runtime re-parses them with the same parser the CLI used, so there is
   * exactly one definition of what a recipe means. Storing normalised objects
   * would freeze the parser's output shape into the file format.
   */
  readonly rawRecipes: Readonly<Record<string, Record<string, unknown>>>;
  /** `item id -> stack limit`, when the pack declares one. */
  readonly stackLimits: Readonly<Record<string, number>>;
  /** Item ids grouped into presentation tabs. */
  readonly creativeTabs: readonly CreativeTab[];
}

/** One creative-inventory tab. */
export interface CreativeTab {
  readonly id: string;
  readonly name: string;
  readonly items: readonly string[];
}

/** Options for {@link buildIndexes}. */
export interface BuildIndexOptions {
  /** Locale used for the name table. Defaults to `en_us`. */
  readonly locale?: string;
  /** Include the recipe index. Defaults to `true`. */
  readonly recipes?: boolean;
  /** Emit progress lines. */
  readonly verbose?: boolean;
  readonly log?: (message: string) => void;
}

/**
 * Read every model id.
 *
 * `listModels()` already returns normalised model ids (`minecraft:item/stone`),
 * not paths: deriving the path layout is the assets layer's job, and duplicating
 * it here would let the two drift apart.
 */
async function collectModels(reader: PackReader): Promise<string[]> {
  return [...(await reader.listModels())].sort();
}

/** Read every item id that has a definition or an `item/` model. */
async function collectItems(reader: PackReader, models: readonly string[]): Promise<string[]> {
  const ids = new Set<string>();
  for (const model of models) {
    const path = idPath(model);
    if (path.startsWith('item/')) ids.add(`${splitId(model).namespace}:${path.slice(5)}`);
  }
  // Modern packs describe items in `assets/<ns>/items/`, which is not a model
  // folder, so it has to be discovered by listing the tree.
  for (const path of await reader.list('assets/')) {
    const match = /^assets\/([^/]+)\/items\/(.+)\.json$/.exec(path);
    if (match) ids.add(`${match[1]}:${match[2]}`);
  }
  return [...ids].sort();
}

/** Collect every tag id, keyed by bare id, reading through the reader. */
async function collectTags(reader: PackReader): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const kind of ['item', 'block'] as const) {
    for (const tagId of await reader.listTags(kind)) {
      const data = await reader.tag(kind, tagId);
      const values = Array.isArray(data?.values) ? data!.values : [];
      const members: string[] = [];
      for (const value of values) {
        if (typeof value === 'string') {
          members.push(value);
        } else if (value && typeof value === 'object') {
          const record = value as { id?: unknown };
          if (typeof record.id === 'string') members.push(record.id);
        }
      }
      out[tagId.replace(/^#/, '')] = members;
    }
  }
  return out;
}

/** Read all recipe files into the shape `buildRecipeIndex` expects. */
async function collectRecipes(
  reader: PackReader,
): Promise<{ recipes: Record<string, Record<string, unknown>>; tags: Record<string, string[]> }> {
  const recipes: Record<string, Record<string, unknown>> = {};
  for (const recipeId of await reader.listRecipes()) {
    const data = await reader.recipe(recipeId);
    if (data && typeof data === 'object') {
      recipes[recipeId] = data as Record<string, unknown>;
    }
  }
  return { recipes, tags: await collectTags(reader) };
}

/**
 * Extract stack limits from item definitions.
 *
 * Modern packs declare `minecraft:max_stack_size` as a component on the item; the
 * CLI reads it so the runtime does not need to walk 1,400 definitions at load.
 */
async function collectStackLimits(
  reader: PackReader,
  items: readonly string[],
): Promise<Record<string, number>> {
  const limits: Record<string, number> = {};
  for (const itemId of items) {
    const definition = await reader.readJSON<Record<string, unknown>>(
      `assets/${splitId(itemId).namespace}/items/${idPath(itemId)}.json`,
    );
    const max = extractMaxStackSize(definition);
    if (max !== null) limits[itemId] = max;
  }
  return limits;
}

/** Walk an item definition for a `max_stack_size` component. */
function extractMaxStackSize(definition: unknown): number | null {
  if (!definition || typeof definition !== 'object') return null;
  const record = definition as Record<string, unknown>;
  const components = record.components;
  if (components && typeof components === 'object') {
    const value = (components as Record<string, unknown>)['minecraft:max_stack_size'];
    if (typeof value === 'number' && value > 0) return Math.floor(value);
  }
  return null;
}

/**
 * Group items into tabs.
 *
 * Vanilla's creative tabs live in code, not data, so this cannot be exact. The
 * classification below is a deliberate, documented approximation based on id
 * patterns and tags; hosts that care about exact tabs should supply their own
 * `creative-tabs.json`, which the runtime prefers when present.
 */
export function classifyCreativeTabs(items: readonly string[], tags: Readonly<Record<string, string[]>>): CreativeTab[] {
  const tabOf = (id: string): string => {
    const path = idPath(id);
    if (/^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo|crimson|warped)_/.test(path)) return 'building_blocks';
    if (/(_stairs|_slab|_wall|_fence|_fence_gate|_door|_trapdoor|_button|_pressure_plate)$/.test(path)) return 'building_blocks';
    if (/(_planks|_log|_wood|_stem|_hyphae|_bricks|_block)$/.test(path)) return 'building_blocks';
    if (/(_sword|_pickaxe|_axe|_shovel|_hoe|_helmet|_chestplate|_leggings|_boots|_bow|_crossbow|_trident|_shield|_arrow|_tier_template|_smithing_template)$/.test(path)) return 'combat';
    if (/(_sapling|_leaves|_flower|_tulip|_bloom|_fern|_grass|_seeds|_crop|_berry|_bush|_mushroom|_vine|_lily)/.test(path)) return 'natural';
    if (/(redstone|piston|observer|repeater|comparator|rail|hopper|dropper|dispenser|lever|target|daylight|lamp|wire|_button|_pressure_plate)/.test(path)) return 'redstone';
    if (/(_bucket|_bottle|_potion|_stew|_soup|_bread|_apple|_carrot|_potato|_beef|_porkchop|_chicken|_mutton|_cod|_salmon|_cookie|_cake|_pie)/.test(path)) return 'food';
    if (/(_ingot|_nugget|_shard|_gem|diamond|emerald|coal|charcoal|_dust|_raw_|flint|_scrap|_brick|_clay)/.test(path)) return 'ingredients';
    if (/(spawn_egg|_bucket|saddle|_armor|_horse_armor|_name_tag|_lead|_elytra|_totem|_banner_pattern)/.test(path)) return 'tools';
    if (/(_block|_ore|_stone|_dirt|_sand|_gravel|_deepslate|_tuff|_basalt|_obsidian|_netherrack|_end_stone)/.test(path)) return 'building_blocks';
    void tags;
    return 'misc';
  };

  const order = [
    'building_blocks',
    'natural',
    'combat',
    'food',
    'ingredients',
    'redstone',
    'tools',
    'misc',
  ];
  const grouped = new Map<string, string[]>();
  for (const id of items) {
    const tab = tabOf(id);
    const list = grouped.get(tab);
    if (list) list.push(id);
    else grouped.set(tab, [id]);
  }
  // The internal tab ids are heuristic buckets, but the labels must be the
  // vanilla translation keys or every creative menu shows "itemGroup.misc".
  // 26.4 has no misc tab (its contents were redistributed), so leftovers borrow
  // the crafting-goods label rather than showing a raw key.
  const TAB_LABELS: Readonly<Record<string, string>> = {
    building_blocks: 'itemGroup.buildingBlocks',
    natural: 'itemGroup.natural',
    combat: 'itemGroup.combat',
    food: 'itemGroup.foodAndDrink',
    ingredients: 'itemGroup.ingredients',
    redstone: 'itemGroup.redstone',
    tools: 'itemGroup.tools',
    misc: 'itemGroup.crafting',
  };

  const out: CreativeTab[] = [];
  for (const id of order) {
    const list = grouped.get(id);
    if (list && list.length) out.push({ id, name: TAB_LABELS[id] ?? `itemGroup.${id}`, items: list.sort() });
  }
  return out;
}

/** Build every index the runtime can consume. */
export async function buildIndexes(
  reader: PackReader,
  options: BuildIndexOptions = {},
): Promise<BuiltIndexes> {
  const locale = options.locale ?? 'en_us';
  const log = options.log ?? (() => {});
  const verbose = options.verbose ?? false;

  const models = await collectModels(reader);
  if (verbose) log(`  models: ${models.length}`);

  const items = await collectItems(reader, models);
  if (verbose) log(`  items: ${items.length}`);

  // Translation tables are per namespace (`assets/<ns>/lang/<locale>.json`). Reading
  // only `minecraft` silently drops every mod name — the item index still lists the
  // mod item, so the UI falls back to the English id while the pack ships a proper
  // `item.<ns>.<path>` translation.
  const names: Record<string, string> = {};
  let namespaces: string[] = ['minecraft'];
  try {
    namespaces = await reader.listNamespaces();
  } catch {
    // Older readers may not expose discovery; the vanilla table still works.
  }
  for (const namespace of namespaces) {
    const table = await reader.language(namespace, locale);
    if (table) Object.assign(names, table);
  }
  if (verbose) log(`  names (${locale}): ${Object.keys(names).length} (${namespaces.length} namespaces)`);

  const tags = await collectTags(reader);
  if (verbose) log(`  tags: ${Object.keys(tags).length}`);

  const stackLimits = await collectStackLimits(reader, items);
  if (verbose) log(`  stack limits: ${Object.keys(stackLimits).length}`);

  let recipes: RecipeIndex | null = null;
  let rawRecipes: Record<string, Record<string, unknown>> = {};
  if (options.recipes !== false) {
    const data = await collectRecipes(reader);
    rawRecipes = data.recipes;
    try {
      recipes = buildRecipeIndex({ recipes: data.recipes, tags: data.tags });
      if (verbose) log(`  recipes: ${recipes.recipes.length}`);
    } catch (error) {
      if (verbose) log(`  recipes: skipped (${String(error)})`);
    }
  }

  return {
    items,
    models,
    names,
    tags,
    recipes,
    rawRecipes,
    stackLimits,
    creativeTabs: classifyCreativeTabs(items, tags),
  };
}
