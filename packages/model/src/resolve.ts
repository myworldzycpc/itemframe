/**
 * The model resolver: `ItemStack` → camera-independent {@link ModelIR}.
 *
 * Resolution follows the same priority the vanilla client uses, in this order:
 *
 * 1. `assets/<ns>/items/<id>.json` — the modern item model definition;
 * 2. `assets/<ns>/models/item/<id>.json` — legacy item model (with `overrides`);
 * 3. the block's default blockstate variant — for block items;
 * 4. `block/<id>_inventory` / `_bottom` / `_top` conventions — buttons, trapdoors;
 * 5. a bare sprite of `item/<id>` or `block/<id>` — last-resort fallback.
 *
 * Every step is cached, every failure is a diagnostic rather than an exception,
 * and nothing here knows about canvases, cameras or DOM.
 */

import type { PackReader } from '@itemframe/assets';
import { assetPath } from '@itemframe/assets';
import {
  ItemFrameError,
  MAX_MODEL_PARENT_DEPTH,
  idNamespace,
  idPath,
  normalizeId,
  type ItemStack,
} from '@itemframe/core';
import { bakeModel, collectLayers, type BakeOptions } from './bake.ts';
import { blockModelFallbacks, blockstateModels, type RawBlockstate } from './blockstate.ts';
import { mergeDisplay } from './display.ts';
import {
  evaluateModelDefinition,
  evaluateOverrides,
  normalizeModelId,
  type ItemModelChoice,
  type RawItemDefinition,
} from './item-definition.ts';
import { LEGACY_ITEM_TINTS, type TintSource } from './tint.ts';
import { parseTransformation } from './transform.ts';
import type { ModelIR, RawModel, ResolvedModel } from './types.ts';

/** Diagnostic emitted while resolving models. */
export interface ModelDiagnostic {
  readonly code:
    | 'model/not-found'
    | 'model/invalid'
    | 'model/parent-cycle'
    | 'model/missing-texture'
    /** A model exists but has no geometry or sprite layers in any pack. */
    | 'model/unsupported';
  readonly message: string;
  readonly resource?: string;
}

/** Options for {@link ModelResolver}. */
export interface ModelResolverOptions {
  readonly reader: PackReader;
  /** Maximum `parent` chain length before we call it a cycle. */
  readonly maxDepth?: number;
  readonly onDiagnostic?: (diagnostic: ModelDiagnostic) => void;
  /** Lets the resolver flag animated textures without decoding them. */
  readonly isAnimated?: (textureId: string) => boolean;
  /** Disable caches (useful in the CLI's one-shot mode). */
  readonly cache?: boolean;
  /**
   * Model ids the pack actually contains, when the pack publishes an index.
   *
   * The item fallback chain tries several plausible ids; without this list every
   * miss is an HTTP 404 in the browser console. Ids are normalised (`minecraft:item/x`).
   */
  readonly knownModels?: Iterable<string>;
}

/** Everything needed to draw one stack. */
export interface ItemResolution {
  readonly itemId: string;
  /** Concrete model ids, in draw order. */
  readonly choices: readonly ItemModelChoice[];
  readonly models: readonly ResolvedModel[];
  /**
   * Choices paired with the model each resolved to.
   *
   * `models` skips undrawable choices, so it is not index-aligned with `choices`;
   * baking needs the pairing to carry each choice's `transformation` (the bed's
   * composite translates its foot half one block).
   */
  readonly parts: readonly { readonly choice: ItemModelChoice; readonly model: ResolvedModel }[];
  /** Tint list for `tintindex` lookups. */
  readonly tints: readonly TintSource[];
  readonly definition: RawItemDefinition | null;
  /** True when the item had no model and a sprite fallback was synthesised. */
  readonly fallback: boolean;
}

/** A resolved model plus its provenance, returned by {@link ModelResolver.resolve}. */
export interface ResolvedModelResult {
  readonly model: ResolvedModel;
  /** Ids of the models that contributed, from the model up to its root parent. */
  readonly chain: readonly string[];
}

/**
 * True when a resolved model can produce at least one drawable thing: element
 * geometry, or a sprite layer.
 *
 * This is the test that distinguishes content from placeholders. `builtin/entity`
 * stubs, `type: "special"` item definitions and display-only overrides all
 * resolve to a model with neither, and must not stop the search for a real one.
 */
export function isDrawableModel(model: ResolvedModel): boolean {
  if (model.elements && model.elements.length > 0) return true;
  return collectLayers(model.textures).length > 0;
}

/** Resolves and caches models and item definitions from a pack stack. */
export class ModelResolver {
  private readonly reader: PackReader;
  private readonly maxDepth: number;
  private readonly onDiagnostic: (diagnostic: ModelDiagnostic) => void;
  /** Depth of fallback probing; diagnostics are suppressed while > 0. */
  private probeDepth = 0;
  /** Normalised ids known to exist, or null when the pack has no model index. */
  private knownModels: Set<string> | null = null;
  private readonly isAnimated: (textureId: string) => boolean;
  private readonly cacheEnabled: boolean;

  private readonly modelCache = new Map<string, Promise<ResolvedModelResult | null>>();
  private readonly itemCache = new Map<string, Promise<ItemResolution | null>>();
  private readonly textureExistsCache = new Map<string, Promise<boolean>>();

  constructor(options: ModelResolverOptions) {
    this.reader = options.reader;
    this.maxDepth = options.maxDepth ?? MAX_MODEL_PARENT_DEPTH;
    if (options.knownModels) this.knownModels = new Set([...options.knownModels].map(normalizeModelId));
    this.onDiagnostic = options.onDiagnostic ?? (() => {});
    this.isAnimated = options.isAnimated ?? (() => false);
    this.cacheEnabled = options.cache ?? true;
  }

  // ---------------------------------------------------------------- models

  /**
   * Resolve a model id (e.g. `minecraft:item/diamond_sword`) with its parents
   * flattened. Returns `null` when the model does not exist.
   *
   * This is the *override* view: the highest-priority pack wins, even if what it
   * provides is an unrenderable placeholder. Use {@link resolveDrawable} when the
   * model is going to be baked and drawn.
   */
  resolve(modelRef: string): Promise<ResolvedModelResult | null> {
    return this.resolveCached(modelRef, false);
  }

  /**
   * Resolve a model id, skipping layers that cannot produce any drawable output.
   *
   * Vanilla shadows many entity-rendered items with a `builtin/entity` stub, and
   * 1.21.4+ item definitions may point at a `type: "special"` renderer instead of
   * a model. Those definitions are *placeholders*, not content: stopping at them
   * turns a chest into a blank slot. Walking down the pack stack until a model
   * with geometry (or sprite layers) appears is what makes a fallback pack — such
   * as `@itemframe/entity-models` — work without overriding anything the user
   * actually has.
   */
  resolveDrawable(modelRef: string): Promise<ResolvedModelResult | null> {
    return this.resolveCached(modelRef, true);
  }

  /**
   * Resolve a fallback candidate.
   *
   * The item resolution chain tries a list of plausible ids (modern item model,
   * blockstate variant, naming conventions); most of them do not exist for any given
   * item, so a miss here is not a diagnostic. Only the final failure is reported.
   */
  private async probe(modelRef: string): Promise<ResolvedModelResult | null> {
    // Skip candidates the pack index says do not exist: each one would be a 404.
    if (this.knownModels && !this.knownModels.has(normalizeModelId(modelRef))) return null;
    this.probeDepth += 1;
    try {
      return await this.resolveCached(modelRef, true);
    } finally {
      this.probeDepth -= 1;
    }
  }

  private resolveCached(modelRef: string, requireDrawable: boolean) {
    const id = normalizeModelId(modelRef);
    const key = requireDrawable ? `drawable:${id}` : id;
    if (!this.cacheEnabled) return this.resolveInner(id, new Set(), 0, requireDrawable);
    const cached = this.modelCache.get(key);
    if (cached) return cached;
    const promise = this.resolveInner(id, new Set(), 0, requireDrawable);
    this.modelCache.set(key, promise);
    return promise;
  }

  /** Raw definitions of `id`, highest-priority pack first. */
  private async modelLayers(id: string): Promise<RawModel[]> {
    const layers = await this.reader.readLayers<RawModel>(assetPath('models', id, 'json'));
    return layers.map((layer) => layer.value).filter((raw): raw is RawModel => Boolean(raw));
  }

  private async resolveInner(
    id: string,
    seen: Set<string>,
    depth: number,
    requireDrawable = false,
  ): Promise<ResolvedModelResult | null> {
    if (seen.has(id)) {
      this.report({
        code: 'model/parent-cycle',
        message: `Model parent cycle at "${id}"`,
        resource: id,
      });
      return null;
    }
    if (depth > this.maxDepth) {
      this.report({
        code: 'model/parent-cycle',
        message: `Model parent chain deeper than ${this.maxDepth} at "${id}"`,
        resource: id,
      });
      return null;
    }

    const layers = await this.modelLayers(id);
    if (layers.length === 0) {
      this.report({ code: 'model/not-found', message: `Model "${id}" not found`, resource: id });
      return null;
    }

    // Each layer attempt gets its own `seen` copy: resolving two alternative
    // definitions must not make the second look like a parent cycle.
    const nextSeen = new Set(seen);
    nextSeen.add(id);

    let fallback: ResolvedModelResult | null = null;
    for (const raw of layers) {
      const built = await this.buildFromRaw(id, raw, nextSeen, depth);
      if (!built) continue;
      fallback ??= built;
      if (!requireDrawable) return built;
      if (isDrawableModel(built.model)) return built;
    }

    // Nothing renderable anywhere in the stack: report the placeholder so a host
    // can tell "no model" from "a model we refuse to draw".
    if (requireDrawable && fallback) {
      this.report({
        code: 'model/unsupported',
        message: `Model "${id}" has no drawable geometry in any pack`,
        resource: id,
      });
      return null;
    }
    return fallback;
  }

  /** Merge one definition with its parent chain. */
  private async buildFromRaw(
    id: string,
    raw: RawModel,
    seen: Set<string>,
    depth: number,
  ): Promise<ResolvedModelResult | null> {
    const parentRef = raw.parent ? normalizeModelId(raw.parent) : null;
    const parentIsBuiltin = parentRef !== null && /^minecraft:builtin\//.test(parentRef);

    let parent: ResolvedModelResult | null = null;
    if (parentRef && !parentIsBuiltin) {
      parent = await this.resolveInner(parentRef, seen, depth + 1);
    }

    const builtin = parentIsBuiltin || parentRef === 'builtin/generated' || parentRef === 'builtin/entity';
    const parentModel = parent?.model;

    const model: ResolvedModel = {
      id,
      textures: { ...(parentModel?.textures ?? {}), ...normalizeTextures(raw.textures) },
      elements: raw.elements ?? parentModel?.elements ?? null,
      display: mergeDisplay(parentModel?.display ?? {}, raw.display),
      guiLight: raw.gui_light ?? parentModel?.guiLight ?? 'side',
      shade: raw.shade ?? parentModel?.shade ?? true,
      ambientOcclusion: raw.ambientocclusion ?? parentModel?.ambientOcclusion ?? true,
      builtin,
      overrides: [...(raw.overrides ?? []), ...(parentModel?.overrides ?? [])],
    };

    return {
      model,
      chain: parent ? [id, ...parent.chain] : [id],
    };
  }

  // ----------------------------------------------------------------- items

  /**
   * Resolve an item stack to the models that draw it.
   *
   * The result is cached by `id` + relevant component data via
   * {@link graphicKeyOf}, so two differently-tinted stacks do not share an entry.
   */
  resolveItem(stack: ItemStack): Promise<ItemResolution | null> {
    const key = itemCacheKey(stack);
    if (!this.cacheEnabled) return this.resolveItemInner(stack);
    const cached = this.itemCache.get(key);
    if (cached) return cached;
    const promise = this.resolveItemInner(stack);
    this.itemCache.set(key, promise);
    return promise;
  }

  private async resolveItemInner(stack: ItemStack): Promise<ItemResolution | null> {
    const id = normalizeId(stack.id);
    // Fallback model ids must stay in the item's own namespace: a pack is free to
    // ship `mymod:item/widget`, and looking up `minecraft:item/widget` instead
    // would silently resolve to the wrong model (or to nothing).
    const namespace = idNamespace(id);
    const path = idPath(id);

    // 1. Modern item definition.
    const definition = (await this.reader.itemDefinition(id)) as RawItemDefinition | null;
    if (definition && definition.model) {
      const choices = evaluateModelDefinition(definition.model, { stack });
      if (choices.length > 0) {
        const { models, parts } = await this.loadChoices(choices);
        if (models.length > 0) {
          return {
            itemId: id,
            choices,
            models,
            parts,
            tints: choices[0].tints,
            definition,
            fallback: false,
          };
        }
      }
    }

    // 2. Legacy item model, including `overrides`.
    const legacy = await this.probe(`item/${path}`);
    if (legacy) {
      let chosenId = legacy.model.id;
      if (legacy.model.overrides.length > 0) {
        const override = evaluateOverrides(legacy.model.overrides, { stack });
        if (override && override !== chosenId) {
          const overridden = await this.resolve(override);
          if (overridden) {
            chosenId = overridden.model.id;
            return {
              itemId: id,
              choices: [{ modelId: chosenId, tints: legacyTintsFor(id) }],
              models: [overridden.model],
              parts: [
                {
                  choice: { modelId: chosenId, tints: legacyTintsFor(id) },
                  model: overridden.model,
                },
              ],
              tints: legacyTintsFor(id),
              definition,
              fallback: false,
            };
          }
        }
      }
      return {
        itemId: id,
        choices: [{ modelId: chosenId, tints: legacyTintsFor(id) }],
        models: [legacy.model],
        parts: [{ choice: { modelId: chosenId, tints: legacyTintsFor(id) }, model: legacy.model }],
        tints: legacyTintsFor(id),
        definition,
        fallback: false,
      };
    }

    // 3. Block default variant.
    const blockstate = (await this.reader.blockstate(id)) as RawBlockstate | null;
    for (const candidate of blockstateModels(blockstate)) {
      const resolved = await this.probe(candidate);
      if (resolved) {
        return {
          itemId: id,
          choices: [{ modelId: resolved.model.id, tints: legacyTintsFor(id) }],
          models: [resolved.model],
          parts: [
            { choice: { modelId: resolved.model.id, tints: legacyTintsFor(id) }, model: resolved.model },
          ],
          tints: legacyTintsFor(id),
          definition,
          fallback: false,
        };
      }
    }

    // 4. Naming conventions for block items.
    for (const candidate of blockModelFallbacks(path)) {
      const resolved = await this.probe(`${namespace}:${candidate}`);
      if (resolved) {
        return {
          itemId: id,
          choices: [{ modelId: resolved.model.id, tints: legacyTintsFor(id) }],
          models: [resolved.model],
          parts: [
            { choice: { modelId: resolved.model.id, tints: legacyTintsFor(id) }, model: resolved.model },
          ],
          tints: legacyTintsFor(id),
          definition,
          fallback: false,
        };
      }
    }

    // 5. Bare sprite.
    const sprite = await this.findSprite(namespace, path);
    if (sprite) {
      return {
        itemId: id,
        choices: [{ modelId: `itemframe:generated/${path}`, tints: legacyTintsFor(id) }],
        models: [generatedSpriteModel(id, sprite)],
        parts: [
          {
            choice: { modelId: `itemframe:generated/${path}`, tints: legacyTintsFor(id) },
            model: generatedSpriteModel(id, sprite),
          },
        ],
        tints: legacyTintsFor(id),
        definition,
        fallback: true,
      };
    }

    this.report({ code: 'model/not-found', message: `No model or sprite for "${id}"`, resource: id });
    return null;
  }

  private async loadChoices(
    choices: readonly ItemModelChoice[],
  ): Promise<{
    readonly models: ResolvedModel[];
    readonly parts: { choice: ItemModelChoice; model: ResolvedModel }[];
  }> {
    const models: ResolvedModel[] = [];
    const parts: { choice: ItemModelChoice; model: ResolvedModel }[] = [];
    for (const choice of choices) {
      const resolved = await this.resolveDrawable(choice.modelId);
      if (resolved) {
        models.push(resolved.model);
        parts.push({ choice, model: resolved.model });
      }
    }
    return { models, parts };
  }

  /**
   * Locate an `item/<path>` or `block/<path>` texture, preferring the item folder.
   * The namespace comes from the item, not from `minecraft`.
   */
  private async findSprite(namespace: string, path: string): Promise<string | null> {
    for (const candidate of [`${namespace}:item/${path}`, `${namespace}:block/${path}`]) {
      if (await this.textureExists(candidate)) return candidate;
    }
    return null;
  }

  private textureExists(textureId: string): Promise<boolean> {
    const cached = this.textureExistsCache.get(textureId);
    if (cached) return cached;
    const promise = this.reader.texture(textureId).then((bytes) => bytes !== null);
    this.textureExistsCache.set(textureId, promise);
    return promise;
  }

  // ----------------------------------------------------------------- bake

  /** Bake a model id straight to IR. */
  async bakeModelId(modelRef: string, options: BakeOptions = {}): Promise<ModelIR | null> {
    const resolved = await this.resolve(modelRef);
    if (!resolved) return null;
    return bakeModel(resolved.model, this.bakeOptions(options));
  }

  /**
   * Bake a stack to IR.
   *
   * Multi-part definitions (`minecraft:composite`) are concatenated into one IR.
   * When every part is a sprite the result stays `flat`; mixing sprites and
   * geometry keeps the geometry and drops the sprites, which is a documented
   * limitation rather than a silent wrong image.
   */
  async bakeItem(stack: ItemStack, options: BakeOptions = {}): Promise<ModelIR | null> {
    const resolution = await this.resolveItem(stack);
    if (!resolution) return null;
    const bakeOptions = this.bakeOptions(options);
    // Bake per choice so a definition's `transformation` travels with its model: a
    // composite's parts each carry their own placement (the bed's foot half is
    // translated one block).
    const irs: ModelIR[] = resolution.parts.map((part) => {
      const transformation = parseTransformation(part.choice.transformation);
      const substitutions = part.choice.textures;
      const perPart: BakeOptions = {
        ...bakeOptions,
        ...(transformation ? { transformation } : {}),
        ...(substitutions ? { textureSubstitutions: substitutions } : {}),
      };
      return bakeModel(part.model, perPart);
    });
    if (irs.length === 0) return null;
    if (irs.length === 1) return irs[0];

    const geometric = irs.filter((ir) => ir.kind === 'model');
    const source = irs[0];
    if (geometric.length === 0) {
      return {
        ...source,
        kind: 'flat',
        layers: irs.flatMap((ir) => ir.layers),
      };
    }
    return {
      ...source,
      kind: 'model',
      quads: geometric.flatMap((ir) => ir.quads),
      layers: [],
      bounds: geometric.reduce<ModelIR['bounds']>((acc, ir) => {
        if (!ir.bounds) return acc;
        if (!acc) return ir.bounds;
        return {
          min: [
            Math.min(acc.min[0], ir.bounds.min[0]),
            Math.min(acc.min[1], ir.bounds.min[1]),
            Math.min(acc.min[2], ir.bounds.min[2]),
          ],
          max: [
            Math.max(acc.max[0], ir.bounds.max[0]),
            Math.max(acc.max[1], ir.bounds.max[1]),
            Math.max(acc.max[2], ir.bounds.max[2]),
          ],
        };
      }, null),
    };
  }

  private bakeOptions(options: BakeOptions): BakeOptions {
    return {
      isAnimated: this.isAnimated,
      ...options,
      onMissingTexture: (reference, modelId) => {
        this.report({
          code: 'model/missing-texture',
          message: `Model "${modelId}" references missing texture "${reference}"`,
          resource: modelId,
        });
        options.onMissingTexture?.(reference, modelId);
      },
    };
  }

  // ------------------------------------------------------------ management

  /** Drop every cached model, item and texture lookup. */
  invalidate(): void {
    this.modelCache.clear();
    this.itemCache.clear();
    this.textureExistsCache.clear();
  }

  private report(diagnostic: ModelDiagnostic): void {
    // Candidate misses during fallback probing are expected: only a chain that runs
    // out of candidates is worth telling the host about, and the caller reports that
    // itself.
    if (this.probeDepth > 0 && diagnostic.code === 'model/not-found') return;
    this.onDiagnostic(diagnostic);
  }
}

/** Cache key that keeps differently-tinted stacks apart. */
export function itemCacheKey(stack: ItemStack): string {
  const components = stack.components;
  if (!components || Object.keys(components).length === 0) return stack.id;
  // Only the components that can change appearance participate in the key.
  const relevant = ['minecraft:damage', 'minecraft:custom_model_data', 'minecraft:dyed_color', 'minecraft:trim'];
  const parts: string[] = [];
  for (const key of relevant) {
    const value = components[key] ?? components[key.replace('minecraft:', '')];
    if (value === undefined) continue;
    parts.push(`${key}=${JSON.stringify(value)}`);
  }
  return parts.length ? `${stack.id}|${parts.join('&')}` : stack.id;
}

/** Legacy tint table lookup, wrapped as a {@link TintSource} list. */
function legacyTintsFor(itemId: string): TintSource[] {
  const value = LEGACY_ITEM_TINTS[itemId];
  return value === undefined ? [] : [{ type: 'constant', value }];
}

/** A synthetic `builtin/generated` model for a lone sprite. */
function generatedSpriteModel(itemId: string, textureId: string): ResolvedModel {
  return {
    id: `itemframe:generated/${idPath(itemId)}`,
    textures: { layer0: textureId, particle: textureId },
    elements: null,
    display: {},
    guiLight: 'side',
    shade: true,
    ambientOcclusion: true,
    builtin: true,
    overrides: [],
  };
}

/** Normalise `textures` values, accepting `{sprite}` objects used by newer packs. */
function normalizeTextures(
  textures: RawModel['textures'],
): Record<string, string> {
  if (!textures) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(textures)) {
    if (typeof value === 'string') out[key] = value;
    else if (value && typeof value === 'object' && typeof value.sprite === 'string') {
      out[key] = value.sprite;
    }
  }
  return out;
}

/**
 * Convenience wrapper: resolve one stack end to end, reporting failures as an
 * {@link ItemFrameError}-shaped diagnostic instead of throwing.
 */
export async function resolveItemModel(
  reader: PackReader,
  stack: ItemStack,
  options: Omit<ModelResolverOptions, 'reader'> = {},
): Promise<ModelIR | null> {
  try {
    const resolver = new ModelResolver({ reader, ...options });
    return await resolver.bakeItem(stack);
  } catch (error) {
    if (error instanceof ItemFrameError) throw error;
    throw new ItemFrameError('model/invalid', String(error), { resource: stack.id });
  }
}
