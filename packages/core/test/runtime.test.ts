import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DisposableStore,
  Emitter,
  LayeredRegistry,
  Registry,
  appendLegacy,
  localeFrom,
  mergeRuns,
  plainText,
  resolveText,
  styleToCss,
  toDisposable,
  type TextRun,
} from './helpers.ts';

describe('disposables', () => {
  it('runs a disposer exactly once', () => {
    let calls = 0;
    const disposable = toDisposable(() => calls++);
    disposable.dispose();
    disposable.dispose();
    assert.equal(calls, 1);
  });

  it('disposes in reverse order and is idempotent', () => {
    const order: number[] = [];
    const store = new DisposableStore();
    store.addFn(() => order.push(1));
    store.addFn(() => order.push(2));
    store.addFn(() => order.push(3));
    store.dispose();
    store.dispose();
    assert.deepEqual(order, [3, 2, 1]);
    assert.equal(store.isDisposed, true);
  });

  it('disposes children added after disposal immediately', () => {
    const store = new DisposableStore();
    store.dispose();
    let disposed = false;
    store.addFn(() => {
      disposed = true;
    });
    assert.equal(disposed, true);
  });

  it('keeps throwing children from leaking the rest', () => {
    const store = new DisposableStore();
    let reached = false;
    store.addFn(() => {
      throw new Error('boom');
    });
    store.addFn(() => {
      reached = true;
    });
    assert.throws(() => store.dispose(), /boom/);
    assert.equal(reached, true);
  });
});

describe('emitter', () => {
  it('dispatches payloads and supports unsubscribe', () => {
    const emitter = new Emitter<{ ping: number }>();
    const seen: number[] = [];
    const sub = emitter.on('ping', (value) => seen.push(value));
    emitter.emit('ping', 1);
    sub.dispose();
    emitter.emit('ping', 2);
    assert.deepEqual(seen, [1]);
    assert.equal(emitter.size, 0);
  });

  it('supports once listeners', () => {
    const emitter = new Emitter<{ ping: number }>();
    let count = 0;
    emitter.once('ping', () => count++);
    emitter.emit('ping', 1);
    emitter.emit('ping', 2);
    assert.equal(count, 1);
  });

  it('snapshots listeners so handlers may mutate the set', () => {
    const emitter = new Emitter<{ ping: number }>();
    const seen: string[] = [];
    const sub = emitter.on('ping', () => {
      seen.push('first');
      sub.dispose();
    });
    emitter.on('ping', () => seen.push('second'));
    emitter.emit('ping', 0);
    assert.deepEqual(seen, ['first', 'second']);
  });

  it('surfaces listener errors without dropping the others', () => {
    const emitter = new Emitter<{ ping: number }>();
    let second = false;
    emitter.on('ping', () => {
      throw new Error('bad');
    });
    emitter.on('ping', () => {
      second = true;
    });
    assert.throws(() => emitter.emit('ping', 0), /bad/);
    assert.equal(second, true);
  });

  it('seals after dispose', () => {
    const emitter = new Emitter<{ ping: number }>();
    emitter.dispose();
    assert.throws(() => emitter.on('ping', () => {}), /disposed/);
  });
});

describe('registry', () => {
  it('registers, resolves and iterates in order', () => {
    const registry = new Registry<number>({ name: 'test' });
    registry.register('minecraft:b', 2);
    registry.register('minecraft:a', 1);
    assert.deepEqual(registry.keys(), ['minecraft:b', 'minecraft:a']);
    assert.equal(registry.get('a'), 1);
    assert.equal(registry.size, 2);
  });

  it('honours the duplicate policy', () => {
    const strict = new Registry<number>();
    strict.register('a', 1);
    assert.throws(() => strict.register('a', 2), /already registered/);

    const replacing = new Registry<number>({ duplicatePolicy: 'replace' });
    replacing.register('a', 1);
    replacing.register('b', 2);
    replacing.register('a', 3);
    assert.equal(replacing.get('a'), 3);
    assert.deepEqual(replacing.keys(), ['minecraft:a', 'minecraft:b']);

    const ignoring = new Registry<number>({ duplicatePolicy: 'ignore' });
    ignoring.register('a', 1);
    assert.equal(ignoring.register('a', 2), false);
    assert.equal(ignoring.get('a'), 1);
  });

  it('applies a custom default namespace', () => {
    const registry = new Registry<number>({ namespace: 'elements_plus' });
    registry.register('steel_pipe', 1);
    assert.equal(registry.has('elements_plus:steel_pipe'), true);
    registry.register('minecraft:stone', 2);
    assert.equal(registry.has('minecraft:stone'), true);
  });

  it('reports namespaces', () => {
    const registry = new Registry<number>();
    registry.register('a', 1);
    registry.register('mod:b', 2);
    assert.deepEqual(registry.namespaces(), ['minecraft', 'mod']);
  });

  it('remembers originals in a layered registry', () => {
    const registry = new LayeredRegistry<string>();
    registry.register('screen', 'base');
    registry.register('screen', 'override');
    assert.equal(registry.get('screen'), 'override');
    assert.equal(registry.original('screen'), 'base');
  });
});

describe('text components', () => {
  const locale = localeFrom({
    'item.minecraft.diamond': 'Diamond',
    'item.minecraft.diamond_sword': 'Diamond Sword',
    'chat.type.text': '<%s> %s',
  });

  it('resolves plain strings and arrays', () => {
    assert.deepEqual(resolveText('hello'), [{ text: 'hello' }]);
    assert.deepEqual(plainText(['a', 'b']), 'ab');
  });

  it('inherits and overrides style', () => {
    const runs = resolveText({
      text: 'a',
      color: 'red',
      bold: true,
      extra: [{ text: 'b', bold: false }, { text: 'c' }],
    });
    assert.deepEqual(runs, [
      { text: 'a', color: 'red', bold: true },
      { text: 'b', color: 'red', bold: false },
      { text: 'c', color: 'red', bold: true },
    ]);
  });

  it('interpolates translate components', () => {
    const component = {
      translate: 'chat.type.text',
      with: ['Steve', { text: 'hi' }],
    };
    assert.equal(plainText(component, { locale }), '<Steve> hi');
  });

  it('falls back when a translation is missing', () => {
    assert.equal(
      plainText({ translate: 'missing.key', fallback: 'Fallback %s', with: ['x'] }, { locale }),
      'Fallback x',
    );
    assert.equal(plainText({ translate: 'missing.key' }, { locale }), 'missing.key');
  });

  it('nested translate arguments resolve recursively', () => {
    const component = {
      translate: 'chat.type.text',
      with: [{ translate: 'item.minecraft.diamond' }, 'says hi'],
    };
    assert.equal(plainText(component, { locale }), '<Diamond> says hi');
  });

  it('parses legacy section codes', () => {
    const runs: TextRun[] = [];
    appendLegacy('\u00a7cRed\u00a7r plain', {}, runs);
    assert.deepEqual(runs, [{ text: 'Red', color: 'red' }, { text: ' plain' }]);

    const decorated: TextRun[] = [];
    appendLegacy('\u00a7lBold\u00a7r reset', {}, decorated);
    assert.deepEqual(decorated, [{ text: 'Bold', bold: true }, { text: ' reset' }]);
  });

  it('a colour code clears decorations', () => {
    const runs: TextRun[] = [];
    appendLegacy('\u00a7lBold\u00a7cthen colour', {}, runs);
    assert.deepEqual(runs, [{ text: 'Bold', bold: true }, { text: 'then colour', color: 'red' }]);
  });

  it('coalesces identical adjacent runs', () => {
    assert.deepEqual(mergeRuns([{ text: 'a' }, { text: 'b', bold: true }, { text: 'c', bold: true }]), [
      { text: 'a' },
      { text: 'bc', bold: true },
    ]);
  });

  it('projects style to CSS', () => {
    assert.deepEqual(styleToCss({ color: 'red', bold: true, underlined: true }), {
      color: '#ff5555',
      fontWeight: 'bold',
      textDecoration: 'underline',
    });
  });
});
