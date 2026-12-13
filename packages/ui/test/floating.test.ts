/**
 * Floating-layer tests: tooltip, held item, modal, progress widget, hold gesture.
 *
 * These are the pieces that live *outside* a scaled screen, which is exactly the
 * reason they used to be wrong: they are appended to `document.body`, inherit no
 * palette variables and no GUI scale from the screen they belong to. Each test
 * here pins one of those contracts down.
 */

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { Cursor, InventoryState } from '@itemframe/inventory';

import { installDom, type FakeDocument, type FakeElement } from './dom-shim.ts';
import {
  HoldPonder,
  Modal,
  ScreenView,
  SlotBinding,
  TooltipController,
  TooltipManager,
  PonderPrompt,
  PonderRegistry,
  cls,
} from '../src/index.ts';
import type { ScreenDefinition } from '../src/types.ts';

let dom: FakeDocument;
let restore: () => void;

before(() => {
  const installed = installDom();
  dom = installed.document;
  restore = installed.restore;
});

after(() => restore());

/** Depth-first search for the first element whose class list contains `name`. */
function findByClass(root: FakeElement, name: string): FakeElement | null {
  if (root.className?.split(/\s+/).includes(name)) return root;
  for (const child of root.children ?? []) {
    const found = findByClass(child as FakeElement, name);
    if (found) return found;
  }
  return null;
}

/** How many elements with `name` exist under `root`. */
function countByClass(root: FakeElement, name: string): number {
  let count = root.className?.split(/\s+/).includes(name) ? 1 : 0;
  for (const child of root.children ?? []) count += countByClass(child as FakeElement, name);
  return count;
}

/** The shim is structurally DOM-like but not nominally `Document`. */
function asDocument(value: unknown): Document {
  return value as Document;
}

function simpleScreen(extra: Partial<ScreenDefinition> = {}): ScreenDefinition {
  return {
    id: 'test:floating',
    title: { text: 'Floating' },
    size: [176, 166],
    slots: [{ id: 'main.0', x: 8, y: 8 }],
    ...extra,
  };
}

describe('floating layers', () => {
  test('the tooltip is themed and scaled outside a screen root', () => {
    const tooltip = new TooltipController({ doc: asDocument(dom) });
    tooltip.show({ id: 'minecraft:stone', count: 4 }, { x: 10, y: 10 });
    const el = findByClass(dom.body, cls('tooltip'));
    assert.ok(el, 'tooltip element exists');
    // Without `if-root` the palette variables are undefined on body and the
    // background declaration is dropped entirely — the original bug.
    assert.ok(el!.className.includes(cls('root')), 'tooltip carries the palette root class');

    tooltip.setScale(3);
    assert.equal(el!.style.getPropertyValue('--if-tooltip-scale'), '3');
    tooltip.dispose();
  });

  test('the tooltip draws a hold-to-ponder bar', () => {
    const tooltip = new TooltipController({ doc: asDocument(dom) });
    tooltip.show({ id: 'minecraft:stone', count: 1 }, { x: 10, y: 10 });
    tooltip.setHold([
      { index: 1, filled: true },
      { index: 2, filled: false },
    ]);
    const row = findByClass(dom.body, cls('tooltip-hold'));
    assert.ok(row, 'hold row exists');
    assert.equal(row!.children.length, 2);
    assert.ok((row!.children[0] as FakeElement).className.includes('filled'));
    assert.ok(!(row!.children[1] as FakeElement).className.includes('filled'));

    tooltip.setHold(null);
    assert.equal(row!.parentNode, null, 'hold row detached');
    tooltip.dispose();
  });

  test('the held item carries its count and the screen scale', () => {
    // One cursor, mirrored by one layer: a second inventory must not add a second
    // held item, which is the bug this test exists for.
    const cursor = new Cursor();
    const inventory = new InventoryState({
      slots: [{ id: 'main.0' }],
      cursor,
    });
    const view = new ScreenView({ definition: simpleScreen() });
    const binding = new SlotBinding({ view, inventory, keyboard: false, getScale: () => 2 });

    inventory.held = { id: 'minecraft:stone', count: 7 };

    const layer = findByClass(dom.body, cls('held-layer'));
    assert.ok(layer, 'held layer exists');
    assert.ok(layer!.className.includes(cls('root')));
    const count = findByClass(layer!, cls('held-count'));
    assert.equal(count!.textContent, '7');

    // Sharing the same cursor with a second binding must reuse the one layer.
    const second = new SlotBinding({ view, inventory, keyboard: false });
    assert.equal(countByClass(dom.body, cls('held-layer')), 1, 'exactly one held layer');
    second.dispose();

    binding.dispose();
    view.dispose();
    inventory.dispose();
    cursor.dispose();
  });
});

describe('progress widgets', () => {
  test('crop the sprite and clamp out-of-range values', () => {
    const definition = simpleScreen({
      slots: [],
      widgets: [
        {
          type: 'progress',
          id: 'test.flame',
          x: 56,
          y: 36,
          width: 14,
          height: 14,
          texture: 'minecraft:gui/sprites/container/furnace/lit_progress',
          direction: 'up',
        },
        {
          type: 'progress',
          id: 'test.arrow',
          x: 79,
          y: 34,
          width: 24,
          height: 16,
          texture: 'minecraft:gui/sprites/container/furnace/burn_progress',
          direction: 'right',
        },
      ],
    });
    const view = new ScreenView({ definition });

    view.setProgress('test.flame', 0.5);
    const flame = view.widget('test.flame')!;
    // The fraction is a variable; the stylesheet turns it into height and anchoring.
    assert.equal(flame.style.getPropertyValue('--if-progress'), '0.5');
    assert.equal(flame.style.getPropertyValue('--if-h'), '14px');
    assert.equal(flame.dataset.direction, 'up');

    view.setProgress('test.arrow', 2);
    assert.equal(view.progress('test.arrow'), 1);
    assert.equal(view.widget('test.arrow')!.style.getPropertyValue('--if-progress'), '1');
    assert.equal(view.widget('test.arrow')!.style.getPropertyValue('--if-w'), '24px');

    view.setProgress('test.arrow', -3);
    assert.equal(view.progress('test.arrow'), 0);
    view.dispose();
  });
});

describe('modal scaling', () => {
  test('the panel is scaled while the backdrop covers the viewport', () => {
    const modal = new Modal({
      title: { text: 'Furnace' },
      content: () => dom.createElement('div') as unknown as HTMLElement,
      scale: 2,
    });
    const backdrop = findByClass(dom.body, cls('modal-backdrop'));
    assert.ok(backdrop!.className.includes(cls('root')));

    const panel = findByClass(backdrop!, cls('modal'));
    assert.equal(panel!.style.getPropertyValue('--if-modal-scale'), '2');
    modal.close();
  });
});

describe('hold-to-ponder gesture', () => {
  test('emits start, then complete when the bar fills', () => {
    let time = 0;
    let frame: (() => void) | null = null;
    const clock = {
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

    const target = dom.createElement('div') as unknown as HTMLElement;
    const hold = new HoldPonder(target, {
      document: clock,
      holdMs: 100,
      decayMs: 200,
      segments: 4,
    });
    const seen: string[] = [];
    hold.events.on('start', () => seen.push('start'));
    hold.events.on('complete', () => seen.push('complete'));
    hold.events.on('interrupt', () => seen.push('interrupt'));

    hold.begin();
    assert.deepEqual(seen, ['start']);
    time = 60;
    frame!();
    assert.ok(Math.abs(hold.progress - 0.6) < 1e-9, `progress ${hold.progress}`);
    assert.equal(hold.segments.filter((segment) => segment.filled).length, 2);

    time = 120;
    frame!();
    assert.deepEqual(seen, ['start', 'complete']);
    hold.dispose();
  });

  test('emits interrupt when released early and decays', () => {
    let time = 0;
    let frame: (() => void) | null = null;
    const clock = {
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

    const target = dom.createElement('div') as unknown as HTMLElement;
    const hold = new HoldPonder(target, { document: clock, holdMs: 100, decayMs: 100, segments: 10 });
    const seen: string[] = [];
    hold.events.on('start', () => seen.push('start'));
    hold.events.on('complete', () => seen.push('complete'));
    hold.events.on('interrupt', () => seen.push('interrupt'));

    hold.begin();
    time = 40;
    frame!();
    hold.release();
    assert.deepEqual(seen, ['start', 'interrupt']);

    time = 140;
    frame!();
    assert.ok(hold.progress < 0.4, `decayed to ${hold.progress}`);
    hold.dispose();
  });
});

describe('tooltip anchoring and refresh', () => {
  test('a click-focus keeps the pointer anchor instead of jumping to the box', () => {
    const manager = TooltipManager.for(asDocument(dom));
    const button = dom.createElement('button') as FakeElement;
    button.setBoundingRect({ left: 100, top: 100, width: 40, height: 20 });
    dom.body.append(button);
    manager.register(button as unknown as HTMLElement, () => ({ stack: null, description: 'Button' }));

    button.dispatchEvent({ type: 'pointerover', clientX: 12, clientY: 34 });
    const tip = findByClass(dom.body, cls('tooltip'))!;
    // The controller offsets the box by its 12px margin from the pointer.
    assert.equal(tip.style.getPropertyValue('--if-tooltip-x'), '24px');
    assert.equal(tip.style.getPropertyValue('--if-tooltip-y'), '46px');

    // Clicking focuses the button; the pointer did not move, so the tooltip must not.
    button.dispatchEvent({ type: 'focus' });
    assert.equal(tip.style.getPropertyValue('--if-tooltip-x'), '24px', 'pointer anchor kept');
    assert.equal(tip.style.getPropertyValue('--if-tooltip-y'), '46px');

    // Keyboard focus with no hover still anchors at the element box.
    manager.hide();
    button.dispatchEvent({ type: 'pointerout' });
    button.dispatchEvent({ type: 'focus' });
    assert.equal(tip.style.getPropertyValue('--if-tooltip-x'), '132px', 'box centre + margin');
    manager.dispose();
  });

  test('refresh() re-reads a standalone description without a pointer move', () => {
    const manager = TooltipManager.for(asDocument(dom));
    const button = dom.createElement('button') as FakeElement;
    dom.body.append(button);
    let label = 'Showing craftable recipes only';
    manager.register(button as unknown as HTMLElement, () => ({ stack: null, description: label }));

    button.dispatchEvent({ type: 'pointerover', clientX: 5, clientY: 5 });
    const tip = findByClass(dom.body, cls('tooltip'))!;
    assert.ok(tip.textContent!.includes('Showing craftable recipes only'));

    label = 'Showing all recipes';
    manager.refresh();
    assert.ok(tip.textContent!.includes('Showing all recipes'), 'title updated in place');
    assert.ok(!tip.textContent!.includes('Showing craftable'), 'the old label is gone');
    manager.dispose();
  });
});

describe('ponder completion reset', () => {
  /** A DOM shim document whose animation frames run only when the test advances them. */
  function controlledDocument(base: FakeDocument) {
    let time = 0;
    let frame: ((now: number) => void) | null = null;
    const document = {
      createElement: (tag: string) => base.createElement(tag),
      defaultView: {
        performance: { now: () => time },
        requestAnimationFrame: (callback: (now: number) => void) => {
          frame = callback;
          return 1;
        },
        cancelAnimationFrame: () => {
          frame = null;
        },
      },
    };
    return {
      document,
      advance(ms: number): void {
        time += ms;
        const callback = frame;
        frame = null;
        callback?.(time);
      },
    };
  }

  /** Wire one inventory slot into a binding that shares a controlled prompt. */
  function createPonder() {
    const registry = new PonderRegistry();
    registry.register('minecraft:stone');
    const clock = controlledDocument(dom);
    const prompt = new PonderPrompt({
      registry,
      holdMs: 100,
      decayMs: 200,
      document: clock.document as unknown as Document,
    });
    const inventory = new InventoryState({ slots: [{ id: 'main.0' }] });
    inventory.set('main.0', { id: 'minecraft:stone', count: 1 });
    const view = new ScreenView({ definition: simpleScreen() });
    const binding = new SlotBinding({ view, inventory, ponder: prompt, keyboard: true });
    const slotEl = view.slotElements.get('main.0') as unknown as FakeElement;
    const root = view.el as unknown as FakeElement;
    slotEl.dispatchEvent({ type: 'pointerover', clientX: 20, clientY: 20 });
    root.dispatchEvent({ type: 'pointerover', target: slotEl, clientX: 20, clientY: 20 });
    const tip = findByClass(dom.body, cls('tooltip'))!;
    return {
      registry,
      clock,
      prompt,
      binding,
      view,
      inventory,
      tip,
      lines: () =>
        Array.from(tip.querySelectorAll(`.${cls('tooltip-line')}`)).map((line) => line.textContent),
      holdCells: () => tip.querySelectorAll(`.${cls('tooltip-hold-cell')}`).length,
      filledCells: () => tip.querySelectorAll(`.${cls('tooltip-hold-cell-filled')}`).length,
      press: () => root.dispatchEvent({ type: 'keydown', key: 'w', code: 'KeyW', target: view.el }),
      release: () => root.dispatchEvent({ type: 'keyup', key: 'w', code: 'KeyW', target: view.el }),
      click: () => {
        root.dispatchEvent({ type: 'pointerdown', target: slotEl, clientX: 20, clientY: 20, button: 0 });
        (globalThis.window as unknown as FakeElement).dispatchEvent({ type: 'pointerup' });
      },
      dispose: () => {
        binding.dispose();
        view.dispose();
        inventory.dispose();
        prompt.dispose();
        registry.dispose();
      },
    };
  }

  test('a completed hold resets its bar and the prompt line returns', () => {
    const harness = createPonder();
    harness.press();
    harness.clock.advance(60);
    assert.ok(harness.filledCells() > 0, 'the bar is filling');

    // Past the completion point: the bar is gone at once and the prompt line is back.
    harness.clock.advance(80);
    assert.equal(harness.holdCells(), 0, 'a completed hold keeps no progress');
    assert.ok(
      harness.lines().some((line) => line.includes('Hold [W]')),
      'the prompt line returned',
    );

    // Starting again begins from zero: a short hold must not complete instantly.
    harness.release();
    harness.press();
    harness.clock.advance(50);
    assert.ok(
      harness.filledCells() > 0 && harness.filledCells() < 40,
      `the fresh hold is partial (${harness.filledCells()} / 40)`,
    );
    harness.release();
    harness.dispose();
  });


  test('picking the stack up and placing it back restores the tooltip and prompt', async () => {
    const harness = createPonder();
    assert.ok(harness.lines().some((line) => line.includes('Hold [W]')), 'prompt visible on hover');

    // Picking up hides item tooltips while the cursor carries a stack.
    harness.click();
    assert.equal(harness.tip.dataset.visible, 'false', 'carrying hides the item tooltip');

    // Placing it back must bring the tooltip (and its ponder line) back without a
    // re-hover: the click that ends the gesture re-reads the hovered slot.
    await new Promise((resolve) => setTimeout(resolve, 500));
    harness.click();
    assert.equal(harness.tip.dataset.visible, 'true', 'the tooltip returns after placing');
    assert.ok(
      harness.lines().some((line) => line.includes('Hold [W]')),
      'the prompt line returns too',
    );
    harness.dispose();
  });


  test('a decaying bar is dropped when the stack is picked up and placed back', async () => {
    const harness = createPonder();
    harness.press();
    harness.clock.advance(60);
    harness.release();
    harness.clock.advance(40);
    assert.ok(harness.holdCells() > 0, 'the bar is decaying');

    // Picking up ends the gesture: the half-decayed bar must not survive the state
    // change, or placing the stack back shows the bar *and* the prompt together.
    harness.click();
    assert.equal(harness.tip.dataset.visible, 'false');

    await new Promise((resolve) => setTimeout(resolve, 500));
    harness.click();
    assert.equal(harness.tip.dataset.visible, 'true', 'the tooltip returns');
    assert.equal(harness.holdCells(), 0, 'no stale progress bar');
    assert.ok(
      harness.lines().some((line) => line.includes('Hold [W]')),
      'the prompt line is the only gesture hint',
    );
    harness.dispose();
  });


  test('another screen sharing the prompt does not clear the restored line', async () => {
    const harness = createPonder();
    // The site mounts a crafting page and the furnace overlay on one document, so
    // both bindings share one PonderPrompt. An idle screen must ignore the active
    // screen's gesture events instead of clearing its prompt line.
    const secondView = new ScreenView({
      definition: simpleScreen({ slots: [{ id: 'main.0', x: 8, y: 8 }] }),
    });
    const second = new SlotBinding({
      view: secondView,
      inventory: harness.inventory,
      ponder: harness.prompt,
      keyboard: false,
    });

    harness.press();
    harness.clock.advance(500);
    harness.release();
    harness.clock.advance(400);

    assert.equal(harness.holdCells(), 0, 'the bar drained');
    assert.ok(
      harness.lines().some((line) => line.includes('Hold [W]')),
      'the active screen restored the prompt line',
    );

    second.dispose();
    secondView.dispose();
    harness.dispose();
  });


  test('keys work from the document right after load, without focusing the screen', () => {
    const harness = createPonder();
    // Simulate a fresh page: no element has focus (the tests share one document).
    dom.activeElement = null;

    // A keydown on the document reaches the binding and uses the hovered slot.
    dom.dispatchEvent({ type: 'keydown', key: 'w', code: 'KeyW' });
    harness.clock.advance(60);
    assert.ok(harness.filledCells() > 0, 'the ponder bar started without a click');

    dom.dispatchEvent({ type: 'keyup', key: 'w', code: 'KeyW' });
    harness.clock.advance(400);
    assert.equal(harness.holdCells(), 0, 'the bar drained');
    assert.ok(
      harness.lines().some((line) => line.includes('Hold [W]')),
      'the prompt line is back',
    );
    harness.dispose();
  });

  test('keys typed into a form field are never swallowed', () => {
    const harness = createPonder();
    const input = dom.createElement('input') as FakeElement;
    dom.body.append(input);

    dom.dispatchEvent({ type: 'keydown', key: 'w', code: 'KeyW', target: input });
    harness.clock.advance(60);
    assert.equal(harness.holdCells(), 0, 'typing in an input does not start a ponder');
    harness.dispose();
  });

  test('releasing early drains the bar and restores the prompt line at zero', () => {
    const harness = createPonder();
    harness.press();
    harness.clock.advance(60);
    harness.release();
    // The bar is still decaying: the prompt line must not be back yet.
    harness.clock.advance(40);
    assert.ok(harness.holdCells() > 0, 'the bar is decaying');
    assert.ok(
      !harness.lines().some((line) => line.includes('Hold [W]')),
      'the prompt waits for zero',
    );
    // Past the decay: the bar is gone and the prompt line is back.
    harness.clock.advance(400);
    assert.equal(harness.holdCells(), 0);
    assert.ok(
      harness.lines().some((line) => line.includes('Hold [W]')),
      'the prompt line returned',
    );
    harness.dispose();
  });
});

describe('hover wins over focus', () => {
  test('a click that moves focus away keeps the tooltip while the pointer stays', () => {
    const manager = TooltipManager.for(asDocument(dom));
    const button = dom.createElement('button') as FakeElement;
    button.setBoundingRect({ left: 100, top: 100, width: 40, height: 20 });
    dom.body.append(button);
    manager.register(button as unknown as HTMLElement, () => ({ stack: null, description: 'Search' }));

    button.dispatchEvent({ type: 'pointerover', clientX: 12, clientY: 34 });
    const tip = findByClass(dom.body, cls('tooltip'))!;
    assert.equal(tip.dataset.visible, 'true');

    // The click focuses the button, then the click handler focuses the search input:
    // the button blurs while the pointer is still on it. The tooltip must stay.
    button.dispatchEvent({ type: 'focus' });
    button.dispatchEvent({ type: 'blur' });
    assert.equal(tip.dataset.visible, 'true', 'pointer hover keeps the tooltip');
    assert.equal(tip.style.getPropertyValue('--if-tooltip-x'), '24px', 'pointer anchor kept');

    manager.dispose();
  });

  test('a keyboard focus owns the tooltip until focus moves', () => {
    const manager = TooltipManager.for(asDocument(dom));
    const button = dom.createElement('button') as FakeElement;
    button.setBoundingRect({ left: 100, top: 100, width: 40, height: 20 });
    dom.body.append(button);
    manager.register(button as unknown as HTMLElement, () => ({ stack: null, description: 'Search' }));

    // Tab focus: positioned at the element box, and leaving with the pointer does
    // not hide it.
    button.focusVisible = true;
    button.dispatchEvent({ type: 'focus' });
    const tip = findByClass(dom.body, cls('tooltip'))!;
    assert.equal(tip.dataset.visible, 'true');
    assert.equal(tip.style.getPropertyValue('--if-tooltip-x'), '132px', 'box anchor');

    button.dispatchEvent({ type: 'pointerover', clientX: 5, clientY: 5 });
    button.dispatchEvent({ type: 'pointerout' });
    assert.equal(tip.dataset.visible, 'true', 'keyboard focus survives pointer leave');

    // Moving the keyboard focus away hides it.
    button.dispatchEvent({ type: 'blur' });
    assert.equal(tip.dataset.visible, 'false');
    manager.dispose();
  });
});
