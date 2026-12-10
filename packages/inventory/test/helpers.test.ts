import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeCustomState, makeState, stack } from './helpers.ts';

describe('item queries and bulk operations', () => {
  it('counts an item across all slots and ignores the cursor', () => {
    const state = makeState({
      items: { 'main.0': stack('diamond', 3), 'main.1': stack('diamond', 2), 'craft.0': stack('coal') },
    });
    state.held = stack('diamond', 4);
    assert.equal(state.countItem('diamond'), 5);
    assert.equal(state.countItem('minecraft:diamond'), 5);
    assert.equal(state.countItem('coal'), 1);
    assert.equal(state.countItem('emerald'), 0);
  });

  it('removes items in layout order and reports the amount removed', () => {
    const state = makeState({
      items: { 'main.0': stack('diamond', 3), 'main.1': stack('diamond', 5) },
    });
    assert.equal(state.removeItem('diamond', 6), 6);
    assert.equal(state.get('main.0'), null);
    assert.deepEqual(state.get('main.1'), stack('diamond', 2));
  });

  it('removes no more than is present', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 3) } });
    assert.equal(state.removeItem('diamond', 99), 3);
    assert.equal(state.countItem('diamond'), 0);
    assert.equal(state.removeItem('diamond', 1), 0);
  });

  it('respects canTake when removing items', () => {
    const state = makeCustomState({
      slots: [{ id: 'locked', container: 'player', canTake: () => false }],
      items: { locked: stack('diamond', 3) },
    });
    assert.equal(state.removeItem('diamond', 3), 0);
    assert.deepEqual(state.get('locked'), stack('diamond', 3));
  });

  it('adds items into partial stacks before empty slots', () => {
    const state = makeCustomState({
      slots: [
        { id: 'a', container: 'player' },
        { id: 'b', container: 'player' },
      ],
      items: { a: stack('diamond', 60) },
    });
    assert.equal(state.addItem('diamond', 10), 0);
    assert.deepEqual(state.get('a'), stack('diamond', 64));
    assert.deepEqual(state.get('b'), stack('diamond', 6));
  });

  it('returns the leftover when the inventory is full', () => {
    const state = makeCustomState({
      slots: [{ id: 'a', container: 'player', maxStack: 4 }],
    });
    assert.equal(state.addItem(stack('stone', 10)), 6);
    assert.deepEqual(state.get('a'), stack('stone', 4));
  });

  it('accepts loose item input shapes for addItem', () => {
    const state = makeState();
    assert.equal(state.addItem(['emerald', 2]), 0);
    assert.equal(state.addItem({ id: 'minecraft:coal', count: 3 }), 0);
    assert.equal(state.countItem('emerald'), 2);
    assert.equal(state.countItem('coal'), 3);
  });

  it('adds only into the requested container', () => {
    const state = makeState();
    assert.equal(state.addToContainer('craft', stack('oak_planks', 2)), 0);
    assert.deepEqual(state.get('craft.0'), stack('oak_planks', 2));
    assert.equal(state.countItem('oak_planks'), 2);
    const leftover = state.addToContainer('missing', stack('diamond', 3));
    assert.equal(leftover, 3);
  });

  it('finds slots by predicate', () => {
    const state = makeState({
      items: { 'main.0': stack('diamond', 3), 'main.2': stack('diamond', 1), 'main.3': stack('coal') },
    });
    assert.deepEqual(state.findSlots((entry) => entry?.id === 'minecraft:diamond'), ['main.0', 'main.2']);
    assert.deepEqual(state.findSlots((entry) => entry === null).length, 9);
    assert.deepEqual(
      state.findSlots((entry, definition) => definition.role === 'player-inventory' && entry !== null),
      ['main.0', 'main.2', 'main.3'],
    );
  });
});

describe('swaps and drops', () => {
  it('swaps a slot with the hotbar', () => {
    const state = makeState({
      items: { 'main.0': stack('diamond', 2), 'hotbar.0': stack('coal', 3) },
    });
    const result = state.swapWithHotbar('main.0', 0);
    assert.equal(result.changed, true);
    assert.deepEqual(state.get('main.0'), stack('coal', 3));
    assert.deepEqual(state.get('hotbar.0'), stack('diamond', 2));
  });

  it('ignores out-of-range hotbar indexes', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 2) } });
    const result = state.swapWithHotbar('main.0', 7);
    assert.equal(result.changed, false);
    assert.deepEqual(state.get('main.0'), stack('diamond', 2));
  });

  it('swaps with the offhand when one is configured', () => {
    const state = makeState({
      items: { 'main.0': stack('diamond_sword'), offhand: stack('shield') },
    });
    state.swapOffhand('main.0');
    assert.deepEqual(state.get('main.0'), stack('shield'));
    assert.deepEqual(state.get('offhand'), stack('diamond_sword'));
  });

  it('does nothing without an offhand slot', () => {
    const state = makeCustomState({ slots: [{ id: 'a', container: 'player' }], items: { a: stack('diamond') } });
    assert.equal(state.swapOffhand('a').changed, false);
  });

  it('drops one item with Q and the whole stack with Ctrl+Q', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 3) } });
    assert.equal(state.drop('main.0').changed, true);
    assert.deepEqual(state.get('main.0'), stack('diamond', 2));
    state.drop('main.0', true);
    assert.equal(state.get('main.0'), null);
    assert.equal(state.drop('main.0').changed, false);
  });

  it('drops from the cursor', () => {
    const state = makeState();
    state.held = stack('diamond', 2);
    state.dropHeld();
    assert.deepEqual(state.held, stack('diamond', 1));
    state.dropHeld(true);
    assert.equal(state.held, null);
    assert.equal(state.dropHeld().changed, false);
  });

  it('cannot drop a virtual result', () => {
    const state = makeCustomState({
      slots: [{ id: 'craft.result', container: 'craft', role: 'result', readOnly: true }],
      resultProvider: { get: () => stack('stick'), consume: () => {} },
    });
    assert.equal(state.drop('craft.result').changed, false);
  });
});
