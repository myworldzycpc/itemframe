/**
 * Ponder + translation tests.
 *
 * Ponder is the tooltip feature: a prompt line when the item has a scene, a bar while
 * the key is held, and a `complete` event on the registry. The instruction dialog is a
 * separate feature and is not covered here.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { Locale } from '@itemframe/core';
import { installDom, type FakeDocument } from './dom-shim.ts';
import { UI_TEXT, uiText } from '../src/i18n.ts';
import { PonderPrompt, PonderRegistry, ponderAccentColor } from '../src/ponder.ts';

let dom: FakeDocument;
let restore: () => void;

before(() => {
  const installed = installDom();
  dom = installed.document;
  restore = installed.restore;
});

after(() => restore());

/**
 * A document whose clock the test drives frame by frame.
 *
 * `HoldPonder` schedules through `document.defaultView.requestAnimationFrame`, and the
 * DOM shim has no animation frames — driving them manually makes the timing
 * deterministic instead of sleeping.
 */
function controlledDocument(): { doc: Document; advance(ms: number): void; start(): void } {
  let time = 0;
  let frame: (() => void) | null = null;
  const doc = {
    createElement: (tag: string) => dom.createElement(tag),
    defaultView: {
      performance: { now: () => time },
      requestAnimationFrame: (callback: () => void) => {
        frame = callback;
        return 1;
      },
      cancelAnimationFrame: () => {
        frame = null;
      },
    },
  } as unknown as Document;
  return {
    doc,
    advance(ms: number) {
      time += ms;
      const callback = frame;
      frame = null;
      callback?.();
    },
    start() {
      frame = null;
    },
  };
}

describe('library strings', () => {
  it('falls back to English when the pack has no key and the locale is not Chinese', () => {
    const locale = new Locale({ locale: 'en_us' });
    const text = uiText(locale, UI_TEXT.ponderHold, ['W']);
    assert.deepEqual(text, { translate: 'ponder.ui.hold_to_ponder', with: ['W'], fallback: 'Hold [W] to ponder' });
  });

  it('falls back to Chinese for a zh_* locale', () => {
    const locale = new Locale({ locale: 'zh_cn' });
    const text = uiText(locale, UI_TEXT.destroyItem);
    assert.equal((text as { fallback: string }).fallback, '摧毁物品');
  });

  it('uses the pack translation when it provides the key', () => {
    const locale = new Locale({ locale: 'zh_cn' });
    locale.add('pack', 'zh_cn', { 'ponder.ui.hold_to_ponder': '按住 [%s] 思索' });
    const text = uiText(locale, UI_TEXT.ponderHold, ['W']) as { translate: string; fallback: string };
    // The component keeps the key; resolution happens in textElement, which prefers
    // the pack value over the fallback.
    assert.equal(text.translate, 'ponder.ui.hold_to_ponder');
    assert.equal(locale.has('ponder.ui.hold_to_ponder'), true);
    assert.equal(locale.translate('ponder.ui.hold_to_ponder', ['W']), '按住 [W] 思索');
  });
});

describe('ponder prompt', () => {
  it('offers a prompt only for registered items', () => {
    const registry = new PonderRegistry();
    registry.register('minecraft:chest');
    const clock = controlledDocument();
    const prompt = new PonderPrompt({ registry, locale: new Locale({ locale: 'zh_cn' }), document: clock.doc });

    const line = prompt.lineFor('minecraft:chest') as { fallback: string };
    assert.equal(line.fallback, '按 [W] 开始思索');
    assert.equal(prompt.lineFor('minecraft:furnace'), null);

    prompt.dispose();
    registry.dispose();
  });

  it('reports progress while held and completes on the registry', () => {
    const registry = new PonderRegistry();
    registry.register('minecraft:chest');
    const clock = controlledDocument();
    const prompt = new PonderPrompt({ registry, holdMs: 100, segments: 4, document: clock.doc });

    const completed: string[] = [];
    const progress: number[] = [];
    registry.events.on('complete', ({ itemId }) => completed.push(itemId));
    prompt.events.on('progress', ({ value }) => progress.push(value));

    assert.equal(prompt.start('minecraft:chest', 'main.0'), true);
    clock.advance(50);
    assert.equal(prompt.active, true);
    assert.ok(progress.length > 0);
    clock.advance(60);

    assert.deepEqual(completed, ['minecraft:chest'], 'the registry announces the finished ponder');
    assert.equal(prompt.active, false);
    prompt.dispose();
    registry.dispose();
  });

  it('accelerates the bar and runs the original border-colour ramp', () => {
    const registry = new PonderRegistry();
    registry.register('minecraft:chest');
    const clock = controlledDocument();
    const prompt = new PonderPrompt({ registry, holdMs: 100, document: clock.doc });
    const values: number[] = [];
    prompt.events.on('progress', ({ value }) => values.push(value));
    prompt.start('minecraft:chest');
    clock.advance(50);
    // Quadratic curve: half the hold time is a quarter of the bar.
    assert.ok(Math.abs((values.at(-1) ?? 0) - 0.25) < 1e-6, `half-way value was ${values.at(-1)}`);
    clock.advance(60);
    assert.equal(values.at(-1), 1);
    // The border ramp: dark purple → blue → white, like the original page.
    assert.equal(ponderAccentColor(0), 'rgb(45, 10, 99)');
    assert.equal(ponderAccentColor(0.36), 'rgb(54, 71, 177)');
    assert.equal(ponderAccentColor(0.72), 'rgb(63, 132, 255)');
    assert.equal(ponderAccentColor(1), 'rgb(255, 255, 255)');
    prompt.dispose();
    registry.dispose();
  });

  it('keeps decaying after release and only ends when drained', () => {
    const registry = new PonderRegistry();
    registry.register('minecraft:chest');
    const clock = controlledDocument();
    const prompt = new PonderPrompt({ registry, holdMs: 100, decayMs: 400, document: clock.doc });
    const values: number[] = [];
    const drained: string[] = [];
    prompt.events.on('progress', ({ value }) => values.push(value));
    prompt.events.on('drained', ({ itemId }) => drained.push(itemId));
    prompt.start('minecraft:chest');
    clock.advance(50);
    assert.ok(Math.abs((values.at(-1) ?? 0) - 0.25) < 1e-6);
    prompt.stop();
    assert.equal(drained.length, 0, 'releasing does not end the preview yet');
    clock.advance(20);
    const mid = values.at(-1) ?? 0;
    assert.ok(mid > 0 && mid < 0.25, `the bar is decaying (${mid})`);
    clock.advance(200);
    assert.equal(values.at(-1), 0, 'the bar reaches zero');
    assert.deepEqual(drained, ['minecraft:chest'], 'drained fires once the bar is empty');
    prompt.dispose();
    registry.dispose();
  });

  it('cancelling before the bar fills does not complete', () => {
    const registry = new PonderRegistry();
    registry.register('minecraft:chest');
    const clock = controlledDocument();
    const prompt = new PonderPrompt({ registry, holdMs: 100, document: clock.doc });
    const completed: string[] = [];
    const cancelled: string[] = [];
    registry.events.on('complete', () => completed.push('x'));
    prompt.events.on('cancel', () => cancelled.push('x'));

    prompt.start('minecraft:chest');
    clock.advance(30);
    prompt.stop();
    assert.deepEqual(cancelled, ['x']);
    assert.deepEqual(completed, []);
    prompt.dispose();
    registry.dispose();
  });
});
