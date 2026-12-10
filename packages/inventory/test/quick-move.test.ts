import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { ItemStack } from '@itemframe/core';

import { InventoryState } from '../src/index.ts';
import {
  RESULT,
  makeCraftingState,
  makeCustomState,
  makeState,
  stack,
} from './helpers.ts';

/** Recipe stub producing four sticks from two planks per craft. */
function fourSticksRecipe(initialPlanks: number): {
  state: InventoryState;
  provider: { get(slotId: string): ItemStack | null; consume(slotId: string): void };
} {
  let state: InventoryState | null = null;
  const provider = {
    get(slotId: string): ItemStack | null {
      if (slotId !== RESULT || !state) return null;
      if (!state.get('craft.0') || !state.get('craft.1')) return null;
      return stack('stick', 4);
    },
    consume(slotId: string): void {
      if (slotId !== RESULT || !state) return;
      for (const inputSlot of ['craft.0', 'craft.1']) {
        const input = state.get(inputSlot)!;
        const remaining = input.count - 1;
        state.set(inputSlot, remaining > 0 ? { ...input, count: remaining } : null, 'take-result');
      }
    },
  };
  state = new InventoryState({
    slots: [
      { id: 'craft.0', container: 'craft' },
      { id: 'craft.1', container: 'craft' },
      { id: RESULT, container: 'craft', role: 'result', readOnly: true },
      { id: 'a', container: 'player', maxStack: 5 },
      { id: 'b', container: 'player', maxStack: 5 },
    ],
    quickMove: [
      { sources: ['craft.0'], targets: [['a']] },
      { sources: ['craft.1'], targets: [['a']] },
      { sources: [RESULT], targets: [['a', 'b']] },
    ],
    items: {
      'craft.0': stack('oak_planks', initialPlanks),
      'craft.1': stack('oak_planks', initialPlanks),
    },
    resultProvider: provider,
  });
  return { state, provider };
}

describe('quick move', () => {
  it('shift-clicks from the player inventory into the crafting grid', () => {
    const state = makeState({ items: { 'main.0': stack('oak_planks', 5) } });
    const result = state.click('main.0', { shift: true });
    assert.equal(result.changed, true);
    assert.equal(result.reason, 'quick-move');
    assert.deepEqual(state.get('main.0'), null);
    assert.deepEqual(state.get('craft.0'), stack('oak_planks', 5));
  });

  it('shift-clicks from the crafting grid back into the player inventory', () => {
    const state = makeState({ items: { 'craft.0': stack('oak_planks', 4) } });
    state.click('craft.0', { shift: true });
    assert.equal(state.get('craft.0'), null);
    assert.deepEqual(state.get('main.0'), stack('oak_planks', 4));
  });

  it('round-trips a stack through the crafting grid and back', () => {
    const state = makeState({ items: { 'main.2': stack('oak_planks', 3) } });
    state.quickMove('main.2');
    assert.deepEqual(state.get('craft.0'), stack('oak_planks', 3));
    state.quickMove('craft.0');
    assert.deepEqual(state.get('main.0'), stack('oak_planks', 3));
    assert.equal(state.countItem('oak_planks'), 3);
  });

  it('returns the leftover when the targets are full', () => {
    const state = makeCustomState({
      slots: [
        { id: 'src', container: 'player' },
        { id: 't1', container: 'chest', maxStack: 4 },
        { id: 't2', container: 'chest', maxStack: 4 },
      ],
      quickMove: [{ sources: ['src'], targets: [['t1', 't2']] }],
      items: { src: stack('diamond', 10) },
    });
    assert.equal(state.quickMove('src'), 2);
    assert.deepEqual(state.get('src'), stack('diamond', 2));
    assert.deepEqual(state.get('t1'), stack('diamond', 4));
    assert.deepEqual(state.get('t2'), stack('diamond', 4));
  });

  it('fills existing partial stacks before empty slots', () => {
    const state = makeCustomState({
      slots: [
        { id: 'src', container: 'player' },
        { id: 't1', container: 'chest', maxStack: 4 },
        { id: 't2', container: 'chest', maxStack: 4 },
      ],
      quickMove: [{ sources: ['src'], targets: [['t1', 't2']] }],
      items: { src: stack('diamond', 5), t1: stack('diamond', 3) },
    });
    state.quickMove('src');
    assert.deepEqual(state.get('t1'), stack('diamond', 4));
    assert.deepEqual(state.get('t2'), stack('diamond', 4));
    assert.equal(state.countItem('diamond'), 8);
  });

  it('does nothing when no quick-move rule matches', () => {
    const state = makeCustomState({
      slots: [
        { id: 'a', container: 'player' },
        { id: 'b', container: 'player' },
      ],
      items: { a: stack('diamond', 3) },
    });
    assert.equal(state.quickMove('a'), 3);
    assert.deepEqual(state.get('a'), stack('diamond', 3));
  });

  it('reports zero leftover for an empty slot', () => {
    const state = makeState();
    assert.equal(state.quickMove('main.0'), 0);
  });

  it('shift-click on a virtual result crafts repeatedly while it fits', () => {
    const { state } = makeCraftingState({
      items: { 'craft.0': stack('oak_planks', 10), 'craft.1': stack('oak_planks', 10) },
    });
    const result = state.click(RESULT, { shift: true });
    assert.equal(result.changed, true);
    assert.equal(result.reason, 'quick-move');
    assert.equal(state.countItem('stick'), 10);
    assert.equal(state.countItem('oak_planks'), 0);
    assert.equal(state.get(RESULT), null);
  });

  it('stops crafting when the whole result no longer fits', () => {
    const { state } = fourSticksRecipe(10);
    const leftover = state.quickMove(RESULT);
    assert.equal(leftover, 4);
    assert.deepEqual(state.get('a'), stack('stick', 5));
    assert.deepEqual(state.get('b'), stack('stick', 3));
    assert.equal(state.countItem('oak_planks'), 16);
  });

  it('takes a whole craft result on left click and consumes inputs', () => {
    const { state } = makeCraftingState({
      items: { 'craft.0': stack('oak_planks', 2), 'craft.1': stack('oak_planks', 2) },
    });
    const result = state.click(RESULT);
    assert.equal(result.changed, true);
    assert.equal(result.reason, 'take-result');
    assert.deepEqual(state.held, stack('stick'));
    assert.equal(state.countItem('oak_planks'), 2);
    assert.deepEqual(state.get(RESULT), stack('stick'));
  });

  it('refuses a result take when the whole result does not fit on the cursor', () => {
    const { state } = makeCraftingState({
      items: { 'craft.0': stack('oak_planks', 2), 'craft.1': stack('oak_planks', 2) },
    });
    state.held = stack('stick', 64);
    const result = state.click(RESULT);
    assert.equal(result.changed, false);
    assert.equal(state.countItem('oak_planks'), 4);
  });

  it('does not take a result on right click', () => {
    const { state } = makeCraftingState({
      items: { 'craft.0': stack('oak_planks', 2), 'craft.1': stack('oak_planks', 2) },
    });
    const result = state.click(RESULT, { button: 'right' });
    assert.equal(result.changed, false);
    assert.equal(state.held, null);
    assert.equal(state.countItem('oak_planks'), 4);
  });
});
