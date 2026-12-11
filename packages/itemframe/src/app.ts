/**
 * `createItemFrame` — the assembled library.
 *
 * Everything below this file is a focused package. This file is the only place
 * that wires them together, and it does so in one direction:
 *
 * ```
 * packs → reader → textures ─┐
 *                  models  ───┼→ renderer ─┐
 *                  locale  ───┤            ├→ screens / icons
 *                  recipes ───┘            │
 *                  inventory ──────────────┘
 * ```
 *
 * Two properties matter and are easy to lose:
 *
 * 1. **Nothing is global.** Two apps on one page have separate readers, caches,
 *    locales and inventories. The only shared state is the injected stylesheet,
 *    which is idempotent by design.
 * 2. **Disposal is complete.** `app.dispose()` disposes the renderer (and with it
 *    every icon), the texture provider, every open screen, and the inventory.
 */

import {
  DisposableStore,
  Locale,
  Registry,
  StackLimitResolver,
  createStackLimitResolver,
  normalizeId,
  normalizeStack,
  type Disposable,
  type ItemStack,
  type ItemStackInput,
  type TextComponent,
} from '@itemframe/core';
import {
  createPackReader,
  createResourcePack,
  type PackReader,
} from '@itemframe/assets';
import { ModelResolver } from '@itemframe/model';
import { ItemRenderer, TextureProvider, type RenderBackend } from '@itemframe/render';
import {
  InventoryState,
  type InventoryEventMap,
  type InventoryStateOptions,
  type QuickMoveRule,
  type SlotDefinition,
} from '@itemframe/inventory';
import {
  ScreenView,
  SlotBinding,
  TooltipController,
  type IconHandle,
  type ScreenDefinition,
  type UiEnvironment,
} from '@itemframe/ui';
import {
  builtinScreens,
  createScreenModel,
  createScreenPreset,
  type ScreenModel,
  type ScreenPreset,
} from '@itemframe/presets';

import { createPackSource, type ItemFrameDiagnostic, type PackInputLike } from './packs.ts';
import { loadRecipeIndex, type CraftingConfig, type RecipeRuntime } from './recipe-index.ts';

/** Options for `createItemFrame`. */
export interface ItemFrameOptions {
  /** Packs, lowest priority first. A PackSource may be passed directly. */
  readonly packs: readonly PackInputLike[];
  /** UI locale. Defaults to `en_us`. */
  readonly locale?: string;
  /** Default renderer backend. Defaults to `canvas`. */
  readonly renderer?: RenderBackend;
  /** Device pixel ratio override; defaults to the platform value. */
  readonly devicePixelRatio?: number;
  /** Called for every non-fatal problem. */
  readonly onDiagnostic?: (diagnostic: ItemFrameDiagnostic) => void;
  /** Skip loading `index/recipes.json` even if the pack has one. */
  readonly recipes?: boolean;
  /** Extra screens registered at construction time. */
  readonly screens?: readonly ScreenDefinition[];
  /** Freeze animated textures (also implied by `prefers-reduced-motion`). */
  readonly reducedMotion?: boolean;
  /**
   * Extra stack-limit entries, merged over `index/stack-limits.json`.
   *
   * Minecraft does not ship stack sizes as data — they live in the item
   * components, which are code. A host that knows its game version can therefore
   * supply the table itself; ids may be bare (`diamond_sword`) or namespaced.
   */
  readonly stackLimits?: Readonly<Record<string, number>>;
}

/** Options for {@link ItemFrameApp.openScreen}. */
export interface OpenScreenOptions {
  /** Reuse an existing inventory instead of creating one from the screen. */
  readonly inventory?: InventoryState;
  /** Show item tooltips. Defaults to `true`. */
  readonly tooltip?: boolean;
}

/** Options for {@link ItemFrameApp.createInventory}. */
export interface CreateInventoryOptions extends Partial<InventoryStateOptions> {
  /** Screen definition to derive slots from when `slots` is omitted. */
  readonly screen?: string;
}

/** A screen that has been mounted. */
export interface ScreenHandle extends Disposable {
  readonly id: string;
  readonly definition: ScreenDefinition;
  /** Root element; append it wherever you want the GUI. */
  readonly el: HTMLElement;
  readonly view: ScreenView;
  readonly inventory: InventoryState;
  readonly binding: SlotBinding;
  /** The DOM-free half: container state plus any simulation (furnace). */
  readonly model: ScreenModel;
  readonly events: InventoryState['events'];
  /**
   * Advance time-driven state (furnace cooking) by `ticks`.
   * Returns `true` when something visible changed. Static screens return `false`.
   */
  tick(ticks?: number): boolean;
  /** Subscribe to an inventory event; the disposable detaches it. */
  on<K extends keyof InventoryEventMap>(
    type: K,
    listener: (event: InventoryEventMap[K]) => void,
  ): Disposable;
  /** Rescale the GUI to fit a container. */
  fit(container: HTMLElement): number;
}

/** The assembled library instance. */
export class ItemFrameApp implements Disposable {
  readonly reader: PackReader;
  readonly models: ModelResolver;
  readonly textures: TextureProvider;
  readonly renderer: ItemRenderer;
  readonly locale: Locale;
  readonly limits: StackLimitResolver;
  readonly screens = new Registry<ScreenDefinition>({
    name: 'screens',
    duplicatePolicy: 'replace',
  });
  readonly recipes: Awaited<ReturnType<typeof loadRecipeIndex>>;

  private readonly disposables = new DisposableStore();
  private readonly openScreens = new Set<ScreenHandleImpl>();
  /** Models created by `createInventory` that nobody else disposes. */
  private readonly standaloneModels = new Set<ScreenModel>();
  private readonly imageUrls = new Map<string, Promise<string | null>>();
  private readonly objectUrls = new Set<string>();
  private readonly environment: UiEnvironment;
  private disposed = false;
  private readonly options: ItemFrameOptions;

  private constructor(
    options: ItemFrameOptions,
    parts: {
      reader: PackReader;
      models: ModelResolver;
      textures: TextureProvider;
      renderer: ItemRenderer;
      locale: Locale;
      limits: StackLimitResolver;
      recipes: Awaited<ReturnType<typeof loadRecipeIndex>>;
    },
  ) {
    this.options = options;
    this.reader = parts.reader;
    this.models = parts.models;
    this.textures = parts.textures;
    this.renderer = parts.renderer;
    this.locale = parts.locale;
    this.limits = parts.limits;
    this.recipes = parts.recipes;

    for (const definition of builtinScreens()) this.screens.register(definition.id, definition);
    for (const definition of options.screens ?? []) this.screens.register(definition.id, definition);

    this.disposables.add(this.renderer);
    this.disposables.add(this.textures);

    this.environment = {
      createIcon: (stack, iconOptions) =>
        this.renderer.createElement(stack, {
          size: iconOptions?.size ?? 16,
          context: (iconOptions?.context as never) ?? 'gui',
        }) as unknown as IconHandle,
      resolveImageUrl: (textureId) => this.resolveImageUrl(textureId),
      locale: this.locale,
      onDiagnostic: (diagnostic) =>
        this.report({ source: 'render', code: diagnostic.code, message: diagnostic.message }),
    };
  }

  /** Build an app from options. Prefer this over the constructor. */
  static async create(options: ItemFrameOptions): Promise<ItemFrameApp> {
    const report = (diagnostic: ItemFrameDiagnostic) => options.onDiagnostic?.(diagnostic);

    const sources = [];
    for (const input of options.packs) {
      sources.push(await createPackSource(input, { onDiagnostic: report }));
    }
    if (sources.length === 0) {
      throw new Error('createItemFrame: at least one pack is required');
    }

    const packs = [];
    for (const source of sources) packs.push(await createResourcePack(source));

    const reader = createPackReader({
      packs,
      onDiagnostic: (diagnostic) =>
        report({
          source: 'packs',
          code: diagnostic.code,
          message: diagnostic.message,
          resource: diagnostic.path,
        }),
    });

    const textures = new TextureProvider(reader, {
      onDiagnostic: (diagnostic) =>
        report({ source: 'textures', code: diagnostic.code, message: diagnostic.message }),
    });

    // The pack index lists every model the packs contain. Feeding it to the resolver
    // keeps the item fallback chain from probing (and 404-ing) models that are not
    // shipped; packs without the index keep the old probing behaviour.
    const knownModels = await reader.readJSON<string[]>('index/models.json');

    const models = new ModelResolver({
      reader,
      ...(Array.isArray(knownModels) && knownModels.length > 0 ? { knownModels } : {}),
      onDiagnostic: (diagnostic) =>
        report({
          source: 'models',
          code: diagnostic.code,
          message: diagnostic.message,
          resource: diagnostic.resource,
        }),
    });

    const renderer = new ItemRenderer({
      textures,
      models,
      backend: options.renderer ?? 'canvas',
      dpr: options.devicePixelRatio,
      reducedMotion: options.reducedMotion,
      onDiagnostic: (diagnostic) =>
        report({
          source: 'render',
          code: diagnostic.code,
          message: diagnostic.message,
          resource: diagnostic.resource,
        }),
    });

    const [locale, limits, recipes] = await Promise.all([
      loadLocale(reader, options.locale ?? 'en_us'),
      loadStackLimits(reader, options.stackLimits),
      options.recipes === false ? Promise.resolve(null) : loadRecipeIndex(reader),
    ]);

    return new ItemFrameApp(options, { reader, models, textures, renderer, locale, limits, recipes });
  }

  /**
   * Normalise loose input into a stack.
   *
   * Returns `null` for empty input and for malformed ids instead of throwing:
   * this is the convenience path hosts use with user-supplied data, and one bad
   * row in a config should not take a page down.
   */
  createStack(input: ItemStackInput): ItemStack | null {
    try {
      return normalizeStack(input);
    } catch {
      return null;
    }
  }

  /**
   * Create an icon element.
   *
   * ```ts
   * document.body.append(app.createIcon({ id: 'minecraft:diamond' }).el);
   * ```
   */
  createIcon(
    input: ItemStackInput | { readonly id: string },
    options: { size?: number; context?: string } = {},
  ): IconHandle {
    const stack = this.createStack(input as ItemStackInput);
    return this.renderer.createElement(stack, {
      size: options.size ?? 16,
      context: (options.context as never) ?? 'gui',
    }) as unknown as IconHandle;
  }

  /** Create a standalone inventory from a screen definition or explicit slots. */
  createInventory(options: CreateInventoryOptions = {}): InventoryState {
    const definition = options.screen ? this.screens.get(options.screen) : undefined;
    if (definition) {
      // Delegate to the preset layer so crafting grids get their recipe provider
      // and furnace screens get their simulation, instead of a bare slot bag.
      const model = createScreenModel(definition, this.presetOptions(options));
      this.standaloneModels.add(model);
      return model.inventory;
    }

    const slots: SlotDefinition[] = options.slots ? [...options.slots] : [];
    if (slots.length === 0) {
      throw new Error('createInventory: pass slots or a screen id with slots');
    }
    const state = new InventoryState({
      ...options,
      slots,
      limits: options.limits ?? this.limits,
      quickMove: options.quickMove ?? [],
    });
    this.disposables.add(state);
    return state;
  }

  /**
   * Open a screen by id.
   *
   * Composition lives in `@itemframe/presets`: the umbrella only supplies the
   * environment, the resolved limits and the recipe index. Keeping it that way
   * means a preset behaves identically whether it was opened here or built by
   * hand with `createScreenPreset`.
   */
  openScreen(id: string, options: OpenScreenOptions = {}): ScreenHandle {
    const definition = this.screens.require(id);

    const preset = createScreenPreset(definition, {
      ...this.presetOptions(options),
      ...(options.tooltip === false ? {} : {}),
    });

    const handle = new ScreenHandleImpl(definition, preset, () =>
      this.openScreens.delete(handle),
    );
    this.openScreens.add(handle);
    return handle;
  }

  /** Options shared by `createInventory` and `openScreen`. */
  private presetOptions(options: Partial<CreateInventoryOptions> & OpenScreenOptions) {
    return {
      ...(options.inventory ? { inventory: options.inventory } : {}),
      ...(options.slots ? { slots: options.slots } : {}),
      ...(options.items ? { items: options.items } : {}),
      limits: options.limits ?? this.limits,
      ...(this.recipes ? { recipeIndex: this.recipes.index } : {}),
      environment: this.environment,
    };
  }

  /** Register or replace a screen definition. */
  registerScreen(definition: ScreenDefinition): void {
    this.screens.register(definition.id, definition);
  }

  /** All registered screen ids. */
  screenIds(): string[] {
    return this.screens.keys();
  }

  /**
   * Resolve a texture id to an object URL, for CSS backgrounds.
   *
   * GUI backgrounds are `<img>`/`background-image`, not canvases, so they need a
   * URL rather than pixels. Object URLs are cached and revoked on `dispose()`:
   * creating one per slot per repaint leaks megabytes on a long-lived page.
   */
  async resolveImageUrl(textureId: string): Promise<string | null> {
    const normalized = textureId.includes(':') ? textureId : `minecraft:${textureId}`;
    const cached = this.imageUrls.get(normalized);
    if (cached) return cached;

    const pending = (async () => {
      const bytes = await this.reader.texture(normalized);
      if (!bytes) return null;
      const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: 'image/png' }));
      this.objectUrls.add(url);
      return url;
    })();

    this.imageUrls.set(normalized, pending);
    return pending;
  }

  /** Translate a key through the loaded locale. */
  translate(key: string, fallback?: string): string {
    return this.locale.translate(key, undefined, fallback ? { fallbackText: fallback } : {});
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const handle of [...this.openScreens]) handle.dispose();
    this.openScreens.clear();
    for (const model of this.standaloneModels) model.dispose();
    this.standaloneModels.clear();
    this.disposables.dispose();
    this.models.invalidate();
    for (const url of this.objectUrls) URL.revokeObjectURL(url);
    this.objectUrls.clear();
    this.imageUrls.clear();
  }

  // ------------------------------------------------------------- internals

  private report(diagnostic: ItemFrameDiagnostic): void {
    this.options.onDiagnostic?.(diagnostic);
  }
}

/** Create an ItemFrame app. */
export function createItemFrame(options: ItemFrameOptions): Promise<ItemFrameApp> {
  return ItemFrameApp.create(options);
}

/** Concrete screen handle: a thin wrapper around a preset. */
class ScreenHandleImpl implements ScreenHandle {
  private disposed = false;

  readonly definition: ScreenDefinition;
  readonly preset: ScreenPreset;
  private readonly onDispose: () => void;

  // Declared as fields rather than constructor parameter properties: Node's
  // type stripper cannot erase parameter properties, and the library's test
  // runner executes the sources directly.
  constructor(definition: ScreenDefinition, preset: ScreenPreset, onDispose: () => void) {
    this.definition = definition;
    this.preset = preset;
    this.onDispose = onDispose;
  }

  get id(): string {
    return this.definition.id;
  }

  get el(): HTMLElement {
    return this.preset.view.el;
  }

  get view(): ScreenView {
    return this.preset.view;
  }

  get inventory(): InventoryState {
    return this.preset.inventory;
  }

  get binding(): SlotBinding {
    return this.preset.binding;
  }

  get model(): ScreenModel {
    return this.preset;
  }

  get events(): InventoryState['events'] {
    return this.preset.inventory.events;
  }

  tick(ticks = 1): boolean {
    return this.preset.tick(ticks);
  }

  on<K extends keyof InventoryEventMap>(
    type: K,
    listener: (event: InventoryEventMap[K]) => void,
  ): Disposable {
    return this.inventory.events.on(type, listener);
  }

  fit(container: HTMLElement): number {
    return this.view.fitTo(container);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // The preset owns its view, binding and the inventory it created; host
    // supplied inventories are left alone, which is what `ScreenModel.dispose`
    // guarantees.
    this.preset.dispose();
    this.onDispose();
  }
}

/** Load a locale from the prebuilt index, falling back to per-namespace lang files. */
async function loadLocale(reader: PackReader, localeId: string): Promise<Locale> {
  const locale = new Locale({ locale: localeId, fallback: 'en_us' });

  const indexed = await reader.readJSON<Record<string, string>>(`index/names.${localeId}.json`);
  if (indexed) {
    locale.add('minecraft', localeId, indexed);
    return locale;
  }

  for (const namespace of await reader.listNamespaces()) {
    for (const candidate of [localeId, 'en_us']) {
      const data = await reader.language(namespace, candidate);
      if (data) locale.add(namespace, candidate, data);
    }
  }
  return locale;
}

/**
 * Load stack limits from the prebuilt index, then layer the host's table on top.
 *
 * Keys are normalised, because tables in the wild are written with bare ids
 * (`diamond_sword`) while the runtime always asks with namespaced ones.
 */
async function loadStackLimits(
  reader: PackReader,
  override?: Readonly<Record<string, number>>,
): Promise<StackLimitResolver> {
  const resolver = createStackLimitResolver();
  const indexed = await reader.readJSON<Record<string, number>>('index/stack-limits.json');
  if (indexed) resolver.addLimits(indexed);
  if (override) resolver.addLimits(normalizeLimitKeys(override));
  return resolver;
}

/** Namespace every key of a stack-limit table. */
export function normalizeLimitKeys(
  limits: Readonly<Record<string, number>>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, value] of Object.entries(limits)) {
    if (!Number.isFinite(value) || value <= 0) continue;
    try {
      out[normalizeId(id)] = Math.floor(value);
    } catch {
      // A malformed id in a user table must not break the whole app.
    }
  }
  return out;
}

/** Normalise an id for display in diagnostics. */
export function describeId(id: string): string {
  try {
    return normalizeId(id);
  } catch {
    return id;
  }
}

/** Re-exported so hosts can type their own screen titles. */
export type { TextComponent, QuickMoveRule };
