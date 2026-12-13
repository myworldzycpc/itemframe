import { after, before, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

import { installDom, type FakeDocument, type FakeElement } from './dom-shim.ts';
import {
  HoldPonder,
  Modal,
  Pagination,
  ScreenView,
  SearchBox,
  SlotBinding,
  TooltipController,
  cls,
  clsx,
  getClassPrefix,
  createButton,
  createInstructionScene,
  h,
  mergePlacements,
  plainTextOf,
  injectStylesheet,
  removeStylesheet,
  SearchInput,
  textToFragment,
} from '../src/index.ts';
import type { ScreenDefinition } from '../src/types.ts';

/** The authored GUI grid. Duplicated from `screen.ts` on purpose: a test that
 *  imports the constant it is verifying cannot catch an accidental change. */
const GUI_WIDTH = 176;
const GUI_HEIGHT = 166;

let dom: FakeDocument;
let restore: () => void;

before(() => {
  const installed = installDom();
  dom = installed.document;
  restore = installed.restore;
});

after(() => restore());

/** A two-slot definition used by most screen tests. */
function makeDefinition(extra: Partial<ScreenDefinition> = {}): ScreenDefinition {
  return {
    id: 'test:screen',
    title: { text: 'Test Screen' },
    texture: 'minecraft:gui/container/crafting_table',
    size: [GUI_WIDTH, GUI_HEIGHT],
    slots: [
      { id: 'a', x: 8, y: 8 },
      { id: 'b', x: 26, y: 8, container: 'craft' },
      { id: 'b.result', x: 80, y: 40, role: 'result', readOnly: true },
    ],
    ...extra,
  };
}

describe('class names', () => {
  it('prefixes every class', () => {
    assert.equal(cls('slot'), 'if-slot');
    assert.equal(clsx('slot', false, 'count'), 'if-slot if-count');
    assert.equal(clsx('a', null, undefined), 'if-a');
  });

  it('keeps the prefix fixed: the static stylesheet is written against it', () => {
    assert.equal(getClassPrefix(), 'if-');
    assert.equal(cls('slot'), 'if-slot');
  });
});

describe('h()', () => {
  it('applies classes, styles, attributes and text', () => {
    const el = h('div', {
      className: 'x',
      style: { left: '4px', backgroundColor: 'red', '--custom': '2' },
      dataset: { slot: 'a' },
      attrs: { role: 'button', hidden: false },
      text: 'hello',
    });
    assert.equal(el.className, 'x');
    assert.equal(el.style.left, '4px');
    assert.equal(el.style.getPropertyValue('background-color'), 'red');
    assert.equal(el.style.getPropertyValue('--custom'), '2');
    assert.equal(el.dataset.slot, 'a');
    assert.equal(el.getAttribute('role'), 'button');
    // `false` attributes are omitted rather than written as "false".
    assert.equal(el.hasAttribute('hidden'), false);
    assert.equal(el.textContent, 'hello');
  });

  it('registers listeners', () => {
    let fired = 0;
    const el = h('button', { on: { click: () => fired++ } });
    el.dispatchEvent({ type: 'click' } as unknown as Event);
    assert.equal(fired, 1);
  });
});

describe('text rendering', () => {
  it('projects runs into spans with colours and shadow classes', () => {
    const fragment = textToFragment({ text: 'Hi', color: 'red', bold: true }, { locale: undefined });
    const host = h('div');
    host.append(fragment as never);
    const spans = Array.from(host.children) as any[];
    assert.equal(spans.length, 1);
    assert.equal(spans[0].textContent, 'Hi');
    assert.equal(spans[0].style.color, '#ff5555');
    assert.equal(spans[0].style.fontWeight, 'bold');
    assert.ok(spans[0].className.includes('if-text'));
  });

  it('can disable the drop shadow', () => {
    const fragment = textToFragment('plain', { shadow: false });
    const host = h('div');
    host.append(fragment as never);
    assert.ok((host.children[0] as any).className.includes('if-text-plain'));
  });

  it('flattens to plain text', () => {
    assert.equal(plainTextOf(['a', { text: 'b' }, { text: 'c', extra: [{ text: 'd' }] }]), 'abcd');
  });
});

describe('stylesheet distribution', () => {
  /** The stylesheet the package publishes as `@itemframe/ui/style.css`. */
  const SHIPPED_CSS = readFileSync(new URL('../src/itemframe.css', import.meta.url), 'utf8');

  it('ships a static stylesheet with the expected rules', () => {
    assert.ok(SHIPPED_CSS.includes('@layer itemframe'), 'rules join the overridable layer');
    assert.ok(SHIPPED_CSS.includes('.if-slot'));
    assert.ok(SHIPPED_CSS.includes('.if-preset'));
    // A static file cannot contain template placeholders.
    assert.ok(!SHIPPED_CSS.includes('$' + '{'), 'no template placeholders leaked into the CSS');
  });

  it('attaches a fetched stylesheet once per key', () => {
    // Hosts without a bundler fetch the file and hand it to the helper.
    injectStylesheet(dom as unknown as Document, SHIPPED_CSS, 'test-ui');
    injectStylesheet(dom as unknown as Document, SHIPPED_CSS, 'test-ui');
    const styles = dom.querySelectorAll('style[data-itemframe-styles="test-ui"]');
    assert.equal(styles.length, 1);
    removeStylesheet(dom as unknown as Document, 'test-ui');
    assert.equal(dom.querySelectorAll('style[data-itemframe-styles="test-ui"]').length, 0);
  });

  it('uses a fixed class prefix so the static selectors apply', () => {
    assert.equal(cls('slot'), 'if-slot');
    assert.equal(getClassPrefix(), 'if-');
  });
});

describe('ScreenView', () => {
  it('creates one element per slot at the authored coordinates', () => {
    const view = new ScreenView({
      definition: makeDefinition(),
      environment: { document: dom as unknown as Document },
    });
    assert.equal(view.slotElements.size, 3);
    const a = view.slotElements.get('a')!;
    // Coordinates are custom properties so a stylesheet can override them.
    assert.equal(a.style.getPropertyValue('--if-x'), '8px');
    assert.equal(a.style.getPropertyValue('--if-y'), '8px');
    assert.equal(a.dataset.slot, 'a');
    assert.equal(view.slotElements.get('b')!.style.getPropertyValue('--if-x'), '26px');
    assert.equal(view.definition.size?.[0], GUI_WIDTH);
    view.dispose();
  });

  it('shows counts only above one and colours a full stack', () => {
    const stacks = new Map<string, { id: string; count: number } | null>([
      ['a', { id: 'minecraft:stone', count: 1 }],
      ['b', { id: 'minecraft:diamond', count: 64 }],
    ]);
    const view = new ScreenView({
      definition: makeDefinition(),
      environment: { document: dom as unknown as Document },
      getStack: (slotId) => stacks.get(slotId) ?? null,
    });

    const slotA = view.slotElements.get('a')!;
    const slotB = view.slotElements.get('b')!;
    // Slot children: [icon, count]
    const countA = slotA.children[1] as any;
    const countB = slotB.children[1] as any;
    assert.equal(countA.textContent, '');
    assert.equal(countA.style.display, 'none');
    assert.equal(countB.textContent, '64');
    assert.notEqual(countB.style.display, 'none');

    assert.match(slotB.getAttribute('aria-label') ?? '', /diamond . 64/);
    view.dispose();
  });

  it('updates a slot without rebuilding it', () => {
    const view = new ScreenView({
      definition: makeDefinition(),
      environment: { document: dom as unknown as Document },
    });
    const before = view.slotElements.get('a');
    view.setStack('a', { id: 'minecraft:emerald', count: 3 });
    assert.equal(view.slotElements.get('a'), before);
    assert.match(before!.getAttribute('aria-label') ?? '', /emerald . 3/);
    view.dispose();
  });

  it('highlights one slot at a time', () => {
    const view = new ScreenView({
      definition: makeDefinition(),
      environment: { document: dom as unknown as Document },
    });
    view.setHighlight('a');
    assert.ok(view.slotElements.get('a')!.classList.contains('if-slot-hover'));
    view.setHighlight('b');
    assert.equal(view.slotElements.get('a')!.classList.contains('if-slot-hover'), false);
    assert.ok(view.slotElements.get('b')!.classList.contains('if-slot-hover'));
    view.setHighlight(null);
    assert.equal(view.slotElements.get('b')!.classList.contains('if-slot-hover'), false);
    view.dispose();
  });

  it('scales the whole grid as a unit', () => {
    const view = new ScreenView({
      definition: makeDefinition(),
      environment: { document: dom as unknown as Document },
    });
    view.setScale(2);
    // One variable drives the GUI transform and the outer box (see the stylesheet).
    assert.equal(view.el.style.getPropertyValue('--if-scale'), '2');
    assert.equal(view.el.style.getPropertyValue('--if-screen-w'), `${GUI_WIDTH}px`);
    assert.equal(view.el.style.getPropertyValue('--if-screen-h'), `${GUI_HEIGHT}px`);
    view.dispose();
  });

  it('resolves a slot from an event target', () => {
    const view = new ScreenView({
      definition: makeDefinition(),
      environment: { document: dom as unknown as Document },
    });
    const slot = view.slotElements.get('b')!;
    assert.equal(view.slotFromEvent({ target: slot } as unknown as Event), 'b');
    assert.equal(view.slotFromEvent({ target: view.gui } as unknown as Event), null);
    view.dispose();
  });

  it('renders widgets and exposes them by id', () => {
    const view = new ScreenView({
      definition: makeDefinition({
        widgets: [
          { type: 'label', id: 'hint', x: 4, y: 4, text: 'Hi' },
          { type: 'button', id: 'go', x: 4, y: 20, width: 40, height: 12, label: 'Go' },
        ],
      }),
      environment: { document: dom as unknown as Document },
    });
    assert.ok(view.widget('hint'));
    assert.ok(view.widget('go'));
    view.dispose();
  });

  it('removes its DOM on dispose', () => {
    const host = h('div');
    const view = new ScreenView({
      definition: makeDefinition(),
      environment: { document: dom as unknown as Document },
    });
    host.append(view.el);
    assert.equal(host.children.length, 1);
    view.dispose();
    assert.equal(host.children.length, 0);
  });

  it('falls back to a plain background when no texture is given', () => {
    const view = new ScreenView({
      definition: makeDefinition({ texture: undefined }),
      environment: { document: dom as unknown as Document },
    });
    const background = view.gui.children[0] as HTMLElement;
    assert.equal(background.tagName, 'div');
    assert.equal(background.style.background, '#c6c6c6');
    view.dispose();
  });
});

describe('mergePlacements', () => {
  it('overrides coordinates and keeps the rest', () => {
    const merged = mergePlacements(
      [{ id: 'a', x: 0, y: 0, role: 'input' }],
      { a: { x: 12, y: 34 } },
    );
    assert.equal(merged[0].x, 12);
    assert.equal(merged[0].y, 34);
    assert.equal(merged[0].role, 'input');
  });

  it('leaves slots without coordinates untouched', () => {
    const merged = mergePlacements([{ id: 'b', x: 3, y: 4 }], {});
    assert.deepEqual(merged[0], { id: 'b', x: 3, y: 4 });
  });
});

describe('widgets', () => {
  it('renders a button with its label', () => {
    let clicks = 0;
    const button = createButton({
      label: 'Press',
      onClick: () => clicks++,
      environment: { document: dom as unknown as Document },
    });
    button.dispatchEvent({ type: 'click' } as unknown as Event);
    assert.equal(clicks, 1);
    assert.equal(button.textContent, 'Press');
  });

  it('clamps pagination instead of wrapping', () => {
    const pages: number[] = [];
    const pager = new Pagination({
      onPageChange: (page) => pages.push(page),
      maxPage: 2,
      environment: { document: dom as unknown as Document },
    });
    assert.equal(pager.page, 0);
    pager.setPage(-5);
    assert.equal(pager.page, 0);
    pager.setPage(1);
    assert.equal(pager.page, 1);
    pager.setPage(99);
    assert.equal(pager.page, 2);
    // Out-of-range requests clamp to the current value and emit nothing.
    assert.deepEqual(pages, [1, 2]);
    pager.dispose();
  });

  it('notifies the search box on Enter and clears on Escape', () => {
    const queries: string[] = [];
    const search = new SearchBox({
      onChange: (value) => queries.push(value),
      environment: { document: dom as unknown as Document },
    });
    search.el.value = 'diamond';
    search.el.dispatchEvent({ type: 'keydown', key: 'Enter' } as unknown as KeyboardEvent);
    assert.deepEqual(queries, ['diamond']);

    search.el.dispatchEvent({ type: 'keydown', key: 'Escape' } as unknown as KeyboardEvent);
    assert.deepEqual(queries, ['diamond', '']);
    search.dispose();
  });

  it('renders a tooltip for a stack and hides it again', () => {
    const tooltip = new TooltipController({ doc: dom as unknown as Document });
    tooltip.show({ id: 'minecraft:diamond', count: 3 }, { x: 10, y: 10 });
    const el = dom.querySelector('.if-tooltip');
    assert.ok(el);
    assert.match(el.textContent, /diamond/);
    // The raw id/count line is opt-in: without a locale the title already falls back
    // to the id, and there is no extra line below it.
    assert.equal(el.querySelectorAll('.if-tooltip-line').length, 0);
    assert.equal(tooltip.isVisible, true);
    tooltip.hide();
    assert.equal(tooltip.isVisible, false);
    tooltip.dispose();
  });

  it('hold bar marks the filled segments with a class the stylesheet knows', () => {
    const tooltip = new TooltipController({ doc: dom as unknown as Document });
    tooltip.show({ id: 'minecraft:chest', count: 1 }, { x: 10, y: 10 });
    tooltip.setHold([
      { index: 0, filled: true },
      { index: 1, filled: true },
      { index: 2, filled: false },
    ]);
    const filled = dom.querySelectorAll('.if-tooltip-hold-cell-filled');
    assert.equal(filled.length, 2);
    tooltip.dispose();
  });

  it('renders standalone content as the white title, not a gray line', () => {
    const tooltip = new TooltipController({ doc: dom as unknown as Document });
    tooltip.showContent({ text: 'Next page' }, [], { x: 0, y: 0 });
    const title = dom.querySelector('.if-tooltip-title');
    assert.ok(title, 'standalone content is the title');
    assert.match(title!.textContent ?? '', /Next page/);
    assert.equal(dom.querySelectorAll('.if-tooltip-line').length, 0, 'no gray line');

    // Lines without a title (a hold prompt) must not leave an empty title row.
    tooltip.showContent({ text: '' }, [{ text: 'Hold [W] to ponder' }], { x: 0, y: 0 });
    assert.equal(dom.querySelector('.if-tooltip-title'), null, 'empty titles are skipped');
    assert.equal(dom.querySelectorAll('.if-tooltip-line').length, 1);
    tooltip.dispose();
  });

  it('can show the raw id when asked', () => {
    const tooltip = new TooltipController({ doc: dom as unknown as Document, showItemId: true });
    tooltip.show({ id: 'minecraft:diamond', count: 3 }, { x: 10, y: 10 });
    const line = dom.querySelector('.if-tooltip-line');
    assert.ok(line, 'the id line is rendered when showItemId is on');
    assert.match(line.textContent, /minecraft:diamond × 3/);
    tooltip.dispose();
  });
});

describe('ponder scenes', () => {
  it('derives steps from inputs, station and output', () => {
    const scene = createInstructionScene({
      id: 'test:recipe',
      title: 'Test',
      inputs: [{ id: 'minecraft:oak_planks', count: 4 }],
      station: { id: 'minecraft:crafting_table', count: 1 },
      output: { id: 'minecraft:stick', count: 4 },
    });
    assert.equal(scene.id, 'test:recipe');
    assert.equal(scene.steps.length, 3);
    assert.deepEqual(scene.steps[0].items?.[0], { id: 'minecraft:oak_planks', count: 4 });
    assert.deepEqual(scene.steps[2].items?.[0], { id: 'minecraft:stick', count: 4 });
  });

  it('appends extra steps and omits the station step when absent', () => {
    const scene = createInstructionScene({
      id: 'test:bare',
      title: 'Bare',
      inputs: [],
      output: { id: 'minecraft:stone', count: 1 },
      extraSteps: [{ text: 'Done' }],
    });
    assert.equal(scene.steps.length, 3);
    assert.equal(scene.steps[2].text, 'Done');
  });
});

describe('SearchInput', () => {
  it('paints the value in a mirror layer with per-font runs', () => {
    const search = new SearchInput({
      document: dom as unknown as Document,
      placeholder: 'Search...',
      x: 25,
      y: 13,
      width: 81,
      height: 14,
    });
    // Empty: the mirror shows the placeholder in the muted style.
    assert.equal(search.field.dataset.visible, 'true');
    assert.equal(search.field.style.getPropertyValue('--if-x'), '25px');
    assert.equal(search.field.style.getPropertyValue('--if-w'), '81px');
    const mirrorEl = search.field.children[1] as unknown as FakeElement;
    assert.ok(mirrorEl, 'the mirror is the second child (after the input)');
    assert.equal(mirrorEl.classList.contains('if-search-mirror'), true);
    assert.equal(mirrorEl.classList.contains('if-search-mirror-placeholder'), true);

    search.value = 'abc 中文';
    const mirrorText = mirrorEl.children[0] as unknown as FakeElement;
    const runs = [...mirrorText.children] as unknown as FakeElement[];
    // ASCII and non-ASCII runs get different classes, which is what gives each run
    // its own shadow width in the stylesheet.
    assert.ok(runs.some((run) => run.classList.contains('if-search-run-ascii')));
    assert.ok(runs.some((run) => run.classList.contains('if-search-run-unicode')));
    assert.equal(mirrorEl.classList.contains('if-search-mirror-placeholder'), false);
    search.dispose();
  });

  it('keeps a document-level measure only while it is needed', () => {
    const search = new SearchInput({ document: dom as unknown as Document, width: 40 });
    assert.equal(dom.body.querySelector('.if-search-measure'), null, 'no measure for an empty field');
    search.value = 'abcdefghijklmnop';
    assert.ok(dom.body.querySelector('.if-search-measure'), 'the measure appears once there is text');
    search.setVisible(false);
    assert.equal(search.field.dataset.visible, 'false');
    search.dispose();
    assert.equal(dom.body.querySelector('.if-search-measure'), null, 'dispose removes the measure');
  });
});
