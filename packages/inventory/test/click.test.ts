import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { makeCustomState, makeState, stack } from './helpers.ts';

describe('click matrix', () => {
  it('takes the whole stack on left click with an empty hand', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 5) } });
    const result = state.click('main.0');
    assert.equal(result.changed, true);
    assert.deepEqual(state.held, stack('diamond', 5));
    assert.equal(state.get('main.0'), null);
  });

  it('takes half rounded up on right click', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 5) } });
    state.click('main.0', { button: 'right' });
    assert.deepEqual(state.held, stack('diamond', 3));
    assert.deepEqual(state.get('main.0'), stack('diamond', 2));
  });

  it('right click takes the single item of a one-stack', () => {
    const state = makeState({ items: { 'main.0': stack('diamond_sword', 1) } });
    state.click('main.0', { button: 'right' });
    assert.deepEqual(state.held, stack('diamond_sword', 1));
    assert.equal(state.get('main.0'), null);
  });

  it('does nothing when both the hand and the slot are empty', () => {
    const state = makeState();
    const result = state.click('main.0');
    assert.equal(result.changed, false);
    assert.deepEqual(result.slots, []);
    assert.equal(state.held, null);
  });

  it('places the whole held stack into an empty slot on left click', () => {
    const state = makeState();
    state.held = stack('diamond', 5);
    state.click('main.1');
    assert.equal(state.held, null);
    assert.deepEqual(state.get('main.1'), stack('diamond', 5));
  });

  it('places exactly one item on right click into an empty slot', () => {
    const state = makeState();
    state.held = stack('diamond', 5);
    state.click('main.1', { button: 'right' });
    assert.deepEqual(state.get('main.1'), stack('diamond', 1));
    assert.deepEqual(state.held, stack('diamond', 4));
  });

  it('merges as much as fits into a matching partial stack', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 10) } });
    state.held = stack('diamond', 5);
    state.click('main.0');
    assert.deepEqual(state.get('main.0'), stack('diamond', 15));
    assert.equal(state.held, null);
  });

  it('merges only up to the stack limit and keeps the remainder held', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 60) } });
    state.held = stack('diamond', 10);
    state.click('main.0');
    assert.deepEqual(state.get('main.0'), stack('diamond', 64));
    assert.deepEqual(state.held, stack('diamond', 6));
  });

  it('merges exactly one item on right click into a matching stack', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 10) } });
    state.held = stack('diamond', 5);
    state.click('main.0', { button: 'right' });
    assert.deepEqual(state.get('main.0'), stack('diamond', 11));
    assert.deepEqual(state.held, stack('diamond', 4));
  });

  it('does not merge into a full matching stack with either button', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 64) } });
    state.held = stack('diamond', 5);
    assert.equal(state.click('main.0').changed, false);
    assert.equal(state.click('main.0', { button: 'right' }).changed, false);
    assert.deepEqual(state.get('main.0'), stack('diamond', 64));
    assert.deepEqual(state.held, stack('diamond', 5));
  });

  it('swaps different items on left click', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 5) } });
    state.held = stack('emerald', 3);
    state.click('main.0');
    assert.deepEqual(state.get('main.0'), stack('emerald', 3));
    assert.deepEqual(state.held, stack('diamond', 5));
  });

  it('does nothing with a different item on right click', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 5) } });
    state.held = stack('emerald', 3);
    const result = state.click('main.0', { button: 'right' });
    assert.equal(result.changed, false);
    assert.deepEqual(state.get('main.0'), stack('diamond', 5));
    assert.deepEqual(state.held, stack('emerald', 3));
  });

  it('treats stacks with different components as different items', () => {
    const state = makeState();
    state.held = stack('diamond');
    state.set('main.0', { id: 'minecraft:diamond', count: 1, components: { 'minecraft:damage': 1 } });
    state.click('main.0', { button: 'right' });
    assert.deepEqual(state.held, stack('diamond'));
    assert.equal(state.get('main.0')?.components?.['minecraft:damage'], 1);
  });

  it('refuses to insert into a readOnly slot', () => {
    const state = makeCustomState({
      slots: [
        { id: 'view', container: 'player', readOnly: true },
        { id: 'free', container: 'player' },
      ],
    });
    state.held = stack('stone', 4);
    const result = state.click('view');
    assert.equal(result.changed, false);
    assert.equal(state.get('view'), null);
    assert.deepEqual(state.held, stack('stone', 4));
    state.click('free');
    assert.deepEqual(state.get('free'), stack('stone', 4));
  });

  it('still allows extracting from a readOnly slot (canTake is the extraction guard)', () => {
    const state = makeCustomState({
      slots: [{ id: 'view', container: 'player', readOnly: true }],
      items: { view: stack('stone', 3) },
    });
    state.click('view');
    assert.deepEqual(state.held, stack('stone', 3));
    assert.equal(state.get('view'), null);
  });

  it('honours a canPlace predicate', () => {
    const state = makeCustomState({
      slots: [{ id: 'fuel', container: 'player', role: 'fuel', canPlace: (candidate) => candidate.id === 'minecraft:coal' }],
    });
    state.held = stack('diamond', 1);
    assert.equal(state.click('fuel').changed, false);
    assert.equal(state.get('fuel'), null);
    state.held = stack('coal', 2);
    assert.equal(state.click('fuel').changed, true);
    assert.deepEqual(state.get('fuel'), stack('coal', 2));
  });

  it('honours a per-slot maxStack', () => {
    const state = makeCustomState({
      slots: [{ id: 'tool', container: 'player', maxStack: 16 }],
    });
    state.held = stack('diamond', 20);
    state.click('tool');
    assert.deepEqual(state.get('tool'), stack('diamond', 16));
    assert.deepEqual(state.held, stack('diamond', 4));
  });

  it('honours a canTake predicate when picking up', () => {
    const state = makeCustomState({
      slots: [{ id: 'burning', container: 'player', canTake: () => false }],
      items: { burning: stack('coal', 2) },
    });
    const result = state.click('burning');
    assert.equal(result.changed, false);
    assert.equal(state.held, null);
    assert.deepEqual(state.get('burning'), stack('coal', 2));
  });
});
