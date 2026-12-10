import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { RESULT, makeCraftingState, makeState, recordEvents, stack } from './helpers.ts';

describe('events', () => {
  it('emits the exact sequence for a merge click', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 10) } });
    state.held = stack('diamond', 5);
    const events = recordEvents(state);
    state.click('main.0');
    events.dispose();

    assert.deepEqual(events.names(), ['slot:click', 'slot:change', 'held:change', 'changed']);

    const click = events.log[0].payload;
    assert.equal(click.slotId, 'main.0');

    const slotChange = events.log[1].payload;
    assert.equal(slotChange.slotId, 'main.0');
    assert.deepEqual(slotChange.previous, stack('diamond', 10));
    assert.deepEqual(slotChange.stack, stack('diamond', 15));
    assert.equal(slotChange.reason, 'click');

    const heldChange = events.log[2].payload;
    assert.deepEqual(heldChange.previous, stack('diamond', 5));
    assert.equal(heldChange.held, null);
    assert.equal(heldChange.reason, 'click');

    assert.equal(events.log[3].payload.reason, 'click');
  });

  it('emits no state events for a click that changes nothing', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 64) } });
    state.held = stack('diamond', 5);
    const events = recordEvents(state);
    state.click('main.0');
    state.click('main.0', { button: 'right' });
    events.dispose();
    assert.deepEqual(events.names(), ['slot:click', 'slot:click']);
  });

  it('emits one changed per operation, with one slot:change per mutated slot', () => {
    const state = makeState();
    const events = recordEvents(state);
    state.addItem('diamond', 100);
    events.dispose();
    assert.equal(events.count('changed'), 1);
    assert.equal(events.count('slot:change'), 2);
    assert.equal(events.count('held:change'), 0);
  });

  it('reports the requested reason on programmatic writes', () => {
    const state = makeState();
    const events = recordEvents(state);
    state.set('main.0', stack('diamond', 1), 'external');
    events.dispose();
    assert.deepEqual(events.names(), ['slot:change', 'changed']);
    assert.equal(events.log[0].payload.reason, 'external');
  });

  it('reports held changes for the held setter', () => {
    const state = makeState();
    const events = recordEvents(state);
    state.held = stack('diamond', 2);
    events.dispose();
    assert.deepEqual(events.names(), ['held:change', 'changed']);
    assert.deepEqual(events.log[0].payload.held, stack('diamond', 2));
    assert.equal(events.log[0].payload.previous, null);
  });

  it('uses the quick-move reason for shift clicks', () => {
    const state = makeState({ items: { 'main.0': stack('oak_planks', 5) } });
    const events = recordEvents(state);
    state.click('main.0', { shift: true });
    events.dispose();
    assert.equal(events.count('changed'), 1);
    assert.equal(events.log.find((entry) => entry.name === 'slot:change')?.payload.reason, 'quick-move');
  });

  it('emits result:taken when a virtual output is taken', () => {
    const { state } = makeCraftingState({
      items: { 'craft.0': stack('oak_planks', 2), 'craft.1': stack('oak_planks', 2) },
    });
    const events = recordEvents(state);
    state.click(RESULT);
    events.dispose();
    assert.equal(events.count('result:taken'), 1);
    const taken = events.log.find((entry) => entry.name === 'result:taken')!;
    assert.equal(taken.payload.slotId, RESULT);
    assert.deepEqual(taken.payload.stack, stack('stick'));
    assert.equal(events.count('changed'), 1);
  });

  it('folds provider consumption into the same transaction', () => {
    const { state } = makeCraftingState({
      items: { 'craft.0': stack('oak_planks', 2), 'craft.1': stack('oak_planks', 2) },
    });
    const events = recordEvents(state);
    state.click(RESULT);
    events.dispose();
    // Two input slots changed plus the cursor, but only one changed event.
    assert.equal(events.count('slot:change'), 2);
    assert.equal(events.count('changed'), 1);
    assert.equal(events.log.find((entry) => entry.name === 'slot:change')?.payload.reason, 'take-result');
  });

  it('emits once per crafted item on a craft-all gesture', () => {
    const { state } = makeCraftingState({
      items: { 'craft.0': stack('oak_planks', 3), 'craft.1': stack('oak_planks', 3) },
    });
    const events = recordEvents(state);
    state.quickMove(RESULT);
    events.dispose();
    assert.equal(events.count('result:taken'), 3);
    assert.equal(events.count('changed'), 1);
  });
});
