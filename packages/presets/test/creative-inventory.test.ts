/**
 * Creative-inventory preset tests.
 *
 * The preset is DOM-bound, so everything here runs against the UI package's DOM
 * shim: structure, authored coordinates, tab paging, the `Menu` click matrix, the
 * per-tab quick-move rule, tooltips and lifetimes. Textures are resolved through
 * a stub environment — their content is never asserted, only that the right
 * sprite ids are requested and published as CSS variables, so the tests do not
 * depend on any pack being loaded.
 *
 * The preset has no inline visual styles (that is the styling contract): geometry,
 * sprites and state live in the static `presets.css`. The shim has no CSS engine,
 * so assertions read custom properties (`--if-x`, `--if-texture`, …), classes and
 * data attributes; the stylesheet's own rules are asserted against `creativeCss()`
 * where the rule is what has to be guaranteed (e.g. `display: contents`, the
 * `:hover`/`[aria-selected]` states, the search field's inset shadow).
 *
 * The tests drive clicks the way the preset's own handlers do: a synthetic
 * `pointerdown` on the slot element with `button` / `shiftKey`, exactly the
 * payload a browser pointer event carries. What the click *means* is asserted
 * through the shared cursor and the player inventory, never through DOM state,
 * because that is where `Menu` keeps the semantics.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { ItemStack } from '@itemframe/core';
import { InventoryState, type SlotDefinition } from '@itemframe/inventory';
import { TooltipManager, type IconFactory } from '@itemframe/ui';

import { installDom, type FakeDocument, type FakeElement } from '../../ui/test/dom-shim.ts';
import type { CreativeTab } from '../src/creative.ts';
import {
  DEFAULT_PERSISTENT_TABS,
  LAYOUT,
  createCreativeInventoryPreset,
  type CreativeInventoryPreset,
  type CreativeInventoryPresetOptions,
  type CreativePickAction,
} from '../src/creative-inventory.ts';
import { readFileSync } from 'node:fs';

/**
 * The shipped preset stylesheet.
 *
 * Visual rules are no longer assembled in JavaScript; the preset depends on a static
 * CSS file (published as `@itemframe/presets/style.css`), so the tests read that file
 * instead of calling a builder.
 */
const PRESET_CSS = readFileSync(new URL('../src/presets.css', import.meta.url), 'utf8');

/** The creative section of the preset stylesheet. */
function creativeCss(): string {
  const start = PRESET_CSS.indexOf('.if-preset-creative {');
  const next = PRESET_CSS.indexOf('.if-preset-recipe-book {', start);
  return start < 0 ? '' : PRESET_CSS.slice(start, next > start ? next : undefined);
}

let dom: FakeDocument;
let restore: () => void;

before(() => {
  const installed = installDom();
  dom = installed.document;
  restore = installed.restore;
});

after(() => restore());

/** Let the texture promises settle (they are always microtask-resolved stubs). */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function item(id: string): string {
  return `minecraft:${id}`;
}

/** A tab with `count` distinct catalogue entries. */
function makeTab(index: number, count = 3): CreativeTab {
  return {
    id: `tab_${index}`,
    title: `Tab ${index}`,
    icon: item(`item_${index}_0`),
    items: Array.from({ length: count }, (_, entry) => item(`item_${index}_${entry}`)),
  };
}

function makeTabs(count: number, itemsPerTab = 3): CreativeTab[] {
  return Array.from({ length: count }, (_, index) => makeTab(index, itemsPerTab));
}

function makeOptions(
  overrides: Partial<CreativeInventoryPresetOptions> = {},
): CreativeInventoryPresetOptions {
  return { tabs: makeTabs(3), environment: {}, ...overrides };
}

/** Create a preset and attach it to the fake body. */
function create(options: CreativeInventoryPresetOptions = makeOptions()): CreativeInventoryPreset {
  const preset = createCreativeInventoryPreset(options);
  dom.body.append(preset.el as unknown as FakeElement);
  return preset;
}

/**
 * A host-owned player inventory with the standard `main.N` / `hotbar.N` ids.
 * Kept local so the test does not depend on the layout helpers' coordinates.
 */
function makeHostInventory(): InventoryState {
  const slots: SlotDefinition[] = [];
  for (let index = 0; index < 27; index += 1) {
    slots.push({ id: `main.${index}`, container: 'main', role: 'player-inventory', group: 'main' });
  }
  for (let index = 0; index < 9; index += 1) {
    slots.push({ id: `hotbar.${index}`, container: 'hotbar', role: 'player-inventory', group: 'hotbar' });
  }
  return new InventoryState({ slots, hotbar: slots.slice(27).map((slot) => slot.id) });
}

/**
 * The shim accepts plain event payloads (`{ type, button, clientY, … }`) while the
 * DOM typings only allow a real `Event`; tests use the shim's looser signature.
 */
type TestElement = HTMLElement & { dispatchEvent(event: Record<string, unknown>): boolean };

function element(preset: CreativeInventoryPreset, selector: string): TestElement {
  const found = preset.el.querySelector(selector) as TestElement | null;
  assert.ok(found, `expected an element matching ${selector}`);
  return found;
}

function elements(preset: CreativeInventoryPreset, selector: string): TestElement[] {
  return Array.from(preset.el.querySelectorAll(selector)) as TestElement[];
}

/** The shim element behind a typed element, for `setBoundingRect`/`hasListener`. */
function shim(preset: CreativeInventoryPreset, selector: string): FakeElement {
  return element(preset, selector) as unknown as FakeElement;
}

/**
 * Read a custom property the preset wrote on an element.
 *
 * The DOM shim does not apply CSS, so `style.left`/`style.display` are no longer
 * observable by design: geometry and state are variables, classes and data
 * attributes now, and the stylesheet is asserted separately where the rule itself
 * matters.
 */
function styleVar(el: HTMLElement, name: string): string {
  return el.style.getPropertyValue(name);
}

function tabButton(preset: CreativeInventoryPreset, id: string): TestElement {
  return element(preset, `[data-tab-id="${id}"]`);
}

/** A catalogue (picker) slot element: ids are `grid.N`, not bare indexes. */
function gridSlot(preset: CreativeInventoryPreset, index: number): TestElement {
  return element(preset, `[data-slot="grid.${index}"]`);
}

/** A bound player slot element (`main.N` / `hotbar.N`). */
function boundSlot(preset: CreativeInventoryPreset, id: string): TestElement {
  return element(preset, `[data-slot="${id}"]`);
}

function destroySlot(preset: CreativeInventoryPreset): TestElement {
  return element(preset, '[data-slot="destroy"]');
}

/** Dispatch a synthetic keydown on the preset root (the keyboard target). */
function pressKey(preset: CreativeInventoryPreset, key: string): void {
  (preset.el as unknown as TestElement).dispatchEvent({ type: 'keydown', key });
}

/** Environment whose texture resolver records every requested sprite id. */
function texturedEnvironment(): {
  environment: CreativeInventoryPresetOptions['environment'];
  requested: string[];
} {
  const requested: string[] = [];
  return {
    requested,
    environment: {
      resolveImageUrl: async (textureId) => {
        requested.push(textureId);
        return `blob:${textureId}`;
      },
    },
  };
}

/** Environment with a recording icon factory, for icon/lifecycle assertions. */
function iconEnvironment(): {
  environment: CreativeInventoryPresetOptions['environment'];
  sizes: (number | undefined)[];
  stacks: string[];
  /** Raw stacks the factory was asked to *create* (null included). */
  created: (string | null)[];
} {
  const sizes: (number | undefined)[] = [];
  const stacks: string[] = [];
  const created: (string | null)[] = [];
  const factory: IconFactory = (stack, options) => {
    sizes.push(options?.size);
    stacks.push(stack?.id ?? '');
    created.push(stack?.id ?? null);
    const iconEl = dom.createElement('div');
    if (options?.className) iconEl.className = options.className;
    iconEl.textContent = stack?.id ?? '';
    return {
      el: iconEl as unknown as HTMLElement,
      setStack(next: ItemStack | null) {
        stacks.push(next?.id ?? '');
        iconEl.textContent = next?.id ?? '';
      },
      setSize() {},
      animated: false,
      dispose() {
        iconEl.remove();
      },
    };
  };
  return { environment: { createIcon: factory }, sizes, stacks, created };
}

/**
 * Environment that renders stone for a `null` stack — the reference site's
 * factory (`icons.create(stack?.id ?? 'minecraft:stone')`). A correct preset must
 * never delegate empty slots to it, so the destroy slot cannot show an item.
 */
function siteLikeEnvironment(): {
  environment: CreativeInventoryPresetOptions['environment'];
  /** Raw stacks the host factory was asked to create; null is the bug signal. */
  calls: (string | null)[];
} {
  const calls: (string | null)[] = [];
  return {
    calls,
    environment: {
      createIcon: (stack, options) => {
        calls.push(stack?.id ?? null);
        const iconEl = dom.createElement('div');
        if (options?.className) iconEl.className = options.className;
        // The fallback is exactly the site's behaviour: null becomes stone.
        iconEl.textContent = stack ? stack.id : 'stone';
        return {
          el: iconEl as unknown as HTMLElement,
          setStack(next: ItemStack | null) {
            iconEl.textContent = next?.id ?? '';
          },
          setSize() {},
          animated: false,
          dispose() {
            iconEl.remove();
          },
        };
      },
    },
  };
}

describe('layout constants', () => {
  it('matches the original site rules', () => {
    // `.creative-shell { width:195px; height:216px }`
    assert.equal(LAYOUT.width, 195);
    assert.equal(LAYOUT.height, 216);
    // `.creative-pager { width:195px; height:24px }`
    assert.equal(LAYOUT.pager.height, 24);
    assert.equal(LAYOUT.pager.buttonTop, 3);
    assert.equal(LAYOUT.pager.buttonSize, 18);
    // `.creative-panel { left:0; top:28px; width:195px; height:136px }`
    assert.equal(LAYOUT.panel.y, 28);
    assert.equal(LAYOUT.panel.width, 195);
    assert.equal(LAYOUT.panel.height, 136);
    // `.creative-tab { width:26px; height:32px }`, top 0 / bottom 160, pitch 27
    assert.equal(LAYOUT.tabs.width, 26);
    assert.equal(LAYOUT.tabs.height, 32);
    assert.equal(LAYOUT.tabs.pitch, 27);
    assert.equal(LAYOUT.tabs.bottom, 160);
    // `GRID_X=9, GRID_Y=18, SLOT=18, 9×5`
    assert.deepEqual(
      { ...LAYOUT.grid },
      { x: 9, y: 18, columns: 9, rows: 5, pitch: 18, slotSize: 16 },
    );
    // `MAIN_Y=54`, `HOTBAR_Y=112`
    assert.equal(LAYOUT.inventory.y, 54);
    assert.equal(LAYOUT.hotbar.y, 112);
    // `.creative-scroller { left:175px; top:18px; … }`, `SCROLLER_TRACK=112`
    assert.deepEqual(
      { ...LAYOUT.scroller },
      { x: 175, y: 18, width: 12, handleHeight: 15, trackHeight: 112 },
    );
    // `.creative-destroy { left:173px; top:112px; width:16px; height:16px }`
    assert.deepEqual({ ...LAYOUT.destroy }, { x: 173, y: 112, width: 16, height: 16 });
    // Panel sheets are 256×256 with the GUI at the top-left.
    assert.equal(LAYOUT.sheet.size, 256);
  });

  it('ships the four persistent tabs with the admin tab defined but hidden', () => {
    assert.deepEqual(
      DEFAULT_PERSISTENT_TABS.map((tab) => tab.kind),
      ['hotbar', 'search', 'admin', 'inventory'],
    );
    assert.ok(DEFAULT_PERSISTENT_TABS.every((tab) => tab.id && tab.title));
  });
});

describe('root element and scaling', () => {
  it('hands the scale to the stylesheet through --if-scale', (t) => {
    const preset = create();
    t.after(() => preset.dispose());

    // The stylesheet owns the boxes: the root reserves `195/216 × --if-scale` and
    // the authored-size layer transforms by the same variable. JS writes neither.
    assert.equal(styleVar(preset.el, '--if-scale'), '1');
    assert.equal(preset.el.style.getPropertyValue('width'), '', 'no inline width');
    assert.equal(preset.el.style.getPropertyValue('height'), '', 'no inline height');
    assert.equal(preset.el.style.getPropertyValue('transform'), '', 'no inline transform');

    // The footprint contract from the library: a transformed child does not
    // contribute its scaled size to flow, so the root has to reserve it in CSS.
    const css = creativeCss();
    assert.match(css, /calc\(195px \* var\(--if-scale, 1\)\)/);
    assert.match(css, /calc\(216px \* var\(--if-scale, 1\)\)/);
    assert.match(css, /transform: scale\(var\(--if-scale, 1\)\)/);

    preset.setScale(2);
    assert.equal(styleVar(preset.el, '--if-scale'), '2');
    assert.equal(styleVar(preset.el, 'width'), '', 'the box is still a CSS rule');

    preset.setScale(Number.NaN);
    preset.setScale(0);
    assert.equal(styleVar(preset.el, '--if-scale'), '2', 'invalid scales are ignored');
  });

  it('fitTo scales to the container and respects the cap', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    const container = dom.createElement('div');
    container.setBoundingRect({ width: 390, height: 432 });
    assert.equal(preset.fitTo(container as unknown as HTMLElement), 2);
    assert.equal(styleVar(preset.el, '--if-scale'), '2');
    assert.equal(preset.fitTo(container as unknown as HTMLElement, 1.25), 1.25);
    assert.equal(styleVar(preset.el, '--if-scale'), '1.25');

    const tall = dom.createElement('div');
    tall.setBoundingRect({ width: 1950, height: 216 });
    assert.equal(preset.fitTo(tall as unknown as HTMLElement), 1, 'height limits the scale');
  });

  it('keeps the whole interactive area hit-testable', (t) => {
    const preset = create();
    t.after(() => preset.dispose());

    // Regression: the page bug was a `pointer-events: none` root/overlay, which
    // made every tab, slot and scrollbar dead even though the handlers existed.
    // No ancestor of an interactive element may opt out of hit testing.
    const ancestors = [
      preset.el,
      element(preset, '.if-preset-creative__layer'),
      element(preset, '.if-preset-creative__shell'),
      element(preset, '.if-preset-creative__stage'),
      element(preset, '.if-preset-creative__panel'),
      element(preset, '.if-preset-creative__grid'),
      element(preset, '.if-preset-creative__main'),
      element(preset, '.if-preset-creative__hotbar'),
    ];
    for (const node of ancestors) {
      assert.notEqual(node.style.pointerEvents, 'none');
      // The shim stores CSS properties under their kebab-case names, so check the
      // declared value too; a browser file would only hide `none` in a rule.
      assert.notEqual(node.style.getPropertyValue('pointer-events'), 'none');
    }

    // The always-visible layers must not be full-panel boxes covering the grid:
    // the stylesheet makes them `display: contents` and they contain only their
    // own slots. This is the CSS half of the regression guard — the shim does not
    // apply CSS, so assert the rule text rather than a computed display.
    const css = creativeCss();
    assert.match(css, /__hotbar\s*\{[^}]*display: contents/);
    assert.match(css, /__grid\[data-visible="true"\][\s\S]*?display: contents/);
    assert.match(css, /__main\[data-visible="true"\][\s\S]*?display: contents/);
    assert.equal(shim(preset, '.if-preset-creative__grid').childCount, 45);
    assert.equal(shim(preset, '.if-preset-creative__hotbar').childCount, 9);
    assert.equal(shim(preset, '.if-preset-creative__main').childCount, 27);

    // Every control has a real listener, not just a visual.
    assert.equal(gridSlot(preset, 0).dataset.kind, 'picker', 'catalogue slots are picker widgets');
    assert.equal(boundSlot(preset, 'hotbar.0').dataset.kind, 'slot', 'hotbar slots are bound widgets');
    assert.equal(destroySlot(preset).dataset.kind, 'destroy', 'the destroy slot is a destroy widget');
    assert.ok(shim(preset, '[data-tab-id="search"]').hasListener('click'));
    assert.ok(shim(preset, '[data-slot="grid.0"]').hasListener('pointerdown'));
    assert.ok(shim(preset, '[data-slot="hotbar.0"]').hasListener('pointerdown'));
    assert.ok(shim(preset, '[data-slot="destroy"]').hasListener('pointerdown'));
    assert.ok(shim(preset, '[data-creative-scroll-track]').hasListener('pointerdown'));
    assert.ok(shim(preset, '[data-creative-page="previous"]').hasListener('click'));
    assert.ok(shim(preset, '[data-creative-page="next"]').hasListener('click'));

    // ...and a click actually reaches the menu (cursor takes one item).
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(preset.menu.cursor.stack?.id, 'minecraft:item_0_0');
    assert.equal(preset.menu.cursor.stack?.count, 1);
  });
});

describe('tab strip', () => {
  it('fills the top row first, then continues on the bottom row', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ tabs: makeTabs(7), environment }));
    t.after(() => preset.dispose());

    const tabs = elements(preset, '[data-tab-kind="item"]');
    assert.equal(tabs.length, 7);

    // `placeTabButton()`: x = 27 * column, top row y=0, bottom row y=160. The
    // position is a custom property, not an inline `left`, so the tab page can be
    // restyled from CSS.
    const expected = [
      { x: '0px', y: '0px' },
      { x: '27px', y: '0px' },
      { x: '54px', y: '0px' },
      { x: '81px', y: '0px' },
      { x: '108px', y: '0px' },
      { x: '0px', y: '160px' },
      { x: '27px', y: '160px' },
    ];
    for (let index = 0; index < expected.length; index += 1) {
      const button = tabButton(preset, `tab_${index}`);
      assert.equal(styleVar(button, '--if-x'), expected[index].x, `tab ${index} x`);
      assert.equal(styleVar(button, '--if-y'), expected[index].y, `tab ${index} y`);
      assert.equal(button.dataset.visible, 'true');
      assert.equal(button.style.getPropertyValue('left'), '', 'no inline left');
    }

    // Sprites: N = column + 1, row decides top/bottom. The selection decides
    // which variable the stylesheet paints, so both variants are resolved.
    await flush();
    assert.match(styleVar(tabButton(preset, 'tab_0'), '--if-texture-selected'), /tab_top_selected_1/);
    assert.match(styleVar(tabButton(preset, 'tab_4'), '--if-texture'), /tab_top_unselected_5/);
    assert.match(styleVar(tabButton(preset, 'tab_5'), '--if-texture'), /tab_bottom_unselected_1/);
    assert.match(styleVar(tabButton(preset, 'tab_6'), '--if-texture'), /tab_bottom_unselected_2/);
    // The row is a data attribute, because the icon offset is a CSS rule.
    assert.equal(tabButton(preset, 'tab_6').dataset.spriteRow, 'bottom');
  });

  it('places the persistent tabs in the fixed right-hand slots and shows them', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    // hotbar: top column 5 → 195 - 27*(7-5) + 1 = 142
    const hotbar = tabButton(preset, 'hotbar');
    assert.equal(styleVar(hotbar, '--if-x'), '142px');
    assert.equal(styleVar(hotbar, '--if-y'), '0px');
    // search: top column 6 → 169
    const search = tabButton(preset, 'search');
    assert.equal(styleVar(search, '--if-x'), '169px');
    assert.equal(styleVar(search, '--if-y'), '0px');
    // inventory: bottom column 6 → 169 / y 160
    const inventory = tabButton(preset, 'inventory');
    assert.equal(styleVar(inventory, '--if-x'), '169px');
    assert.equal(styleVar(inventory, '--if-y'), '160px');
    // Regression: persistent tabs used to be created hidden and never shown, so
    // the page saw no tabs at all. Visibility is `data-visible` now.
    for (const button of [hotbar, search, inventory]) {
      assert.equal(button.dataset.visible, 'true');
    }
    // op_blocks/admin was hidden by commit 79a6341.
    assert.equal(preset.el.querySelector('[data-tab-id="admin"]'), null);
    assert.equal(preset.el.querySelector('[data-persistent-kind="admin"]'), null);

    await flush();
    assert.match(styleVar(search, '--if-texture'), /tab_top_unselected_7/);
    assert.match(styleVar(inventory, '--if-texture'), /tab_bottom_unselected_7/);
  });

  it('treats an op tab as the admin catalogue', (t) => {
    // The canonical creative-tab format reserves `op` for the operator items: they
    // are the admin tab's catalogue and must not appear in the player tabs.
    const preset = create(
      makeOptions({
        tabs: [
          { id: 'building_blocks', title: 'Building', items: ['minecraft:stone'] },
          { id: 'op', title: 'itemGroup.op', items: ['minecraft:barrier', 'minecraft:command_block'] },
        ],
      }),
    );
    t.after(() => preset.dispose());

    // The player model has one tab; the op tab is not one of them.
    assert.equal(preset.model.tabs.length, 1);
    assert.equal(preset.model.tabs[0]?.id, 'building_blocks');
    // The admin persistent tab is laid out because op items exist.
    const admin = tabButton(preset, 'admin');
    assert.ok(admin, 'the admin tab is shown when the pack lists op items');
    assert.equal(admin.dataset.visible, 'true');

    // Selecting it shows the op catalogue, not an empty grid.
    (admin as unknown as { dispatchEvent(event: unknown): void }).dispatchEvent({ type: 'click' });
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:barrier');
    assert.equal(gridSlot(preset, 1).dataset.item, 'minecraft:command_block');
  });

  it('renders exactly the persistent tabs the page asks for', (t) => {
    // The real page passes this list explicitly; it is also the default set.
    const preset = create(
      makeOptions({ showPersistentTabs: ['search', 'inventory', 'hotbar'] }),
    );
    t.after(() => preset.dispose());

    assert.equal(elements(preset, '[data-tab-kind="persistent"]').length, 3);
    for (const id of ['search', 'hotbar', 'inventory']) {
      assert.equal(tabButton(preset, id).dataset.visible, 'true', `${id} is laid out`);
    }
    assert.equal(styleVar(tabButton(preset, 'hotbar'), '--if-x'), '142px');
    assert.equal(styleVar(tabButton(preset, 'search'), '--if-x'), '169px');
    assert.equal(styleVar(tabButton(preset, 'inventory'), '--if-x'), '169px');
    assert.equal(preset.el.querySelector('[data-tab-id="admin"]'), null);
  });

  it('showPersistentTabs picks exactly which fixed tabs are laid out', (t) => {
    const preset = create(
      makeOptions({ showPersistentTabs: ['search', 'admin'] }),
    );
    t.after(() => preset.dispose());

    assert.ok(tabButton(preset, 'search'));
    const admin = tabButton(preset, 'admin');
    // admin is bottom column 5 → 142 / 160
    assert.equal(styleVar(admin, '--if-x'), '142px');
    assert.equal(styleVar(admin, '--if-y'), '160px');
    assert.equal(admin.dataset.visible, 'true');
    assert.equal(preset.el.querySelector('[data-tab-id="hotbar"]'), null);
    assert.equal(preset.el.querySelector('[data-tab-id="inventory"]'), null);
  });

  it('clicking an item tab selects it and swaps the panel sheet and title', async (t) => {
    const { environment, requested } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    assert.equal(preset.model.tabIndex, 0, 'the first item tab is selected initially');
    tabButton(preset, 'tab_2').dispatchEvent({ type: 'click' });
    assert.equal(preset.model.tabIndex, 2);

    await flush();
    // Selection is an attribute; the stylesheet picks the selected sprite through
    // [aria-selected="true"], so the unselected variant stays untouched.
    assert.equal(tabButton(preset, 'tab_2').getAttribute('aria-selected'), 'true');
    assert.match(styleVar(tabButton(preset, 'tab_2'), '--if-texture-selected'), /tab_top_selected_3/);
    assert.equal(tabButton(preset, 'tab_0').getAttribute('aria-selected'), 'false');
    assert.match(styleVar(tabButton(preset, 'tab_0'), '--if-texture'), /tab_top_unselected_1/);
    assert.equal(element(preset, '[data-creative-title]').textContent, 'Tab 2');
    assert.match(
      styleVar(element(preset, '[data-creative-panel]'), '--if-texture'),
      /container\/creative_inventory\/tab_items/,
    );
    assert.ok(requested.includes('minecraft:gui/container/creative_inventory/tab_items'));
  });

  it('the search tab focuses the field, searches every tab and shows the results', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    // The field wrapper carries `data-creative-search`; the real input is its first
    // child (the shared SearchInput paints the text through a mirror layer).
    const searchFieldEl = element(preset, '[data-creative-search]');
    const searchInput = searchFieldEl.children[0] as unknown as FakeElement & { value: string };
    assert.equal(searchFieldEl.dataset.visible, 'false', 'hidden outside the search tab');
    assert.equal(searchInput.getAttribute('placeholder'), '搜索...');

    tabButton(preset, 'search').dispatchEvent({ type: 'click' });
    assert.equal(searchFieldEl.dataset.visible, 'true');
    assert.equal(dom.activeElement, searchInput, 'the field is focused');
    assert.equal(element(preset, '[data-creative-title]').textContent, '搜索物品');
    await flush();
    assert.match(
      styleVar(element(preset, '[data-creative-panel]'), '--if-texture'),
      /container\/creative_inventory\/tab_item_search/,
    );

    searchInput.value = 'item_1_';
    searchInput.dispatchEvent({ type: 'input' });
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_1_0');
    assert.equal(gridSlot(preset, 1).dataset.item, 'minecraft:item_1_1');
    assert.equal(gridSlot(preset, 2).dataset.item, 'minecraft:item_1_2');
    assert.equal(gridSlot(preset, 3).dataset.item, '');

    // Leaving the search tab restores the item grid.
    tabButton(preset, 'tab_0').dispatchEvent({ type: 'click' });
    assert.equal(searchFieldEl.dataset.visible, 'false');
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_0');
  });

  it('the survival inventory tab shows the main-inventory panel, player slots and destroy slot', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    const destroy = destroySlot(preset);
    assert.equal(destroy.dataset.visible, 'false');
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });

    assert.equal(destroy.dataset.visible, 'true');
    assert.equal(element(preset, '[data-creative-title]').textContent, '');
    assert.equal(element(preset, '.if-preset-creative__grid').dataset.visible, 'false');
    assert.equal(element(preset, '.if-preset-creative__main').dataset.visible, 'true');
    // The hotbar row is drawn on every creative panel sheet.
    assert.equal(element(preset, '.if-preset-creative__hotbar').dataset.visible, 'true');
    await flush();
    assert.match(
      styleVar(element(preset, '[data-creative-panel]'), '--if-texture'),
      /container\/creative_inventory\/tab_inventory/,
    );
  });

  it('the hotbar tab shows the saved-hotbar panel', (t) => {
    const preset = create();
    t.after(() => preset.dispose());

    tabButton(preset, 'hotbar').dispatchEvent({ type: 'click' });
    assert.equal(element(preset, '[data-creative-title]').textContent, '已保存的快捷栏');
    assert.equal(element(preset, '.if-preset-creative__grid').dataset.visible, 'false');
    assert.equal(element(preset, '.if-preset-creative__main').dataset.visible, 'false');
    assert.equal(element(preset, '.if-preset-creative__hotbar').dataset.visible, 'true');
    assert.equal(destroySlot(preset).dataset.visible, 'false');
  });

  it('the admin tab becomes an empty item grid when enabled', (t) => {
    const preset = create(makeOptions({ showPersistentTabs: ['hotbar', 'search', 'admin', 'inventory'] }));
    t.after(() => preset.dispose());
    tabButton(preset, 'admin').dispatchEvent({ type: 'click' });
    assert.equal(element(preset, '[data-creative-title]').textContent, '管理员用品');
    assert.equal(element(preset, '.if-preset-creative__grid').dataset.visible, 'true');
    assert.equal(gridSlot(preset, 0).dataset.item, '');
    assert.equal(element(preset, '[data-creative-scroll-track]').dataset.enabled, 'false');
  });

  it("draws each tab's own icon and only falls back to its first item", (t) => {
    const { environment, created } = iconEnvironment();
    // The curated data carries `tabs[].icon`; the site maps it to `CreativeTab.icon`.
    // A tab without one must fall back to its first catalogue item, nothing else.
    const preset = create(
      makeOptions({
        environment,
        tabs: [
          { id: 'own_icon', title: 'Own', icon: 'minecraft:special_icon', items: ['minecraft:first_item'] },
          { id: 'fallback', title: 'Fallback', items: ['minecraft:first_fallback_item'] },
        ],
      }),
    );
    t.after(() => preset.dispose());

    assert.ok(
      created.includes('minecraft:special_icon'),
      "the explicit `tabs[].icon` is the one the factory is asked to draw",
    );
    assert.ok(
      created.includes('minecraft:first_fallback_item'),
      'a tab without an icon falls back to its first item',
    );
    // The grid legitimately draws every catalogue item, so only the tab button itself
    // can prove which icon the tab chose; that is asserted below.

    // The icon lives inside the tab button, not on the root or next to the grid.
    const own = tabButton(preset, 'own_icon');
    const iconWrap = own.children[0] as TestElement | undefined;
    assert.ok(iconWrap, 'the tab button holds an icon wrapper');
    assert.equal(iconWrap.children.length, 1, 'the wrapper holds exactly one icon');
    assert.equal(
      (iconWrap.children[0] as HTMLElement).textContent,
      'minecraft:special_icon',
      'the rendered icon is the tab icon',
    );
  });
});

describe('tab paging', () => {
  it('pages the tab strip with the top buttons and the indicator', (t) => {
    const preset = create(makeOptions({ tabs: makeTabs(12) }));
    t.after(() => preset.dispose());

    const label = element(preset, '[data-creative-page-label]');
    const previousEl = element(preset, '[data-creative-page="previous"]');
    const nextEl = element(preset, '[data-creative-page="next"]');
    const previous = previousEl as unknown as HTMLButtonElement;
    const next = nextEl as unknown as HTMLButtonElement;

    // NeoForge widget geometry: 18×18 at top 3, left/right edges. Geometry and
    // the sprite variants are stylesheet rules; the preset only flips `disabled`.
    assert.equal(styleVar(previousEl, 'left'), '', 'no inline left');
    assert.equal(styleVar(nextEl, 'right'), '', 'no inline right');
    const css = creativeCss();
    assert.match(css, /__page-button\s*\{[^}]*width: 18px;[^}]*height: 18px/);
    assert.match(css, /__page-button\[data-creative-page="previous"\]\s*\{\s*left: 0;/);
    assert.match(css, /__page-button\[data-creative-page="next"\]\s*\{\s*right: 0;/);

    assert.equal(label.textContent, '1 / 2');
    assert.equal(previous.disabled, true);
    assert.equal(next.disabled, false);
    assert.equal(tabButton(preset, 'tab_0').dataset.visible, 'true');
    assert.equal(tabButton(preset, 'tab_10').dataset.visible, 'false');

    nextEl.dispatchEvent({ type: 'click' });
    assert.equal(label.textContent, '2 / 2');
    assert.equal(tabButton(preset, 'tab_10').dataset.visible, 'true');
    assert.equal(styleVar(tabButton(preset, 'tab_10'), '--if-x'), '0px');
    assert.equal(styleVar(tabButton(preset, 'tab_11'), '--if-x'), '27px');
    assert.equal(tabButton(preset, 'tab_0').dataset.visible, 'false');
    assert.equal(previous.disabled, false);
    assert.equal(next.disabled, true);

    previousEl.dispatchEvent({ type: 'click' });
    assert.equal(label.textContent, '1 / 2');
    assert.equal(tabButton(preset, 'tab_0').dataset.visible, 'true');
  });

  it('disables both buttons when there is a single tab page', (t) => {
    const preset = create(makeOptions({ tabs: makeTabs(10) }));
    t.after(() => preset.dispose());
    assert.equal(element(preset, '[data-creative-page-label]').textContent, '1 / 1');
    assert.equal(
      (element(preset, '[data-creative-page="previous"]') as unknown as HTMLButtonElement).disabled,
      true,
    );
    assert.equal(
      (element(preset, '[data-creative-page="next"]') as unknown as HTMLButtonElement).disabled,
      true,
    );
  });
});

describe('row-based item scrolling', () => {
  it('keeps the thumb at its native 12×15 size and moves it by rows', (t) => {
    const { environment } = texturedEnvironment();
    // 50 items over a 9-column grid = six rows; five are visible, so exactly one
    // scroll position exists (the old page-based maxPage happened to be 1 too).
    const preset = create(makeOptions({ tabs: [makeTab(0, 50), makeTab(1)], environment }));
    t.after(() => preset.dispose());

    const track = shim(preset, '[data-creative-scroll-track]');
    track.setBoundingRect({ left: 0, top: 0, width: 12, height: 112 });
    assert.equal(track.dataset.enabled, 'true');
    assert.equal(preset.maxScrollRow, 1);
    assert.equal(preset.scrollRow, 0);

    const handle = element(preset, '[data-creative-scroller]');
    // Vanilla keeps the 12×15 sprite; the size is a stylesheet rule and the only
    // dynamic value is the thumb's travel.
    const css = creativeCss();
    assert.match(css, /__scroller-handle\s*\{[^}]*width: 12px;[^}]*height: 15px/);
    assert.equal(styleVar(handle, 'width'), '', 'no inline thumb width');
    assert.equal(styleVar(handle, 'height'), '', 'no inline thumb height');
    assert.equal(styleVar(handle, '--if-scroller-top'), '0px');

    preset.scrollByRows(1);
    assert.equal(preset.scrollRow, 1);
    // Only the travel is proportional: the 112 px track minus the 15 px thumb.
    assert.equal(styleVar(handle, '--if-scroller-top'), '97px');
    assert.equal(styleVar(handle, 'height'), '', 'the thumb never stretches');
    // Row 1 starts at item 9, not at item 45 (that was the page-based bug).
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_9');

    // Values clamp to the row range.
    preset.scrollByRows(99);
    assert.equal(preset.scrollRow, 1);
    preset.scrollByRows(-99);
    assert.equal(preset.scrollRow, 0);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_0');

    // A different tab starts at its own first row, and the picker hands out the
    // item currently under the slot (not a stale page item).
    preset.scrollByRows(1);
    tabButton(preset, 'tab_1').dispatchEvent({ type: 'click' });
    assert.equal(preset.scrollRow, 0);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_1_0');
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(preset.menu.cursor.stack?.id, 'minecraft:item_1_0');
  });

  it('reaches every item on a 5×4 grid (60 items → 12 rows, max scroll row 8)', (t) => {
    // The host sheet may use a different grid shape; the row arithmetic follows
    // `columns`/`rows` instead of the model's fixed 45-item page size.
    const items = Array.from({ length: 60 }, (_, index) => `minecraft:item_${index}`);
    const preset = create(
      makeOptions({
        tabs: [{ id: 'big', title: 'Big', items }],
        columns: 5,
        rows: 4,
      }),
    );
    t.after(() => preset.dispose());

    assert.equal(shim(preset, '.if-preset-creative__grid').childCount, 20);
    assert.equal(preset.maxScrollRow, 8, 'ceil(60 / 5) - 4 rows of travel');
    assert.equal(preset.scrollRow, 0);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0');

    preset.scrollByRows(8);
    assert.equal(preset.scrollRow, 8);
    const handle = element(preset, '[data-creative-scroller]');
    assert.equal(styleVar(handle, '--if-scroller-top'), '97px');
    // Window starts at row 8 → item 40; the final row (items 55–59) is visible.
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_40');
    assert.equal(gridSlot(preset, 15).dataset.item, 'minecraft:item_55');
    assert.equal(gridSlot(preset, 19).dataset.item, 'minecraft:item_59');
    // The scrolled slot is what a pick takes (this is what used to miss steel_pipe).
    gridSlot(preset, 19).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(preset.menu.cursor.stack?.id, 'minecraft:item_59');
  });

  it('drags and click-jumps to rows', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ tabs: [makeTab(0, 50), makeTab(1)], environment }));
    t.after(() => preset.dispose());

    const track = shim(preset, '[data-creative-scroll-track]');
    track.setBoundingRect({ left: 0, top: 0, width: 12, height: 112 });
    const handle = element(preset, '[data-creative-scroller]');

    // Pointer down near the bottom of the track jumps to the last row.
    track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 6, clientY: 110, pointerId: 1 });
    assert.equal(preset.scrollRow, 1);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_9');
    assert.equal(styleVar(handle, '--if-scroller-top'), '97px');

    // While captured, moving the pointer scrolls continuously.
    track.dispatchEvent({ type: 'pointermove', clientX: 6, clientY: 0, pointerId: 1 });
    assert.equal(preset.scrollRow, 0);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_0');
    assert.equal(styleVar(handle, '--if-scroller-top'), '0px');

    track.dispatchEvent({ type: 'pointerup', pointerId: 1 });
    track.dispatchEvent({ type: 'pointermove', clientX: 6, clientY: 110, pointerId: 1 });
    assert.equal(preset.scrollRow, 0, 'the drag ends with pointerup');

    await flush();
    assert.match(styleVar(handle, '--if-texture'), /creative_inventory\/scroller"/);
  });

  it('moves the wheel one row per notch and clamps at the ends', (t) => {
    const items = Array.from({ length: 60 }, (_, index) => `minecraft:entity_${index}`);
    const preset = create(
      makeOptions({ tabs: [{ id: 'big', title: 'Big', items }], columns: 5, rows: 4 }),
    );
    t.after(() => preset.dispose());
    const panel = element(preset, '[data-creative-panel]');

    panel.dispatchEvent({ type: 'wheel', deltaY: 120 });
    assert.equal(preset.scrollRow, 1);
    panel.dispatchEvent({ type: 'wheel', deltaY: 120 });
    assert.equal(preset.scrollRow, 2);
    panel.dispatchEvent({ type: 'wheel', deltaY: -120 });
    assert.equal(preset.scrollRow, 1);

    preset.scrollByRows(20);
    assert.equal(preset.scrollRow, 8);
    panel.dispatchEvent({ type: 'wheel', deltaY: 120 });
    assert.equal(preset.scrollRow, 8, 'the wheel clamps at the last row');
    preset.scrollByRows(-20);
    panel.dispatchEvent({ type: 'wheel', deltaY: -120 });
    assert.equal(preset.scrollRow, 0, 'the wheel clamps at the first row');
  });

  it('shows the disabled sprite and ignores the track when everything fits', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    const track = shim(preset, '[data-creative-scroll-track]');
    track.setBoundingRect({ left: 0, top: 0, width: 12, height: 112 });
    assert.equal(preset.maxScrollRow, 0);
    assert.equal(track.dataset.enabled, 'false');
    const handle = element(preset, '[data-creative-scroller]');
    assert.equal(styleVar(handle, 'height'), '', 'the authored handle size is CSS');
    assert.equal(styleVar(handle, '--if-scroller-top'), '0px');

    track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 6, clientY: 90, pointerId: 1 });
    assert.equal(preset.scrollRow, 0);

    await flush();
    // Both variants are variables; [data-enabled="false"] picks the disabled one.
    assert.match(styleVar(handle, '--if-texture-disabled'), /creative_inventory\/scroller_disabled/);
    assert.match(
      creativeCss(),
      /data-enabled="false"\][^}]*__scroller-handle[\s\S]*?--if-texture-disabled/,
    );
  });
});

describe('picker click matrix', () => {
  it('empty cursor: left/right take one, middle/shift take a full stack', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    const cursor = preset.menu.cursor;

    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.deepEqual(cursor.stack, { id: 'minecraft:item_0_0', count: 1 });

    cursor.clear();
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 2 });
    assert.deepEqual(cursor.stack, { id: 'minecraft:item_0_0', count: 1 });

    cursor.clear();
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 1 });
    assert.deepEqual(cursor.stack, { id: 'minecraft:item_0_0', count: 64 });

    cursor.clear();
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 0, shiftKey: true });
    assert.deepEqual(cursor.stack, { id: 'minecraft:item_0_0', count: 64 });
    // "take a full stack (no quick move)": the bound inventory stayed untouched.
    assert.equal(preset.inventory.get('hotbar.0'), null);

    // The catalogue itself is never consumed.
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_0');
  });

  it('same item: left adds one, right destroys one from the cursor', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    const cursor = preset.menu.cursor;

    cursor.set({ id: 'minecraft:item_0_0', count: 2 });
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.deepEqual(cursor.stack, { id: 'minecraft:item_0_0', count: 3 });

    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 2 });
    assert.deepEqual(cursor.stack, { id: 'minecraft:item_0_0', count: 2 });

    // Adding respects the picker stack size.
    cursor.set({ id: 'minecraft:item_0_0', count: 64 });
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(cursor.stack?.count, 64);
  });

  it('different item: left wipes the cursor, right destroys one unit', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    const cursor = preset.menu.cursor;

    cursor.set({ id: 'minecraft:item_0_1', count: 4 });
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(cursor.stack, null, 'left click on a different item drops the held stack');

    cursor.set({ id: 'minecraft:item_0_1', count: 4 });
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 2 });
    assert.deepEqual(cursor.stack, { id: 'minecraft:item_0_1', count: 3 });
  });

  it('reports pick and destroy actions through onPick', (t) => {
    const picks: (readonly [ItemStack | null, CreativePickAction])[] = [];
    const preset = create(
      makeOptions({ onPick: (stack, action) => picks.push([stack, action] as const) }),
    );
    t.after(() => preset.dispose());

    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(picks.length, 1);
    assert.deepEqual(picks[0][0], { id: 'minecraft:item_0_0', count: 1 });
    assert.equal(picks[0][1], 'take');

    preset.menu.cursor.clear();
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 1 });
    assert.deepEqual(picks[1][0], { id: 'minecraft:item_0_0', count: 64 });
    assert.equal(picks[1][1], 'take');

    // Destroy slot reports a bare destroy (the stack is whatever the cursor had).
    preset.menu.cursor.set({ id: 'minecraft:item_0_0', count: 2 });
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    destroySlot(preset).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.deepEqual(picks[2], [null, 'destroy']);
  });

  it('mode "unlocked" draws locked items but does not let them be taken', (t) => {
    const unlocked = new Set(['minecraft:item_0_1']);
    const preset = create(
      makeOptions({ mode: 'unlocked', isUnlocked: (id) => unlocked.has(id) }),
    );
    t.after(() => preset.dispose());

    const lockedSlot = gridSlot(preset, 0);
    const openSlot = gridSlot(preset, 1);
    assert.equal(lockedSlot.dataset.locked, 'true');
    const lock = lockedSlot.querySelector('.if-preset-creative__lock') as HTMLElement | null;
    assert.ok(lock, 'the lock overlay exists');
    // Visibility is a stylesheet rule keyed on [data-locked]; no inline display.
    assert.equal(lock.style.getPropertyValue('display'), '', 'the lock visibility is CSS');
    assert.match(creativeCss(), /__slot\[data-locked="true"\] > [^{]*__lock\s*\{\s*display: block;/);
    assert.equal(openSlot.dataset.locked, 'false');
    assert.equal(preset.menu.cursor.stack, null);

    lockedSlot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(preset.menu.cursor.stack, null, 'a locked item is drawn but inert');

    openSlot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.deepEqual(preset.menu.cursor.stack, { id: 'minecraft:item_0_1', count: 1 });

    // Host state changes: refresh() repaints the locks.
    unlocked.add('minecraft:item_0_0');
    preset.refresh();
    assert.equal(lockedSlot.dataset.locked, 'false');
    // Clear the cursor first: holding a different item would trigger the
    // cursor-replacement branch instead of the take-one branch.
    preset.menu.cursor.clear();
    lockedSlot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.deepEqual(preset.menu.cursor.stack, { id: 'minecraft:item_0_0', count: 1 });
  });
});

describe('destroy slot', () => {
  it('is only rendered on the survival-inventory tab and throws away the cursor', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    const cursor = preset.menu.cursor;

    assert.equal(destroySlot(preset).dataset.visible, 'false');
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    assert.equal(destroySlot(preset).dataset.visible, 'true');
    // The destroy slot's own sprite/positioning is stylesheet work; the preset
    // only marks the widget as the destroy slot.
    assert.ok(destroySlot(preset).className.includes('if-preset-creative__destroy'));

    cursor.set({ id: 'minecraft:item_0_0', count: 2 });
    destroySlot(preset).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(cursor.stack, null);
  });

  it('shares the single document tooltip and describes itself', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    const manager = TooltipManager.for(dom as unknown as Document);
    t.after(() => manager.dispose());

    // Hover two different slots: the manager reuses one floating element.
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
    gridSlot(preset, 1).dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
    assert.equal(dom.body.querySelectorAll('.if-tooltip').length, 1);

    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    destroySlot(preset).dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
    const tooltips = dom.body.querySelectorAll('.if-tooltip');
    assert.equal(tooltips.length, 1, 'still the one shared tooltip');
    // The description is a translated string; accept the current English or the
    // original Chinese wording so a UI-copy change does not break this contract.
    assert.match((tooltips[0] as FakeElement).textContent, /destroy|销毁/i);
  });

  it('stays empty even when the host icon factory renders a null placeholder', (t) => {
    // The reference site's `createIcon` turns `null` into stone; the preset must
    // not ask it to draw empty slots, or the destroy slot would contain an item.
    const { environment, calls } = siteLikeEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    assert.ok(
      calls.every((id) => id !== null),
      'empty slots are rendered by the preset, never delegated to the host factory',
    );

    const destroy = destroySlot(preset);
    const icon = destroy.querySelector('.if-slot-icon');
    assert.ok(icon, 'the destroy widget still owns an (empty) icon box');
    assert.equal(icon.textContent, '', 'the slot itself holds no stack');
    assert.equal(destroy.dataset.item, '');
    assert.ok(!destroy.textContent?.includes('stone'));

    // Empty player slots are empty too — otherwise the same fallback would paint
    // stone into every unused survival slot.
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    const emptyHotbar = boundSlot(preset, 'hotbar.0').querySelector('.if-slot-icon');
    assert.ok(emptyHotbar);
    assert.equal(emptyHotbar.textContent, '');

    // And the empty widget is still the working destroy slot.
    preset.menu.cursor.set({ id: 'minecraft:item_0_0', count: 2 });
    destroy.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(preset.menu.cursor.stack, null);
  });
});

describe('unlock support', () => {
  it('does not add the toggle or gate picks unless unlockable', (t) => {
    // `isUnlocked` alone must not restrict anything: the toggle is the opt-in.
    const preset = create(makeOptions({ isUnlocked: () => false }));
    t.after(() => preset.dispose());

    assert.equal(preset.el.querySelector('[data-creative-only-unlocked]'), null);
    assert.equal(preset.showOnlyUnlocked, false);
    assert.equal(gridSlot(preset, 0).dataset.locked, 'false');
    gridSlot(preset, 0).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.deepEqual(preset.menu.cursor.stack, { id: 'minecraft:item_0_0', count: 1 });
  });

  it('marks locked items and refuses to take them when unlockable', (t) => {
    const unlocked = new Set(['minecraft:item_0_1']);
    const preset = create(
      makeOptions({ unlockable: true, isUnlocked: (id) => unlocked.has(id) }),
    );
    t.after(() => preset.dispose());

    const lockedSlot = gridSlot(preset, 0);
    const openSlot = gridSlot(preset, 1);
    assert.equal(lockedSlot.dataset.locked, 'true');
    assert.ok(lockedSlot.classList.contains('is-locked'), 'the static lock class is applied');
    assert.equal(openSlot.dataset.locked, 'false');
    assert.ok(!openSlot.classList.contains('is-locked'));
    // The dim overlay is a stylesheet rule keyed on the data attribute/class.
    assert.ok(lockedSlot.querySelector('.if-preset-creative__lock'));
    assert.match(creativeCss(), /__slot\[data-locked="true"\] > [^{]*__lock\s*\{\s*display: block;/);
    assert.match(creativeCss(), /__slot\.is-locked > [^{]*__lock/);

    lockedSlot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(preset.menu.cursor.stack, null, 'a locked item is inert');
    lockedSlot.dispatchEvent({ type: 'pointerdown', button: 1 });
    assert.equal(preset.menu.cursor.stack, null, 'middle click is gated too');
    lockedSlot.dispatchEvent({ type: 'pointerdown', button: 0, shiftKey: true });
    assert.equal(preset.menu.cursor.stack, null, 'shift click is gated too');

    openSlot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.deepEqual(preset.menu.cursor.stack, { id: 'minecraft:item_0_1', count: 1 });

    // The host owns the list; refresh() re-reads the provider.
    unlocked.add('minecraft:item_0_0');
    preset.refresh();
    assert.equal(lockedSlot.dataset.locked, 'false');
    preset.menu.cursor.clear();
    lockedSlot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.deepEqual(preset.menu.cursor.stack, { id: 'minecraft:item_0_0', count: 1 });
  });

  it('the toggle filters the grid to unlocked items and resets the row', (t) => {
    const items = Array.from({ length: 60 }, (_, index) => `minecraft:item_${index}`);
    const unlocked = new Set(items.filter((_, index) => index % 2 === 0));
    const preset = create(
      makeOptions({
        tabs: [{ id: 'big', title: 'Big', items }],
        columns: 5,
        rows: 4,
        unlockable: true,
        isUnlocked: (id) => unlocked.has(id),
      }),
    );
    t.after(() => preset.dispose());

    const toggle = element(preset, '[data-creative-only-unlocked]');
    assert.equal(toggle.dataset.visible, 'true');
    assert.equal(toggle.dataset.mode, 'normal');
    assert.match(toggle.textContent, /只显示已有物品/);
    assert.equal(preset.showOnlyUnlocked, false);
    // All 60 items are listed first (locked ones dimmed), rows included.
    assert.equal(preset.maxScrollRow, 8);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0');
    assert.equal(gridSlot(preset, 1).dataset.locked, 'true');

    preset.scrollByRows(5);
    assert.equal(preset.scrollRow, 5);

    const checkbox = element(preset, '.if-preset-creative__only-input') as unknown as HTMLInputElement;
    checkbox.checked = true;
    (checkbox as unknown as TestElement).dispatchEvent({ type: 'change' });

    assert.equal(preset.showOnlyUnlocked, true);
    assert.equal(preset.scrollRow, 0, 'filtering starts back at the first row');
    // 30 unlocked items over five columns = six rows; four visible → max row 2.
    assert.equal(preset.maxScrollRow, 2);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0');
    assert.equal(gridSlot(preset, 1).dataset.item, 'minecraft:item_2');
    assert.equal(gridSlot(preset, 2).dataset.item, 'minecraft:item_4');
    assert.equal(gridSlot(preset, 1).dataset.locked, 'false');

    // Toggling off restores the complete catalogue.
    checkbox.checked = false;
    (checkbox as unknown as TestElement).dispatchEvent({ type: 'change' });
    assert.equal(preset.showOnlyUnlocked, false);
    assert.equal(preset.maxScrollRow, 8);
    assert.equal(gridSlot(preset, 1).dataset.item, 'minecraft:item_1');

    // The host hook mirrors the checkbox and is the per-open reset point.
    preset.setShowOnlyUnlocked(true);
    assert.equal(checkbox.checked, true);
    assert.equal(preset.showOnlyUnlocked, true);
    preset.setShowOnlyUnlocked(false);
    assert.equal(preset.showOnlyUnlocked, false);
    assert.equal(gridSlot(preset, 1).dataset.item, 'minecraft:item_1');
  });

  it('hides the toggle on the survival tab and moves it beside the search field', (t) => {
    const preset = create(makeOptions({ unlockable: true }));
    t.after(() => preset.dispose());
    const toggle = element(preset, '[data-creative-only-unlocked]');
    const css = creativeCss();
    assert.match(css, /__only-toggle\s*\{[^}]*left: 96px;[^}]*top: 5px/);
    assert.match(css, /__only-toggle\[data-mode="search"\]\s*\{\s*left: 174px;/);
    assert.match(
      css,
      /__only-toggle\[data-mode="search"\]\s+\.if-preset-creative__only-label\s*\{\s*display: none;/,
    );

    tabButton(preset, 'search').dispatchEvent({ type: 'click' });
    assert.equal(toggle.dataset.mode, 'search');
    assert.equal(toggle.dataset.visible, 'true');

    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    assert.equal(toggle.dataset.visible, 'false');
    tabButton(preset, 'tab_0').dispatchEvent({ type: 'click' });
    assert.equal(toggle.dataset.mode, 'normal');
    assert.equal(toggle.dataset.visible, 'true');
  });

  it('setShowOnlyUnlocked is a no-op when the preset is not unlockable', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    preset.setShowOnlyUnlocked(true);
    assert.equal(preset.showOnlyUnlocked, false);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_0');
  });
});

describe('quick-move provider per tab', () => {
  it('swaps the menu quick-move provider when the active tab changes', (t) => {
    const preset = create();
    t.after(() => preset.dispose());

    const creativeProvider = preset.menu.quickMoveProviderRef;
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    const survivalProvider = preset.menu.quickMoveProviderRef;
    assert.notEqual(survivalProvider, creativeProvider, 'the survival tab installs its rule');

    tabButton(preset, 'tab_0').dispatchEvent({ type: 'click' });
    assert.equal(
      preset.menu.quickMoveProviderRef,
      creativeProvider,
      'leaving the survival tab restores the creative rule',
    );
  });

  it('survival inventory tab: hotbar items move to the main inventory', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    preset.inventory.set('hotbar.0', { id: 'minecraft:stone', count: 5 });
    assert.equal(boundSlot(preset, 'hotbar.0').dataset.item, 'minecraft:stone');

    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    boundSlot(preset, 'hotbar.0').dispatchEvent({ type: 'pointerdown', button: 0, shiftKey: true });

    assert.deepEqual(preset.inventory.get('main.0'), { id: 'minecraft:stone', count: 5 });
    assert.equal(preset.inventory.get('hotbar.0'), null);
    assert.equal(boundSlot(preset, 'main.0').dataset.item, 'minecraft:stone');
    assert.equal(boundSlot(preset, 'hotbar.0').dataset.item, '');
  });

  it('survival inventory tab: main items move to the hotbar', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    preset.inventory.set('main.2', { id: 'minecraft:dirt', count: 3 });
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });

    boundSlot(preset, 'main.2').dispatchEvent({ type: 'pointerdown', button: 0, shiftKey: true });
    assert.deepEqual(preset.inventory.get('hotbar.0'), { id: 'minecraft:dirt', count: 3 });
    assert.equal(preset.inventory.get('main.2'), null);
  });

  it('every other tab: quick-moving a hotbar item destroys it', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    preset.inventory.set('hotbar.0', { id: 'minecraft:stone', count: 5 });

    // The initial tab is an item tab, where creative has no survival inventory.
    boundSlot(preset, 'hotbar.0').dispatchEvent({ type: 'pointerdown', button: 0, shiftKey: true });
    assert.equal(preset.inventory.get('hotbar.0'), null);
    assert.equal(preset.inventory.get('main.0'), null);
    assert.equal(preset.menu.cursor.stack, null, 'quick-move never touches the cursor');
  });

  it('binds to a host inventory when one is supplied', (t) => {
    const host = makeHostInventory();
    const preset = create(makeOptions({ inventory: host }));
    t.after(() => {
      preset.dispose();
      host.dispose();
    });

    assert.equal(preset.inventory, host, 'the host inventory is used as-is');
    assert.equal(preset.menu.cursor, host.cursor, 'the cursor is shared with the host');

    host.set('hotbar.0', { id: 'minecraft:stone', count: 2 });
    assert.equal(boundSlot(preset, 'hotbar.0').dataset.item, 'minecraft:stone');

    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    boundSlot(preset, 'hotbar.0').dispatchEvent({ type: 'pointerdown', button: 0, shiftKey: true });
    assert.deepEqual(host.get('main.0'), { id: 'minecraft:stone', count: 2 });
  });
});

describe('number keys', () => {
  it('copies the hovered picker item into that hotbar slot as a full stack', (t) => {
    const preset = create();
    t.after(() => preset.dispose());

    gridSlot(preset, 0).dispatchEvent({ type: 'pointerenter' });
    pressKey(preset, '1');

    assert.deepEqual(preset.inventory.get('hotbar.0'), { id: 'minecraft:item_0_0', count: 64 });
    assert.equal(boundSlot(preset, 'hotbar.0').dataset.item, 'minecraft:item_0_0');
  });

  it('ignores the destroy slot (it is not part of the player inventory)', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    destroySlot(preset).dispatchEvent({ type: 'pointerenter' });

    assert.doesNotThrow(() => pressKey(preset, '1'));
    assert.equal(preset.inventory.get('hotbar.0'), null);
  });
});

describe('icons and textures', () => {
  it('creates every icon through environment.createIcon at size 16', (t) => {
    const { environment, sizes, stacks } = iconEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    assert.ok(sizes.length > 0);
    assert.ok(sizes.every((size) => size === 16), 'icons are authored at one GUI slot');
    assert.ok(stacks.includes('minecraft:item_0_0'), 'grid icons receive the catalogue stacks');

    tabButton(preset, 'tab_1').dispatchEvent({ type: 'click' });
    assert.ok(stacks.includes('minecraft:item_1_0'), 'switching tabs repaints the grid icons');
  });

  it('resolves the vanilla 26.4 sprites by texture id', async (t) => {
    const { environment, requested } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());
    await flush();

    assert.ok(requested.includes('minecraft:gui/container/creative_inventory/tab_items'));
    assert.ok(
      requested.includes('minecraft:gui/sprites/container/creative_inventory/tab_top_selected_1'),
    );
    assert.ok(
      requested.includes('minecraft:gui/sprites/container/creative_inventory/tab_top_unselected_1'),
    );
    assert.ok(requested.includes('minecraft:gui/sprites/container/slot'));
    assert.ok(requested.includes('minecraft:gui/sprites/container/slot_highlight_back'));
    assert.ok(requested.includes('minecraft:gui/sprites/container/slot_highlight_front'));
    assert.ok(
      requested.includes('minecraft:gui/sprites/container/creative_inventory/scroller_disabled'),
    );
    assert.ok(requested.includes('minecraft:gui/sprites/widget/button_disabled'));
    assert.ok(requested.includes('minecraft:gui/sprites/widget/button_highlighted'));

    // Each sprite lands in the variable its state consumes.
    assert.match(
      styleVar(element(preset, '[data-creative-panel]'), '--if-texture'),
      /tab_items/,
    );
    assert.match(styleVar(gridSlot(preset, 0), '--if-texture'), /container\/slot"/);
    const previous = element(preset, '[data-creative-page="previous"]');
    assert.match(styleVar(previous, '--if-texture'), /sprites\/widget\/button"/);
    assert.match(styleVar(previous, '--if-texture-hover'), /button_highlighted/);
    assert.match(styleVar(previous, '--if-texture-disabled'), /button_disabled/);
  });

  it('works without a texture resolver (backgrounds stay unset)', (t) => {
    const preset = create(makeOptions({ environment: {} }));
    t.after(() => preset.dispose());
    assert.equal(styleVar(element(preset, '[data-creative-panel]'), '--if-texture'), '');
  });
});

describe('stylesheet contract', () => {
  it('ships one static stylesheet and injects nothing at runtime', (t) => {
    const first = create();
    const second = create();
    t.after(() => {
      first.dispose();
      second.dispose();
    });

    // The visual rules live in the package's CSS file now: the preset must not add a
    // <style> element, which is what made the old build assemble CSS in JavaScript.
    const injected = dom.querySelectorAll('style[data-itemframe-preset]') as FakeElement[];
    assert.equal(injected.length, 0, 'the preset injects no stylesheet');

    const css = creativeCss();
    // The rules are layered, so an unlayered host stylesheet wins without
    // !important — that is the whole point of moving out of inline styles.
    assert.match(css, /@layer itemframe/);

    // Every runtime value the preset writes has a consuming rule with a fallback.
    for (const variable of [
      '--if-scale',
      '--if-x',
      '--if-y',
      '--if-texture',
      '--if-texture-size',
      '--if-texture-selected',
      '--if-scroller-top',
    ]) {
      assert.ok(css.includes(variable), variable + ' is part of the stylesheet contract');
    }

    // The class list is the documented override surface.
    for (const name of [
      'if-preset-creative__layer',
      'if-preset-creative__panel',
      'if-preset-creative__grid',
      'if-preset-creative__tab',
      'if-preset-creative__only-toggle',
    ]) {
      assert.ok(css.includes('.' + name), name + ' is a documented class');
    }
  });

  it('gives the search field a static inset shadow, not an inline style', (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    const css = creativeCss();
    // A bevel reads the field as sunken text input; it lives in the stylesheet so
    // a host can restyle or remove it without fighting an inline declaration.
    assert.match(
      css,
      /__search\s*\{[\s\S]*?box-shadow:\s*[\s\S]*?inset 1px 1px 0 rgba\(0, 0, 0, 0\.55\)/,
    );
    assert.match(css, /__search:focus-within\s*\{[\s\S]*?box-shadow:/);
    const search = element(preset, '[data-creative-search]');
    assert.equal(search.style.getPropertyValue('box-shadow'), '', 'no inline shadow');
  });

  it('leaves layout, sprites and state to the stylesheet', (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    const chrome = [
      '.if-preset-creative__layer',
      '.if-preset-creative__shell',
      '.if-preset-creative__pager',
      '.if-preset-creative__page-label',
      '.if-preset-creative__page-button',
      '.if-preset-creative__stage',
      '.if-preset-creative__panel',
      '.if-preset-creative__title',
      '.if-preset-creative__search',
      '.if-preset-creative__grid',
      '.if-preset-creative__main',
      '.if-preset-creative__hotbar',
      '.if-preset-creative__scroller',
      '.if-preset-creative__scroller-handle',
    ];
    const forbidden = [
      'left',
      'top',
      'right',
      'width',
      'height',
      'display',
      'transform',
      'background-image',
      'background-size',
      'background-position',
      'border-image-source',
      'color',
      'cursor',
      'z-index',
    ];
    for (const selector of chrome) {
      const el = element(preset, selector);
      for (const property of forbidden) {
        assert.equal(
          el.style.getPropertyValue(property),
          '',
          `${selector} must not write inline ${property}`,
        );
      }
    }

    // Dynamic geometry travels as custom properties instead.
    const tab = tabButton(preset, 'tab_0');
    assert.equal(tab.style.getPropertyValue('left'), '');
    assert.equal(styleVar(tab, '--if-x'), '0px');
    assert.equal(styleVar(tab, '--if-y'), '0px');
    // Slot index → grid cell: 9×5 at (9, 18) with an 18 px pitch.
    const tenth = gridSlot(preset, 10);
    assert.equal(styleVar(tenth, '--if-x'), '27px');
    assert.equal(styleVar(tenth, '--if-y'), '36px');
  });

  it('expresses hover as a state class, with :hover rules in the stylesheet', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());
    await flush();

    const slot = gridSlot(preset, 0);
    const highlights = Array.from(
      slot.querySelectorAll<HTMLElement>('.if-preset-creative__slot-highlight'),
    );
    assert.equal(highlights.length, 2, 'back + front highlight layers');
    for (const highlight of highlights) {
      // The overlay is always in the DOM; the stylesheet decides when it paints.
      assert.equal(styleVar(highlight, 'display'), '');
      assert.match(styleVar(highlight, '--if-texture'), /slot_highlight_/);
    }

    slot.dispatchEvent({ type: 'pointerenter' });
    assert.ok(slot.classList.contains('is-hover'), 'hover is a state class');
    // The handler writes the class only — no inline visibility.
    assert.equal(slot.style.getPropertyValue('display'), '');
    for (const highlight of highlights) {
      assert.equal(styleVar(highlight, 'display'), '');
    }
    // pointerenter still feeds the number-key target (hover tracking survives).
    pressKey(preset, '1');
    assert.deepEqual(preset.inventory.get('hotbar.0'), { id: 'minecraft:item_0_0', count: 64 });

    slot.dispatchEvent({ type: 'pointerleave' });
    assert.equal(slot.classList.contains('is-hover'), false);

    const css = creativeCss();
    assert.match(css, /__slot\.is-hover > [^{]*__slot-highlight\s*\{\s*display: block;/);
    assert.match(css, /__slot:hover > [^{]*__slot-highlight/);
    assert.match(css, /__slot:focus-visible > [^{]*__slot-highlight/);
    assert.match(css, /__page-button:hover:not\(:disabled\)/);
    assert.match(css, /__page-button:disabled/);
    assert.match(css, /__tab:hover:not\(\[aria-selected="true"\]\)/);
  });
});

describe('lifecycle', () => {
  it('dispose removes the element, disposes icons, the models and its own inventory', (t) => {
    const { environment } = iconEnvironment();
    const preset = create(makeOptions({ environment }));
    assert.equal(dom.body.children.length, 1);

    preset.dispose();
    assert.equal(dom.body.children.length, 0);
    assert.equal(preset.el.parentNode, null);
    assert.equal(preset.inventory.isDisposed, true, 'a preset-owned inventory is disposed');
    assert.throws(() => preset.model.setPage(1), /disposed/);

    // Idempotent and inert afterwards.
    preset.dispose();
    preset.refresh();
    preset.setScale(3);
    assert.equal(preset.fitTo(dom.body as unknown as HTMLElement), 1);
  });

  it('does not dispose a host-owned inventory', (t) => {
    const host = makeHostInventory();
    const preset = create(makeOptions({ inventory: host }));
    preset.dispose();
    t.after(() => host.dispose());

    assert.equal(host.isDisposed, false);
    assert.doesNotThrow(() => host.set('main.0', { id: 'minecraft:stone', count: 1 }));
  });
});

describe('tab strip chrome', () => {
  it('tab buttons show their name on hover', (t) => {
    const preset = create(makeOptions({ tabs: makeTabs(3) }));
    t.after(() => preset.dispose());
    const button = tabButton(preset, 'tab_0');
    button.dispatchEvent({ type: 'pointerover', clientX: 5, clientY: 5 });
    const tooltip = dom.body.querySelector('.if-tooltip') as unknown as FakeElement | null;
    assert.ok(tooltip, 'hovering a tab opens the shared tooltip');
    assert.equal(tooltip.dataset.visible, 'true');
    assert.match(tooltip.textContent ?? '', /Tab 0/, 'the hidden tab label is the tooltip');
    button.dispatchEvent({ type: 'pointerout' });
    assert.equal(tooltip.dataset.visible, 'false');
  });

  it('hides the pager when the tab strip fits on one page', (t) => {
    const few = create(makeOptions({ tabs: makeTabs(3) }));
    t.after(() => few.dispose());
    const fewPager = element(few, '.if-preset-creative__pager');
    assert.equal(fewPager.dataset.hidden, 'true', 'one page has no arrows');

    const many = create(makeOptions({ tabs: makeTabs(20) }));
    t.after(() => many.dispose());
    const manyPager = element(many, '.if-preset-creative__pager');
    assert.equal(manyPager.dataset.hidden, 'false', 'two pages keep the pager');
  });
});
