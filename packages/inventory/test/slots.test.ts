import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { InventoryState } from '../src/index.ts';
import { RESULT, makeCustomState, makeState, recordEvents, stack } from './helpers.ts';

describe('programmatic access', () => {
  it('reads and writes slots', () => {
    const state = makeState();
    const result = state.set('main.0', stack('diamond', 4));
    assert.equal(result.changed, true);
    assert.deepEqual(result.slots, ['main.0']);
    assert.deepEqual(state.get('main.0'), stack('diamond', 4));
    assert.equal(state.set('main.0', null).changed, true);
    assert.equal(state.get('main.0'), null);
  });

  it('returns copies so callers cannot mutate stored stacks', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 2) } });
    const read = state.get('main.0')!;
    read.count = 99;
    assert.deepEqual(state.get('main.0'), stack('diamond', 2));
  });

  it('returns null for an unknown slot instead of throwing', () => {
    const state = makeState();
    assert.equal(state.get('does.not.exist'), null);
    assert.equal(state.getSlot('does.not.exist'), undefined);
  });

  it('exposes layout metadata', () => {
    const state = makeState();
    assert.equal(state.slotIds.length, 12);
    assert.equal(state.getSlot('main.0')?.role, 'player-inventory');
    assert.deepEqual(state.getContainer('craft'), ['craft.0', 'craft.1', 'craft.2', 'craft.3', RESULT]);
    assert.deepEqual(state.getContainer('player')?.length, 7);
    assert.equal(state.getContainer('unknown'), undefined);
    assert.equal(state.offhand, 'offhand');
    assert.deepEqual(state.hotbar, ['hotbar.0', 'hotbar.1']);
    assert.equal(state.quickMoveRules.length, 3);
  });

  it('throws for unknown slots on mutation', () => {
    const state = makeState();
    assert.throws(() => state.set('nope', stack('diamond')), /unknown slot/i);
    assert.throws(() => state.click('nope'), /unknown slot/i);
    assert.throws(() => state.drop('nope'), /unknown slot/i);
  });

  it('throws on programmatic writes to readOnly and virtual slots', () => {
    const state = makeCustomState({
      slots: [
        { id: 'locked', container: 'player', readOnly: true },
        { id: RESULT, container: 'craft', role: 'result', readOnly: true },
      ],
      resultProvider: { get: () => stack('stick'), consume: () => {} },
    });
    assert.throws(() => state.set('locked', stack('stone')), /read-only/i);
    assert.throws(() => state.set(RESULT, stack('stick')), /virtual result slot/i);
  });

  it('silently refuses a write rejected by a canPlace predicate', () => {
    const state = makeCustomState({
      slots: [{ id: 'fuel', container: 'player', canPlace: (candidate) => candidate.id === 'minecraft:coal' }],
    });
    const result = state.set('fuel', stack('diamond'));
    assert.equal(result.changed, false);
    assert.equal(state.get('fuel'), null);
  });

  it('clamps programmatic writes to the slot stack limit', () => {
    const state = makeCustomState({ slots: [{ id: 'tool', container: 'player', maxStack: 4 }] });
    state.set('tool', stack('diamond', 20));
    assert.deepEqual(state.get('tool'), stack('diamond', 4));
  });

  it('clamps the held stack to the item stack limit', () => {
    const state = makeState();
    state.held = stack('diamond', 200);
    assert.deepEqual(state.held, stack('diamond', 64));
    state.held = null;
    assert.equal(state.held, null);
  });

  it('initialises contents from the options, clamped to slot limits', () => {
    const state = makeCustomState({
      slots: [{ id: 'tool', container: 'player', maxStack: 2 }],
      items: { tool: stack('diamond', 8) },
    });
    assert.deepEqual(state.get('tool'), stack('diamond', 2));
  });

  it('rejects configuration mistakes loudly', () => {
    assert.throws(() => new InventoryState({ slots: [] }), /at least one slot/i);
    assert.throws(
      () =>
        new InventoryState({
          slots: [
            { id: 'a' },
            { id: 'a' },
          ],
        }),
      /duplicate/i,
    );
    assert.throws(
      () => new InventoryState({ slots: [{ id: 'a' }], items: { ghost: stack('diamond') } }),
      /unknown slot/i,
    );
    assert.throws(
      () => new InventoryState({ slots: [{ id: 'a' }], hotbar: ['ghost'] }),
      /unknown slot/i,
    );
  });

  it('clears every slot and the cursor', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 2), 'craft.0': stack('coal') } });
    state.held = stack('emerald');
    const result = state.clear();
    assert.equal(result.changed, true);
    assert.equal(state.countItem('diamond'), 0);
    assert.equal(state.countItem('coal'), 0);
    assert.equal(state.held, null);
  });

  it('exposes current contents through the items getter', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 3) } });
    assert.deepEqual(state.items['main.0'], stack('diamond', 3));
    assert.equal(state.items['main.1'], null);
  });
});

describe('snapshot and restore', () => {
  it('round-trips slots and the cursor', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 3), 'craft.0': stack('coal', 2) } });
    state.held = stack('emerald', 2);
    const snapshot = state.snapshot();
    assert.deepEqual(snapshot.held, stack('emerald', 2));
    assert.deepEqual(snapshot.slots['main.0'], stack('diamond', 3));
    assert.equal(snapshot.slots['main.1'], null);

    state.clear();
    const result = state.restore(snapshot);
    assert.equal(result.changed, true);
    assert.deepEqual(state.get('main.0'), stack('diamond', 3));
    assert.deepEqual(state.get('craft.0'), stack('coal', 2));
    assert.deepEqual(state.held, stack('emerald', 2));
  });

  it('returns a deep copy that cannot corrupt the state', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 3) } });
    const snapshot = state.snapshot();
    snapshot.slots['main.0']!.count = 1;
    assert.deepEqual(state.get('main.0'), stack('diamond', 3));
  });

  it('emits one external change when restoring differs', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 3) } });
    const events = recordEvents(state);
    state.restore({ slots: { 'main.0': stack('diamond', 1) }, held: null });
    events.dispose();
    assert.deepEqual(events.names(), ['slot:change', 'changed']);
    assert.equal(events.log[0].payload.reason, 'external');
    assert.equal(events.log[1].payload.reason, 'external');
  });

  it('emits nothing when the state already matches the snapshot', () => {
    const state = makeState({ items: { 'main.0': stack('diamond', 3) } });
    const events = recordEvents(state);
    state.restore(state.snapshot());
    events.dispose();
    assert.deepEqual(events.names(), []);
  });
});

describe('dispose', () => {
  it('rejects mutations and new listeners after dispose', () => {
    const state = makeState();
    state.dispose();
    assert.equal(state.isDisposed, true);
    assert.throws(() => state.click('main.0'), /disposed/i);
    assert.throws(() => state.events.on('changed', () => {}), /disposed/i);
    state.dispose();
    assert.equal(state.isDisposed, true);
  });
});
