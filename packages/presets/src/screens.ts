/**
 * Screen presets: definitions → live, behaving screens.
 *
 * `definitions.ts` is data. This module is the glue that turns a definition
 * into a working inventory: it maps authored slots to inventory slot
 * definitions, installs the right result provider (crafting grid → recipe
 * matching, furnace output → simulation), and — in the DOM-bound factories —
 * renders it and binds input.
 *
 * The split matters for testability: {@link createScreenModel} is DOM-free and
 * owns all the behaviour, while {@link createScreenPreset} only adds
 * `ScreenView` + `SlotBinding`. In Node (no DOM) the model can be created,
 * clicked and ticked exactly like in a browser; the test suite relies on that.
 */

import {
  ItemFrameError,
  stacksEqual,
  type ItemStack,
  type ItemStackInput,
  type StackLimitResolver,
} from '@itemframe/core';
import {
  InventoryState,
  Menu,
  type InventoryResultProvider,
  type QuickMoveRule,
  type SlotDefinition,
  type SlotId,
} from '@itemframe/inventory';
import { findRecipes, type RecipeGrid, type RecipeIndex } from '@itemframe/recipes';
import { ScreenView, SlotBinding, type PonderPrompt, type ScreenDefinition, type UiEnvironment } from '@itemframe/ui';
import type { GhostPlacement } from './recipe-book-preset.ts';
import {
  COOKING_KINDS,
  FurnaceSimulation,
  createFuelLookup,
  createSmeltLookup,
  type CookingKind,
  type FuelLookup,
  type SmeltLookup,
} from './furnace.ts';
import {
  craftingTableScreen,
  furnaceScreen,
  playerInventoryScreen,
} from './definitions.ts';

/** Furnace-family stations supported by the presets. */
export type FurnaceKind = 'furnace' | 'blast_furnace' | 'smoker';

/** Options shared by {@link createScreenModel} and {@link createScreenPreset}. */
export interface ScreenPresetOptions {
  /**
   * Use an existing inventory instead of building one from the definition.
   *
   * Screens with an engine (crafting, furnace) may borrow one too: the model
   * installs its result provider on the borrowed state and checks that every slot
   * it needs exists. Build the state with {@link createSharedInventory} when
   * several screens must show the same player stacks.
   */
  readonly inventory?: InventoryState;
  /** Initial contents for a freshly built inventory. */
  readonly items?: Readonly<Record<string, ItemStackInput>>;
  /** Custom stack-limit resolver for a freshly built inventory. */
  readonly limits?: StackLimitResolver;
  /** Recipe data for the crafting result provider and furnace smelting. */
  readonly recipeIndex?: RecipeIndex;
  /** Override the furnace fuel table (defaults to vanilla burn times). */
  readonly fuel?: FuelLookup;
  /** Override the furnace smelting table (defaults to `recipeIndex` cooking recipes). */
  readonly smelt?: SmeltLookup;
  /** Output stack limit for a furnace; defaults to the declared max stack size or 64. */
  readonly furnaceStackLimit?: number | ((result: ItemStack) => number);
  /** Fuel residues; defaults to lava bucket → bucket. */
  readonly fuelResidue?: Readonly<Record<string, ItemStackInput>>;
  /** DOM environment; ignored by {@link createScreenModel}, used by the view. */
  readonly environment?: UiEnvironment;
  /**
   * Effective GUI scale for the floating layers, when an outer `GuiLayer` scales
   * this screen rather than the view itself. Forwarded to the `SlotBinding`.
   */
  readonly getScale?: () => number;
  /**
   * Menu used by the binding. Defaults to a plain one over the screen's slots, which
   * is enough for screens whose every slot is bound to the container.
   */
  readonly menu?: Menu;
  /**
   * Show the vanilla recipe-book toggle at the container's top-left corner and call
   * this when it is pressed.
   *
   * The button only exists when the host links a book: a crafting table without a
   * recipe book should not show a dead button.
   */
  readonly onToggleRecipeBook?: () => void;
  /** Shared ponder prompt; forwarded to the binding. */
  readonly ponder?: PonderPrompt;
  /**
   * Called after every user interaction (click, quick-move, drop).
   *
   * Presets own their binding, so without this hook a host cannot play a click
   * sound or update a status line without re-implementing the binding.
   */
  readonly onInteraction?: (detail: { slotId?: string; kind: string }) => void;
}

/** The DOM-free half of a preset: container state plus any simulation. */
export interface ScreenModel {
  /** Definition this model was built from (coordinates unchanged). */
  readonly definition: ScreenDefinition;
  /** Live inventory state for the screen's slots. */
  readonly inventory: InventoryState;
  /** Furnace simulation for furnace-family screens, `undefined` for static screens. */
  readonly furnace: FurnaceSimulation | undefined;
  /**
   * Shift-click rules declared by this screen.
   *
   * Exposed because a shared inventory can only hold one rule set: a host that
   * opens a second container over the same player inventory calls
   * `inventory.setQuickMoveRules(preset.quickMoveRules)` for the active screen.
   */
  readonly quickMoveRules: readonly QuickMoveRule[];
  /**
   * The result provider this model installed on the inventory, if any.
   *
   * When two station screens borrow one inventory, opening the second overwrites
   * the first's provider; the host restores it on close with
   * `inventory.setResultProvider(preset.resultProvider)`.
   */
  readonly resultProvider: InventoryResultProvider | undefined;
  /**
   * Advance time-driven state by `ticks` (no-op for static screens).
   * Returns `true` when something visible changed.
   */
  tick(ticks?: number): boolean;
  /** Dispose the inventory the model owns (host-supplied ones are left alone). */
  dispose(): void;
}

/** A fully working screen: the model plus DOM view and input binding. */
export interface ScreenPreset extends ScreenModel {
  /** Rendered screen. */
  readonly view: ScreenView;
  /** Pointer/keyboard binding for the inventory. */
  readonly binding: SlotBinding;
  /** The menu the binding drives (replaceable quick-move, picker slots). */
  readonly menu: Menu;
  /** Reflect the linked recipe book's open state on the toggle button. */
  setRecipeBookOpen(open: boolean): void;
  /**
   * Paint a recipe ghost over the slots.
   *
   * The real grid contents are untouched: each entry is drawn in its slot with the
   * `is-ghost` wash. Used by the recipe book when the player cannot craft a recipe;
   * any click on the screen clears all ghosts.
   */
  showGhostRecipe(placements: readonly GhostPlacement[]): void;
  /** Drop every ghost preview. */
  clearGhostRecipe(): void;
}

/** A furnace preset always has its simulation. */
export interface FurnaceScreenPreset extends ScreenPreset {
  readonly furnace: FurnaceSimulation;
}

/** Crafting grid metadata read from `flags.crafting`. */
export interface CraftingGridSpec {
  readonly width: number;
  readonly height: number;
  /** Flat row-major grid slot ids. */
  readonly slots: readonly string[];
  /** Virtual result slot id. */
  readonly result: string;
}

/** Furnace slot mapping read from `flags.furnace`. */
export interface FurnaceSlotSpec {
  readonly input: string;
  readonly fuel: string;
  readonly output: string;
  /** `furnace`, `blast_furnace`, `smoker` or a modded station name. */
  readonly kind: string;
}

/** A smelting lookup that never matches; used when no recipe data was supplied. */
const NO_SMELT: SmeltLookup = { recipeFor: () => null };

/** Extract the numeric suffix of a slot id (`hotbar.4` → 4). */
function numericSuffix(id: string): number {
  const match = /(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
}

/** Map player-inventory hotbar slots, in key order (`hotbar.0` … `hotbar.8`). */
function hotbarSlots(definition: ScreenDefinition): string[] {
  return definition.slots
    .map((slot) => slot.id)
    .filter((id) => id.startsWith('hotbar.'))
    .sort((left, right) => numericSuffix(left) - numericSuffix(right));
}

/** The offhand slot id, when the definition has one. */
function offhandSlot(definition: ScreenDefinition): string | undefined {
  return definition.slots.find((slot) => slot.id === 'offhand')?.id;
}

/**
 * Convert authored placements into inventory slot definitions.
 *
 * Coordinates are intentionally dropped: the inventory state never reads x/y,
 * and keeping the same objects would tempt callers to mutate the definition.
 */
export function screenSlots(definition: ScreenDefinition): SlotDefinition[] {
  return definition.slots.map((slot) => ({
    id: slot.id,
    ...(slot.container !== undefined ? { container: slot.container } : {}),
    ...(slot.role !== undefined ? { role: slot.role } : {}),
    ...(slot.readOnly !== undefined ? { readOnly: slot.readOnly } : {}),
    // Virtual outputs are not a double-click collection source; every other slot is.
    ...(slot.role === 'result' || slot.role === 'output' ? { collectable: false } : {}),
  }));
}

/**
 * Read the crafting grid of a screen.
 *
 * Uses `flags.crafting` when present (the definitions declare it) and falls back
 * to the `craft.*` slot ids for hand-built definitions. Returns `null` for
 * screens without a crafting grid.
 */
export function readCraftingGrid(definition: ScreenDefinition): CraftingGridSpec | null {
  const flags = definition.flags?.crafting;
  if (flags && typeof flags === 'object') {
    const record = flags as Record<string, unknown>;
    const width = record.width;
    const height = record.height;
    const slots = record.slots;
    const result = record.result;
    if (
      Number.isInteger(width) &&
      (width as number) > 0 &&
      Number.isInteger(height) &&
      (height as number) > 0 &&
      Array.isArray(slots) &&
      slots.length === (width as number) * (height as number) &&
      slots.every((slot) => typeof slot === 'string') &&
      typeof result === 'string'
    ) {
      return {
        width: width as number,
        height: height as number,
        slots: slots as string[],
        result,
      };
    }
  }

  const gridSlots = definition.slots
    .map((slot) => slot.id)
    .filter((id) => /^craft\.\d+$/.test(id))
    .sort((left, right) => numericSuffix(left) - numericSuffix(right));
  const resultSlot = definition.slots.find((slot) => slot.id === 'craft.result');
  if (!resultSlot || gridSlots.length === 0) return null;
  const width = Math.sqrt(gridSlots.length);
  if (!Number.isInteger(width)) return null;
  return { width, height: width, slots: gridSlots, result: resultSlot.id };
}

/**
 * Read the furnace input/fuel/output slots of a screen.
 *
 * `flags.furnace` is authoritative; a hand-built definition can omit it and let
 * the slot roles identify the three cells.
 */
export function readFurnaceIo(definition: ScreenDefinition): FurnaceSlotSpec | null {
  const flags = definition.flags?.furnace;
  if (flags && typeof flags === 'object') {
    const record = flags as Record<string, unknown>;
    const input = record.input;
    const fuel = record.fuel;
    const output = record.output;
    if (typeof input === 'string' && typeof fuel === 'string' && typeof output === 'string') {
      return {
        input,
        fuel,
        output,
        kind: typeof record.kind === 'string' ? record.kind : 'furnace',
      };
    }
  }

  const input = definition.slots.find((slot) => slot.role === 'input')?.id;
  const fuel = definition.slots.find((slot) => slot.role === 'fuel')?.id;
  const output = definition.slots.find(
    (slot) => slot.role === 'result' || slot.role === 'output',
  )?.id;
  if (!input || !fuel || !output) return null;
  return { input, fuel, output, kind: definition.id.split(':').pop() ?? 'furnace' };
}

/** Cooking kinds a furnace-family station should understand. */
export function cookingKindsFor(kind: string): readonly CookingKind[] {
  switch (kind) {
    case 'blast_furnace':
      return ['blasting'];
    case 'smoker':
      return ['smoking'];
    case 'furnace':
      return ['smelting'];
    default:
      return COOKING_KINDS;
  }
}

/** Read the grid into recipe-matcher shape. */
function readGrid(inventory: InventoryState, spec: CraftingGridSpec): RecipeGrid {
  const rows: (string | null)[][] = [];
  for (let y = 0; y < spec.height; y += 1) {
    const row: (string | null)[] = [];
    for (let x = 0; x < spec.width; x += 1) {
      const slotId = spec.slots[y * spec.width + x];
      row.push(slotId ? (inventory.get(slotId)?.id ?? null) : null);
    }
    rows.push(row);
  }
  return { width: spec.width, height: spec.height, slots: rows };
}

/**
 * Result provider backed by recipe matching.
 *
 * `get` recomputes the match on every read, so the result slot is always in
 * sync with the grid without subscribing to inventory events. `consume` removes
 * one unit from every non-empty grid cell, which is the vanilla shaped-recipe
 * rule; shapeless recipes with multi-count ingredients are not modelled.
 */
function createCraftingProvider(
  spec: CraftingGridSpec,
  getInventory: () => InventoryState,
  recipeIndex: RecipeIndex | undefined,
): InventoryResultProvider {
  return {
    get(slotId: string): ItemStack | null {
      if (!recipeIndex || slotId !== spec.result) return null;
      const match = findRecipes(recipeIndex, readGrid(getInventory(), spec), {
        kinds: ['shaped', 'shapeless'],
        limit: 1,
      })[0];
      if (!match) return null;
      const output = match.recipe.outputs[0];
      return output ? { id: output.id, count: Math.max(1, Math.floor(output.count)) } : null;
    },
    consume(slotId: string): void {
      if (slotId !== spec.result) return;
      const inventory = getInventory();
      for (const gridSlot of spec.slots) {
        const stack = inventory.get(gridSlot);
        if (!stack) continue;
        inventory.set(gridSlot, stack.count > 1 ? { id: stack.id, count: stack.count - 1 } : null);
      }
    },
  };
}

/**
 * Result provider backed by the furnace simulation.
 *
 * The simulation owns the output stack; this provider is the read/consume seam
 * that lets `InventoryState` treat it as a virtual result slot.
 */
function createFurnaceProvider(
  spec: FurnaceSlotSpec,
  getSimulation: () => FurnaceSimulation,
): InventoryResultProvider {
  return {
    get(slotId: string): ItemStack | null {
      if (slotId !== spec.output) return null;
      const output = getSimulation().output;
      return output ? { ...output } : null;
    },
    consume(slotId: string): void {
      if (slotId !== spec.output) return;
      getSimulation().output = null;
    },
  };
}

/**
 * Build the DOM-free model of a screen: inventory state and, for furnace-family
 * definitions, a {@link FurnaceSimulation} wired to the output slot.
 *
 * The furnace's input/fuel slots are synchronised with the inventory on every
 * {@link ScreenModel.tick}: the simulation consumes them, and the model writes
 * the result back so the UI shows the fuel stack shrinking.
 */
export function createScreenModel(
  definition: ScreenDefinition,
  options: ScreenPresetOptions = {},
): ScreenModel {
  const crafting = readCraftingGrid(definition);
  const furnaceIo = readFurnaceIo(definition);
  const needsEngine = crafting !== null || furnaceIo !== null;

  // A screen with an engine can borrow an existing inventory, but only one that
  // actually has the screen's slots — otherwise its result provider would dangle
  // over slots that do not exist and every craft would silently fail.
  if (options.inventory !== undefined && needsEngine) {
    const available = new Set(options.inventory.slotIds);
    const missing = screenSlots(definition).filter((slot) => !available.has(slot.id));
    if (missing.length > 0) {
      throw new ItemFrameError(
        'core/invalid-argument',
        `Inventory is missing ${missing.length} slot(s) required by "${definition.id}": ${missing
          .map((slot) => slot.id)
          .join(', ')}`,
        { resource: definition.id },
      );
    }
  }

  // Late-bound references: the result provider is passed to the InventoryState
  // constructor but needs to read the state (crafting) / simulation (furnace).
  let state: InventoryState = null as unknown as InventoryState;
  let furnace: FurnaceSimulation | undefined;

  if (furnaceIo !== null) {
    const smelt =
      options.smelt ??
      (options.recipeIndex
        ? createSmeltLookup(options.recipeIndex, { kinds: cookingKindsFor(furnaceIo.kind) })
        : NO_SMELT);
    furnace = new FurnaceSimulation({
      fuel: options.fuel ?? createFuelLookup(),
      smelt,
      stackLimit: options.furnaceStackLimit,
      fuelResidue: options.fuelResidue,
    });
  }

  let resultProvider: InventoryResultProvider | undefined;
  if (crafting !== null) {
    resultProvider = createCraftingProvider(crafting, () => state, options.recipeIndex);
  } else if (furnaceIo !== null && furnace !== undefined) {
    resultProvider = createFurnaceProvider(furnaceIo, () => furnace as FurnaceSimulation);
  }

  const ownsInventory = options.inventory === undefined;
  // Attaching the engine to a borrowed inventory is exactly what
  // `setResultProvider` exists for: the stacks stay where they are (no copying,
  // which is what "one player inventory, many screens" requires).
  if (!ownsInventory && resultProvider !== undefined) {
    options.inventory!.setResultProvider(resultProvider);
  }
  state =
    options.inventory ??
    new InventoryState({
      slots: screenSlots(definition),
      quickMove: definition.quickMove,
      items: options.items,
      limits: options.limits,
      resultProvider,
      hotbar: hotbarSlots(definition),
      offhand: offhandSlot(definition),
    });

  // Tick plumbing -----------------------------------------------------------
  let tick = (_ticks?: number): boolean => false;
  if (furnaceIo !== null && furnace !== undefined) {
    const simulation = furnace;
    const spec = furnaceIo;
    tick = (ticks = 1): boolean => {
      const inputBefore = state.get(spec.input);
      const fuelBefore = state.get(spec.fuel);
      const outputBefore = simulation.output;
      const progressBefore = simulation.cookProgress;
      const burnBefore = simulation.burnTime;
      const experienceBefore = simulation.experience;

      simulation.input = inputBefore;
      simulation.fuel = fuelBefore;
      simulation.tick(ticks);

      // Write consumed stacks back; `set` fires the change events the UI binds
      // to, which is why a tick that only changed fuel still repaints.
      if (!stacksEqual(state.get(spec.input), simulation.input)) {
        state.set(spec.input, simulation.input);
      }
      if (!stacksEqual(state.get(spec.fuel), simulation.fuel)) {
        state.set(spec.fuel, simulation.fuel);
      }

      return (
        !stacksEqual(outputBefore, simulation.output) ||
        !stacksEqual(inputBefore, simulation.input) ||
        !stacksEqual(fuelBefore, simulation.fuel) ||
        simulation.cookProgress !== progressBefore ||
        simulation.burnTime !== burnBefore ||
        simulation.experience !== experienceBefore
      );
    };
  }

  return {
    definition,
    inventory: state,
    furnace,
    quickMoveRules: normalizeRules(definition.quickMove),
    resultProvider,
    tick,
    dispose: () => {
      // A host-supplied inventory belongs to the host; dispose only our own.
      if (ownsInventory) state.dispose();
    },
  };
}

/**
 * The vanilla recipe-book toggle: a 20×18 sprite button at the container's top-left.
 *
 * It is DOM chrome rather than a slot, so it lives in the preset instead of the
 * definition (the definition stays data-only). The sprite is cropped from the same
 * sheet the book uses, and the hovered frame is a second sprite in 26.4.
 */
function createRecipeBookButton(
  view: ScreenView,
  environment: UiEnvironment | undefined,
  onToggle: () => void,
): { setOpen(open: boolean): void } {
  const el = view.el.ownerDocument.createElement('button');
  el.type = 'button';
  el.title = '配方书';
  el.setAttribute('aria-label', '配方书');
  el.style.cssText = [
    'position:absolute',
    'left:5px',
    'top:34px',
    'width:20px',
    'height:18px',
    'padding:0',
    'border:0',
    'background:transparent center / 20px 18px no-repeat',
    'image-rendering:pixelated',
    'cursor:pointer',
    'z-index:1',
  ].join(';');
  const apply = (id: string): void => {
    void environment?.resolveImageUrl?.(id).then((url) => {
      if (url) el.style.backgroundImage = `url("${url}")`;
    });
  };
  apply('minecraft:gui/sprites/recipe_book/button');
  el.addEventListener('pointerenter', () => apply('minecraft:gui/sprites/recipe_book/button_highlighted'));
  el.addEventListener('pointerleave', () => apply('minecraft:gui/sprites/recipe_book/button'));
  el.addEventListener('click', (event) => {
    event.preventDefault();
    onToggle();
  });
  // The view's gui layer is the authored 176×166 coordinate system.
  view.gui.append(el);
  return {
    setOpen(open: boolean): void {
      el.setAttribute('aria-pressed', String(open));
    },
  };
}

/** The environment a preset was built with, for widget chrome. */
function environmentFor(options: ScreenPresetOptions): UiEnvironment | undefined {
  return options.environment;
}

/**
 * Normalise a definition's shift-click rules.
 *
 * Kept separate from `InventoryState` because a model built on a *shared*
 * inventory still has to report its own rules: the state's copy belongs to
 * whichever container constructed it.
 */
function normalizeRules(rules: ScreenDefinition['quickMove']): readonly QuickMoveRule[] {
  if (!rules || rules.length === 0) return [];
  return rules.map((rule) => ({
    sources: Object.freeze([...rule.sources]),
    targets: Object.freeze(rule.targets.map((target) => Object.freeze([...target]))),
  }));
}

/**
 * Build one inventory shared by several container screens.
 *
 * A page that shows a crafting table and opens a furnace overlay over it needs a
 * single player inventory, not two copies of one: otherwise moving an item in one
 * screen leaves the other stale. The union of every screen's slots is created
 * here, and each preset borrows it through `options.inventory`.
 *
 * Shift-click rules are *not* merged (they contradict each other across screens);
 * the host calls `inventory.setQuickMoveRules(preset.quickMoveRules)` when the
 * active container changes.
 */
export function createSharedInventory(
  definitions: readonly ScreenDefinition[],
  options: {
    readonly limits?: StackLimitResolver;
    readonly hotbar?: readonly string[];
    readonly offhand?: string;
    readonly items?: Readonly<Record<string, ItemStackInput | ItemStack | null>>;
  } = {},
): InventoryState {
  const slots: SlotDefinition[] = [];
  const seen = new Set<string>();
  const hotbar: string[] = [];
  for (const definition of definitions) {
    for (const slot of screenSlots(definition)) {
      if (seen.has(slot.id)) continue;
      seen.add(slot.id);
      slots.push(slot);
    }
    if (options.hotbar === undefined) {
      for (const slotId of hotbarSlots(definition)) if (!hotbar.includes(slotId)) hotbar.push(slotId);
    }
  }
  const offhand = options.offhand ?? definitions.map(offhandSlot).find((slotId) => slotId !== undefined);
  return new InventoryState({
    slots,
    items: options.items,
    ...(options.limits ? { limits: options.limits } : {}),
    ...(hotbar.length > 0 ? { hotbar } : {}),
    ...(offhand !== undefined ? { offhand } : {}),
  });
}

/**
 * Build a complete screen: model + rendered view + input binding.
 *
 * Requires a DOM (`document`/`window`) unless `options.environment.document`
 * supplies one.
 */
export function createScreenPreset(
  definition: ScreenDefinition,
  options: ScreenPresetOptions = {},
): ScreenPreset {
  const model = createScreenModel(definition, options);
  const view = new ScreenView({
    definition,
    environment: options.environment,
    getStack: (slotId) => model.inventory.get(slotId),
  });
  const menu =
    options.menu ??
    new Menu({
      slots: definition.slots.map((slot) => ({ id: slot.id })),
      inventory: model.inventory,
      // Shift-click follows *this screen's* rules. A shared inventory can only hold
      // one rule set at a time, so the provider installs this screen's rules for the
      // duration of the call instead of depending on whoever built the inventory.
      quickMove: (slotId) => {
        const inventory = model.inventory;
        const previous = inventory.quickMoveRules;
        inventory.setQuickMoveRules(model.quickMoveRules);
        try {
          return inventory.quickMove(slotId);
        } finally {
          inventory.setQuickMoveRules(previous);
        }
      },
    });
  const recipeBookButton = options.onToggleRecipeBook
    ? createRecipeBookButton(view, environmentFor(options), options.onToggleRecipeBook)
    : null;
  const binding = new SlotBinding({
    view,
    menu,
    ...(options.ponder ? { ponder: options.ponder } : {}),
    ...(options.getScale ? { getScale: options.getScale } : {}),
    ...(options.onInteraction ? { onInteraction: options.onInteraction } : {}),
  });

  /** Push the simulation's burn/cook fractions into the definition's widgets. */
  const syncProgress = (): void => {
    const furnace = model.furnace;
    if (!furnace) return;
    view.setProgress('furnace.lit', furnace.burnTotal > 0 ? furnace.burnTime / furnace.burnTotal : 0);
    view.setProgress('furnace.cook', furnace.cookTotal > 0 ? furnace.cookProgress / furnace.cookTotal : 0);
  };
  syncProgress();

  // A ghost preview is display-only: paint it over the widgets and never touch the
  // inventory. A pointer-down anywhere on the screen clears it (the original cleared
  // ghosts on any crafting-GUI pointer-down).
  const ghostSlots: SlotId[] = [];
  const clearGhostRecipe = (): void => {
    if (ghostSlots.length === 0) return;
    ghostSlots.length = 0;
    view.clearDisplayStacks();
  };
  const showGhostRecipe = (placements: readonly GhostPlacement[]): void => {
    clearGhostRecipe();
    for (const entry of placements) {
      view.setDisplayStack(entry.slotId, entry.item, { ghost: true });
      ghostSlots.push(entry.slotId);
    }
  };
  view.el.addEventListener('pointerdown', clearGhostRecipe);

  return {
    definition,
    inventory: model.inventory,
    furnace: model.furnace,
    view,
    binding,
    quickMoveRules: model.quickMoveRules,
    resultProvider: model.resultProvider,
    menu,
    setRecipeBookOpen: (open: boolean) => recipeBookButton?.setOpen(open),
    showGhostRecipe,
    clearGhostRecipe,
    tick: (ticks = 1): boolean => {
      const changed = model.tick(ticks);
      // Output slots are virtual: a simulation tick can change them without an
      // inventory event, so the view has to be refreshed explicitly.
      if (changed) view.refresh();
      // The flame and arrow change every tick, independently of the stacks.
      syncProgress();
      return changed;
    },
    dispose: () => {
      binding.dispose();
      view.dispose();
      model.dispose();
    },
  };
}

/** Survival player inventory: armor, 2×2 crafting grid, offhand, main + hotbar. */
export function createPlayerInventoryPreset(options: ScreenPresetOptions = {}): ScreenPreset {
  return createScreenPreset(playerInventoryScreen(), options);
}

/** 3×3 crafting table whose result comes from the recipe index. */
export function createCraftingTablePreset(options: ScreenPresetOptions = {}): ScreenPreset {
  return createScreenPreset(craftingTableScreen(), options);
}

/**
 * Furnace-family screen with a live simulation.
 *
 * The smelting lookup is built from `recipeIndex` and restricted to the station's
 * cooking kind, so a blast furnace consumes only blasting recipes (100 ticks)
 * and a smoker only smoking recipes.
 */
export function createFurnacePreset(
  kind: FurnaceKind = 'furnace',
  options: ScreenPresetOptions = {},
): FurnaceScreenPreset {
  const preset = createScreenPreset(furnaceScreen(kind), options);
  if (!preset.furnace) {
    // Unreachable: `furnaceScreen` always declares the furnace flags.
    throw new ItemFrameError(
      'core/invalid-argument',
      `Definition for "${kind}" has no furnace slots`,
      { resource: kind },
    );
  }
  return preset as FurnaceScreenPreset;
}
