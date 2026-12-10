/**
 * Shared fixtures for the inventory tests.
 *
 * The state machine is intentionally data-driven, so most tests share one small
 * "player + crafting" inventory: four main slots, two hotbar slots, a 2×2
 * crafting grid with a result slot, and an offhand. Tests that need different
 * routing or slot flags build a custom state instead.
 */

import { normalizeId, normalizeStack, type ItemStack } from '@itemframe/core';

import {
  InventoryState,
  type InventoryResultProvider,
  type InventoryStateOptions,
  type QuickMoveRule,
  type SlotDefinition,
  type SlotId,
} from '../src/index.ts';

/** Build an expected stack; ids are normalised like the inventory does. */
export function stack(id: string, count = 1): ItemStack {
  return normalizeStack([id, count])!;
}

export const MAIN = ['main.0', 'main.1', 'main.2', 'main.3'] as const;
export const HOTBAR = ['hotbar.0', 'hotbar.1'] as const;
export const CRAFT = ['craft.0', 'craft.1', 'craft.2', 'craft.3'] as const;
export const RESULT = 'craft.result';
export const OFFHAND = 'offhand';
export const STORAGE = [...MAIN, ...HOTBAR];

/** Map ids to slot definitions with shared extra options. */
export function slotList(ids: readonly string[], options: Omit<SlotDefinition, 'id'> = {}): SlotDefinition[] {
  return ids.map((id) => ({ id, ...options }));
}

/** The standard slot set used by most tests. */
export function baseSlots(extra: SlotDefinition[] = []): SlotDefinition[] {
  return [
    ...slotList(MAIN, { container: 'player', role: 'player-inventory' }),
    ...slotList(HOTBAR, { container: 'player', role: 'player-inventory' }),
    ...slotList(CRAFT, { container: 'craft' }),
    { id: RESULT, container: 'craft', role: 'result', readOnly: true },
    { id: OFFHAND, container: 'player', role: 'offhand' },
    ...extra,
  ];
}

/** Standard routing: craft → player, result → player, player → craft. */
export function baseRules(): QuickMoveRule[] {
  return [
    { sources: CRAFT, targets: [STORAGE] },
    { sources: [RESULT], targets: [STORAGE] },
    { sources: [...STORAGE, OFFHAND], targets: [CRAFT] },
  ];
}

/** The standard state used by interaction tests. */
export function makeState(overrides: Partial<InventoryStateOptions> = {}): InventoryState {
  return new InventoryState({
    slots: baseSlots(),
    quickMove: baseRules(),
    hotbar: [...HOTBAR],
    offhand: OFFHAND,
    ...overrides,
  });
}

/** A state with exactly the given slots and no routing unless specified. */
export function makeCustomState(options: InventoryStateOptions): InventoryState {
  return new InventoryState({ quickMove: [], ...options });
}

/** A recipe stub: `inputs` are consumed per craft, `output` is the result. */
export interface StubRecipe {
  readonly inputs: Readonly<Record<SlotId, { readonly id: string; readonly count: number }>>;
  readonly output: ItemStack;
}

/** Classic test recipe: two oak planks become one stick. */
export const PLANKS_TO_STICK: StubRecipe = {
  inputs: {
    'craft.0': { id: 'minecraft:oak_planks', count: 1 },
    'craft.1': { id: 'minecraft:oak_planks', count: 1 },
  },
  output: stack('stick'),
};

/**
 * A provider that derives its result from the state it is attached to.
 *
 * The state is passed as a getter because the provider has to exist before the
 * state that owns it — the same wiring a real recipe engine uses.
 */
export function createProvider(
  getState: () => InventoryState,
  recipe: StubRecipe = PLANKS_TO_STICK,
  resultSlotId: SlotId = RESULT,
): InventoryResultProvider {
  return {
    get(slotId: SlotId): ItemStack | null {
      if (slotId !== resultSlotId) return null;
      const state = getState();
      for (const [inputSlot, input] of Object.entries(recipe.inputs)) {
        const inputStack = state.get(inputSlot);
        if (!inputStack || inputStack.id !== normalizeId(input.id) || inputStack.count < input.count) {
          return null;
        }
      }
      return stack(recipe.output.id, recipe.output.count);
    },
    consume(slotId: SlotId): void {
      if (slotId !== resultSlotId) return;
      const state = getState();
      for (const [inputSlot, input] of Object.entries(recipe.inputs)) {
        const inputStack = state.get(inputSlot);
        if (!inputStack) continue;
        const remaining = inputStack.count - input.count;
        state.set(inputSlot, remaining > 0 ? { ...inputStack, count: remaining } : null, 'take-result');
      }
    },
  };
}

/** Build a standard state with a working result provider wired in. */
export function makeCraftingState(
  overrides: Partial<InventoryStateOptions> = {},
  recipe: StubRecipe = PLANKS_TO_STICK,
): { state: InventoryState; provider: InventoryResultProvider } {
  let current: InventoryState | null = null;
  const provider = createProvider(() => current as InventoryState, recipe);
  current = makeState({ resultProvider: provider, ...overrides });
  return { state: current, provider };
}

/** Record emitted events in order; call `dispose()` when done. */
export function recordEvents(state: InventoryState): {
  readonly log: { readonly name: string; readonly payload: Record<string, unknown> }[];
  readonly names: () => string[];
  readonly count: (name: string) => number;
  readonly dispose: () => void;
} {
  const log: { name: string; payload: Record<string, unknown> }[] = [];
  const disposables = [
    state.events.on('slot:click', (payload) => {
      log.push({ name: 'slot:click', payload: payload as unknown as Record<string, unknown> });
    }),
    state.events.on('slot:change', (payload) => {
      log.push({ name: 'slot:change', payload: payload as unknown as Record<string, unknown> });
    }),
    state.events.on('held:change', (payload) => {
      log.push({ name: 'held:change', payload: payload as unknown as Record<string, unknown> });
    }),
    state.events.on('result:taken', (payload) => {
      log.push({ name: 'result:taken', payload: payload as unknown as Record<string, unknown> });
    }),
    state.events.on('changed', (payload) => {
      log.push({ name: 'changed', payload: payload as unknown as Record<string, unknown> });
    }),
  ];
  return {
    log,
    names: () => log.map((entry) => entry.name),
    count: (name) => log.filter((entry) => entry.name === name).length,
    dispose: () => {
      for (const disposable of disposables) disposable.dispose();
    },
  };
}
