import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { InventoryState } from '../src/index.ts';
import { makeCustomState, makeState, stack } from './helpers.ts';

describe('drag', () => {
  it('left drag places one item in each visited slot', () => {
    const state = makeState();
    state.held = stack('diamond', 5);
    assert.equal(state.beginDrag('left'), true);
    state.dragOver('main.1');
    state.dragOver('main.2');
    state.dragOver('main.1');
    state.endDrag();
    assert.deepEqual(state.get('main.1'), stack('diamond', 1));
    assert.deepEqual(state.get('main.2'), stack('diamond', 1));
    assert.deepEqual(state.held, stack('diamond', 3));
  });

  it('left drag tops up matching partial stacks by one', () => {
    const state = makeState({ items: { 'main.1': stack('diamond', 3) } });
    state.held = stack('diamond', 2);
    state.beginDrag('left');
    state.dragOver('main.1');
    state.endDrag();
    assert.deepEqual(state.get('main.1'), stack('diamond', 4));
    assert.deepEqual(state.held, stack('diamond', 1));
  });

  it('left drag skips slots holding a different item', () => {
    const state = makeState({ items: { 'main.2': stack('coal', 1) } });
    state.held = stack('diamond', 5);
    state.beginDrag('left');
    state.dragOver('main.1');
    state.dragOver('main.2');
    state.endDrag();
    assert.deepEqual(state.get('main.1'), stack('diamond', 1));
    assert.deepEqual(state.get('main.2'), stack('coal', 1));
    assert.deepEqual(state.held, stack('diamond', 4));
  });

  it('right drag splits the held stack evenly, remainder first', () => {
    const state = makeState();
    state.held = stack('diamond', 7);
    state.beginDrag('right');
    state.dragOver('main.1');
    state.dragOver('main.2');
    state.dragOver('main.3');
    state.endDrag();
    assert.deepEqual(state.get('main.1'), stack('diamond', 3));
    assert.deepEqual(state.get('main.2'), stack('diamond', 2));
    assert.deepEqual(state.get('main.3'), stack('diamond', 2));
    assert.equal(state.held, null);
  });

  it('right drag only counts slots that can accept the stack', () => {
    const state = makeCustomState({
      slots: [
        { id: 'a', container: 'player' },
        { id: 'locked', container: 'player', readOnly: true },
        { id: 'b', container: 'player' },
      ],
    });
    state.held = stack('diamond', 7);
    state.beginDrag('right');
    state.dragOver('a');
    state.dragOver('locked');
    state.dragOver('b');
    state.endDrag();
    assert.deepEqual(state.get('a'), stack('diamond', 4));
    assert.deepEqual(state.get('b'), stack('diamond', 3));
    assert.equal(state.get('locked'), null);
    assert.equal(state.held, null);
  });

  it('right drag leaves what does not fit on the cursor', () => {
    const state = makeCustomState({
      slots: [
        { id: 'a', container: 'player', maxStack: 1 },
        { id: 'b', container: 'player', maxStack: 1 },
      ],
    });
    state.held = stack('diamond', 5);
    state.beginDrag('right');
    state.dragOver('a');
    state.dragOver('b');
    state.endDrag();
    assert.deepEqual(state.get('a'), stack('diamond', 1));
    assert.deepEqual(state.get('b'), stack('diamond', 1));
    assert.deepEqual(state.held, stack('diamond', 3));
  });

  it('does not begin a drag with an empty cursor', () => {
    const state = makeState();
    assert.equal(state.beginDrag('left'), false);
    state.dragOver('main.0');
    const result = state.endDrag();
    assert.equal(result.changed, false);
  });

  it('ignores a drag that never visited a slot', () => {
    const state = makeState();
    state.held = stack('diamond', 2);
    state.beginDrag('left');
    assert.equal(state.endDrag().changed, false);
    assert.deepEqual(state.held, stack('diamond', 2));
  });

  it('cancelDrag abandons the gesture without touching slots', () => {
    const state = makeState();
    state.held = stack('diamond', 2);
    state.beginDrag('left');
    state.dragOver('main.1');
    state.cancelDrag();
    state.endDrag();
    assert.equal(state.get('main.1'), null);
    assert.deepEqual(state.held, stack('diamond', 2));
  });

  it('left drag respects the per-slot stack limit', () => {
    const state = makeCustomState({
      slots: [
        { id: 'a', container: 'player', maxStack: 2 },
        { id: 'b', container: 'player' },
      ],
      items: { a: stack('diamond', 2) },
    });
    state.held = stack('diamond', 2);
    state.beginDrag('left');
    state.dragOver('a');
    state.dragOver('b');
    state.endDrag();
    assert.deepEqual(state.get('a'), stack('diamond', 2));
    assert.deepEqual(state.get('b'), stack('diamond', 1));
    assert.deepEqual(state.held, stack('diamond', 1));
  });
});

describe('double click collect', () => {
  it('collects matching stacks from the inventory and stops at a different item per container', () => {
    const state = makeState({
      items: {
        'main.0': stack('diamond', 5),
        'main.1': stack('diamond', 3),
        'main.2': stack('coal', 1),
        'main.3': stack('diamond', 2),
      },
    });
    state.click('main.0', { doubleClick: true });
    assert.deepEqual(state.held, stack('diamond', 8));
    assert.equal(state.get('main.0'), null);
    assert.equal(state.get('main.1'), null);
    assert.deepEqual(state.get('main.2'), stack('coal', 1));
    // main.2 broke the container scan, so main.3 is untouched.
    assert.deepEqual(state.get('main.3'), stack('diamond', 2));
  });

  it('collects only up to the stack limit', () => {
    const state = makeState({
      items: { 'main.0': stack('diamond', 60), 'main.1': stack('diamond', 10) },
    });
    state.click('main.0', { doubleClick: true });
    assert.deepEqual(state.held, stack('diamond', 64));
    assert.deepEqual(state.get('main.1'), stack('diamond', 6));
  });

  it('skips slots marked collectable: false (the creative picker)', () => {
    const state = new InventoryState({
      slots: [
        { id: 'picker.0', container: 'picker', collectable: false },
        { id: 'main.0' },
        { id: 'main.1' },
      ],
    });
    state.set('picker.0', stack('diamond', 64));
    state.set('main.0', stack('diamond', 3));
    state.set('main.1', stack('diamond', 2));
    state.click('main.0', { doubleClick: true });
    assert.deepEqual(state.held, stack('diamond', 5), 'the picker stack is not conjured');
    assert.deepEqual(state.get('picker.0'), stack('diamond', 64));
  });

  it('picks up the clicked stack first when the cursor is empty', () => {
    const state = makeState({
      items: { 'main.0': stack('diamond', 2), 'main.1': stack('diamond', 2) },
    });
    state.click('main.0', { doubleClick: true });
    assert.deepEqual(state.held, stack('diamond', 4));
    assert.equal(state.get('main.0'), null);
    assert.equal(state.get('main.1'), null);
  });
});
