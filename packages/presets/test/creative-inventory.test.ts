/**
 * Creative-inventory preset tests.
 *
 * The preset is DOM-bound, so everything here runs against the UI package's DOM
 * shim: structure, authored coordinates, tab paging, the `Menu` click matrix, the
 * per-tab quick-move rule, tooltips and lifetimes. Textures are resolved through
 * a stub environment — their content is never asserted, only that the right
 * sprite ids are requested and applied, so the tests do not depend on any pack
 * being loaded.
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
} {
  const sizes: (number | undefined)[] = [];
  const stacks: string[] = [];
  const factory: IconFactory = (stack, options) => {
    sizes.push(options?.size);
    stacks.push(stack?.id ?? '');
    const iconEl = dom.createElement('div');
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
  return { environment: { createIcon: factory }, sizes, stacks };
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
  it('sizes itself to the authored shell and scales as one unit', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    assert.equal(preset.el.style.width, '195px');
    assert.equal(preset.el.style.height, '216px');
    const layer = preset.el.children[0] as HTMLElement;
    assert.equal(layer.style.transform, 'scale(1)');

    preset.setScale(2);
    assert.equal(preset.el.style.width, '390px');
    assert.equal(preset.el.style.height, '432px');
    assert.equal(layer.style.transform, 'scale(2)');

    preset.setScale(Number.NaN);
    preset.setScale(0);
    assert.equal(layer.style.transform, 'scale(2)', 'invalid scales are ignored');
  });

  it('fitTo scales to the container and respects the cap', (t) => {
    const preset = create();
    t.after(() => preset.dispose());
    const container = dom.createElement('div');
    container.setBoundingRect({ width: 390, height: 432 });
    assert.equal(preset.fitTo(container as unknown as HTMLElement), 2);
    assert.equal(preset.el.style.width, '390px');
    assert.equal(preset.fitTo(container as unknown as HTMLElement, 1.25), 1.25);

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
      element(preset, '.if-creative-layer'),
      element(preset, '.if-creative-shell'),
      element(preset, '.if-creative-stage'),
      element(preset, '.if-creative-panel'),
      element(preset, '.if-creative-grid'),
      element(preset, '.if-creative-main'),
      element(preset, '.if-creative-hotbar'),
    ];
    for (const node of ancestors) {
      assert.notEqual(node.style.pointerEvents, 'none');
      // The shim stores CSS properties under their kebab-case names, so check the
      // declared value too; a browser file would only hide `none` in a rule.
      assert.notEqual(node.style.getPropertyValue('pointer-events'), 'none');
    }

    // The always-visible layers must not be full-panel boxes covering the grid:
    // they are `display: contents` and contain only their own slots.
    assert.equal(element(preset, '.if-creative-grid').style.display, 'contents');
    assert.equal(element(preset, '.if-creative-hotbar').style.display, 'contents');
    assert.equal(shim(preset, '.if-creative-grid').childCount, 45);
    assert.equal(shim(preset, '.if-creative-hotbar').childCount, 9);
    assert.equal(shim(preset, '.if-creative-main').childCount, 27);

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

    // `placeTabButton()`: x = 27 * column, top row y=0, bottom row y=160.
    const expected = [
      { left: '0px', top: '0px' },
      { left: '27px', top: '0px' },
      { left: '54px', top: '0px' },
      { left: '81px', top: '0px' },
      { left: '108px', top: '0px' },
      { left: '0px', top: '160px' },
      { left: '27px', top: '160px' },
    ];
    for (let index = 0; index < expected.length; index += 1) {
      const button = tabButton(preset, `tab_${index}`);
      assert.equal(button.style.left, expected[index].left, `tab ${index} left`);
      assert.equal(button.style.top, expected[index].top, `tab ${index} top`);
      assert.equal(button.style.display, 'block');
    }

    // Sprites: N = column + 1, row decides top/bottom, selection decides suffix.
    await flush();
    assert.match(tabButton(preset, 'tab_0').style.backgroundImage, /tab_top_selected_1/);
    assert.match(tabButton(preset, 'tab_4').style.backgroundImage, /tab_top_unselected_5/);
    assert.match(tabButton(preset, 'tab_5').style.backgroundImage, /tab_bottom_unselected_1/);
    assert.match(tabButton(preset, 'tab_6').style.backgroundImage, /tab_bottom_unselected_2/);
  });

  it('places the persistent tabs in the fixed right-hand slots and shows them', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    // hotbar: top column 5 → 195 - 27*(7-5) + 1 = 142
    const hotbar = tabButton(preset, 'hotbar');
    assert.equal(hotbar.style.left, '142px');
    assert.equal(hotbar.style.top, '0px');
    // search: top column 6 → 169
    const search = tabButton(preset, 'search');
    assert.equal(search.style.left, '169px');
    assert.equal(search.style.top, '0px');
    // inventory: bottom column 6 → 169 / y 160
    const inventory = tabButton(preset, 'inventory');
    assert.equal(inventory.style.left, '169px');
    assert.equal(inventory.style.top, '160px');
    // Regression: persistent tabs used to be created `display: none` and never
    // shown, so the page saw no tabs at all.
    for (const button of [hotbar, search, inventory]) {
      assert.equal(button.style.display, 'block');
    }
    // op_blocks/admin was hidden by commit 79a6341.
    assert.equal(preset.el.querySelector('[data-tab-id="admin"]'), null);
    assert.equal(preset.el.querySelector('[data-persistent-kind="admin"]'), null);

    await flush();
    assert.match(search.style.backgroundImage, /tab_top_unselected_7/);
    assert.match(inventory.style.backgroundImage, /tab_bottom_unselected_7/);
  });

  it('renders exactly the persistent tabs the page asks for', (t) => {
    // The real page passes this list explicitly; it is also the default set.
    const preset = create(
      makeOptions({ showPersistentTabs: ['search', 'inventory', 'hotbar'] }),
    );
    t.after(() => preset.dispose());

    assert.equal(elements(preset, '[data-tab-kind="persistent"]').length, 3);
    for (const id of ['search', 'hotbar', 'inventory']) {
      assert.equal(tabButton(preset, id).style.display, 'block', `${id} is laid out`);
    }
    assert.equal(tabButton(preset, 'hotbar').style.left, '142px');
    assert.equal(tabButton(preset, 'search').style.left, '169px');
    assert.equal(tabButton(preset, 'inventory').style.left, '169px');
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
    assert.equal(admin.style.left, '142px');
    assert.equal(admin.style.top, '160px');
    assert.equal(admin.style.display, 'block');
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
    assert.match(tabButton(preset, 'tab_2').style.backgroundImage, /tab_top_selected_3/);
    assert.match(tabButton(preset, 'tab_0').style.backgroundImage, /tab_top_unselected_1/);
    assert.equal(element(preset, '[data-creative-title]').textContent, 'Tab 2');
    assert.match(
      element(preset, '[data-creative-panel]').style.backgroundImage,
      /container\/creative_inventory\/tab_items/,
    );
    assert.ok(requested.includes('minecraft:gui/container/creative_inventory/tab_items'));
  });

  it('the search tab focuses the field, searches every tab and shows the results', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    const searchInputEl = element(preset, '[data-creative-search]');
    const searchInput = searchInputEl as unknown as HTMLInputElement;
    assert.equal(searchInput.style.display, 'none', 'hidden outside the search tab');
    assert.equal(searchInput.getAttribute('placeholder'), '搜索...');

    tabButton(preset, 'search').dispatchEvent({ type: 'click' });
    assert.equal(searchInput.style.display, 'block');
    assert.equal(dom.activeElement, searchInputEl as unknown as FakeElement, 'the field is focused');
    assert.equal(element(preset, '[data-creative-title]').textContent, '搜索物品');
    await flush();
    assert.match(
      element(preset, '[data-creative-panel]').style.backgroundImage,
      /container\/creative_inventory\/tab_item_search/,
    );

    searchInput.value = 'item_1_';
    searchInputEl.dispatchEvent({ type: 'input' });
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_1_0');
    assert.equal(gridSlot(preset, 1).dataset.item, 'minecraft:item_1_1');
    assert.equal(gridSlot(preset, 2).dataset.item, 'minecraft:item_1_2');
    assert.equal(gridSlot(preset, 3).dataset.item, '');

    // Leaving the search tab restores the item grid.
    tabButton(preset, 'tab_0').dispatchEvent({ type: 'click' });
    assert.equal(searchInput.style.display, 'none');
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_0');
  });

  it('the survival inventory tab shows the main-inventory panel, player slots and destroy slot', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    const destroy = destroySlot(preset);
    assert.equal(destroy.style.display, 'none');
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });

    assert.equal(destroy.style.display, 'block');
    assert.equal(element(preset, '[data-creative-title]').textContent, '');
    assert.equal(element(preset, '.if-creative-grid').style.display, 'none');
    assert.equal(element(preset, '.if-creative-main').style.display, 'contents');
    // The hotbar row is drawn on every creative panel sheet.
    assert.equal(element(preset, '.if-creative-hotbar').style.display, 'contents');
    await flush();
    assert.match(
      element(preset, '[data-creative-panel]').style.backgroundImage,
      /container\/creative_inventory\/tab_inventory/,
    );
  });

  it('the hotbar tab shows the saved-hotbar panel', (t) => {
    const preset = create();
    t.after(() => preset.dispose());

    tabButton(preset, 'hotbar').dispatchEvent({ type: 'click' });
    assert.equal(element(preset, '[data-creative-title]').textContent, '已保存的快捷栏');
    assert.equal(element(preset, '.if-creative-grid').style.display, 'none');
    assert.equal(element(preset, '.if-creative-main').style.display, 'none');
    assert.equal(element(preset, '.if-creative-hotbar').style.display, 'contents');
    assert.equal(destroySlot(preset).style.display, 'none');
  });

  it('the admin tab becomes an empty item grid when enabled', (t) => {
    const preset = create(makeOptions({ showPersistentTabs: ['hotbar', 'search', 'admin', 'inventory'] }));
    t.after(() => preset.dispose());
    tabButton(preset, 'admin').dispatchEvent({ type: 'click' });
    assert.equal(element(preset, '[data-creative-title]').textContent, '管理员用品');
    assert.equal(element(preset, '.if-creative-grid').style.display, 'contents');
    assert.equal(gridSlot(preset, 0).dataset.item, '');
    assert.equal(element(preset, '[data-creative-scroll-track]').dataset.enabled, 'false');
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

    // NeoForge widget geometry: 18×18 at top 3, left/right edges.
    assert.equal(previous.style.left, '0px');
    assert.equal(next.style.right, '0px');
    assert.equal(previous.style.top, '3px');
    assert.equal(previous.style.width, '18px');

    assert.equal(label.textContent, '1 / 2');
    assert.equal(previous.disabled, true);
    assert.equal(next.disabled, false);
    assert.equal(tabButton(preset, 'tab_0').style.display, 'block');
    assert.equal(tabButton(preset, 'tab_10').style.display, 'none');

    nextEl.dispatchEvent({ type: 'click' });
    assert.equal(label.textContent, '2 / 2');
    assert.equal(tabButton(preset, 'tab_10').style.display, 'block');
    assert.equal(tabButton(preset, 'tab_10').style.left, '0px');
    assert.equal(tabButton(preset, 'tab_11').style.left, '27px');
    assert.equal(tabButton(preset, 'tab_0').style.display, 'none');
    assert.equal(previous.disabled, false);
    assert.equal(next.disabled, true);

    previousEl.dispatchEvent({ type: 'click' });
    assert.equal(label.textContent, '1 / 2');
    assert.equal(tabButton(preset, 'tab_0').style.display, 'block');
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

describe('scrollbar paging', () => {
  it('keeps the thumb at its native 12×15 size and moves it proportionally', (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ tabs: [makeTab(0, 50), makeTab(1)], environment }));
    t.after(() => preset.dispose());

    const track = shim(preset, '[data-creative-scroll-track]');
    track.setBoundingRect({ left: 0, top: 0, width: 12, height: 112 });
    assert.equal(track.dataset.enabled, 'true');
    assert.equal(preset.model.maxPage, 1);

    const handle = element(preset, '[data-creative-scroller]');
    // Vanilla keeps the 12×15 sprite; the old code stretched it to 101 px here.
    assert.equal(handle.style.width, '12px', 'the authored thumb width');
    assert.equal(handle.style.height, '15px', 'the authored thumb height');
    assert.equal(handle.style.backgroundSize, '12px 15px');
    assert.equal(handle.style.top, '0px');

    preset.model.setPage(1);
    // Only the travel is proportional: the 112 px track minus the 15 px thumb.
    assert.equal(handle.style.top, '97px');
    assert.equal(handle.style.height, '15px', 'the thumb never stretches');
  });

  it('drags and click-jumps using the native handle', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ tabs: [makeTab(0, 50), makeTab(1)], environment }));
    t.after(() => preset.dispose());

    const track = shim(preset, '[data-creative-scroll-track]');
    track.setBoundingRect({ left: 0, top: 0, width: 12, height: 112 });
    const handle = element(preset, '[data-creative-scroller]');

    // Pointer down near the bottom of the track jumps to the last item page.
    track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 6, clientY: 110, pointerId: 1 });
    assert.equal(preset.model.page, 1);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_45');
    assert.equal(handle.style.top, '97px');

    // While captured, moving the pointer pages continuously.
    track.dispatchEvent({ type: 'pointermove', clientX: 6, clientY: 0, pointerId: 1 });
    assert.equal(preset.model.page, 0);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_0');
    assert.equal(handle.style.top, '0px');

    track.dispatchEvent({ type: 'pointerup', pointerId: 1 });
    track.dispatchEvent({ type: 'pointermove', clientX: 6, clientY: 110, pointerId: 1 });
    assert.equal(preset.model.page, 0, 'the drag ends with pointerup');

    await flush();
    assert.match(handle.style.backgroundImage, /creative_inventory\/scroller"/);
  });

  it('shows the disabled sprite and ignores the track when there is one page', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    const track = shim(preset, '[data-creative-scroll-track]');
    track.setBoundingRect({ left: 0, top: 0, width: 12, height: 112 });
    assert.equal(track.dataset.enabled, 'false');
    const handle = element(preset, '[data-creative-scroller]');
    assert.equal(handle.style.height, '15px', 'the authored handle size');
    assert.equal(handle.style.top, '0px');

    track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 6, clientY: 90, pointerId: 1 });
    assert.equal(preset.model.page, 0);

    await flush();
    assert.match(handle.style.backgroundImage, /creative_inventory\/scroller_disabled/);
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
    const lock = lockedSlot.querySelector('.if-creative-lock') as HTMLElement | null;
    assert.ok(lock, 'the lock overlay exists');
    assert.equal(lock.style.display, 'block');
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

    assert.equal(destroySlot(preset).style.display, 'none');
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    assert.equal(destroySlot(preset).style.display, 'block');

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
    assert.match((tooltips[0] as FakeElement).textContent, /销毁物品/);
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
    assert.ok(requested.includes('minecraft:gui/sprites/container/slot'));
    assert.ok(requested.includes('minecraft:gui/sprites/container/slot_highlight_back'));
    assert.ok(requested.includes('minecraft:gui/sprites/container/slot_highlight_front'));
    assert.ok(
      requested.includes('minecraft:gui/sprites/container/creative_inventory/scroller_disabled'),
    );
    assert.ok(requested.includes('minecraft:gui/sprites/widget/button_disabled'));
  });

  it('works without a texture resolver (backgrounds stay unset)', (t) => {
    const preset = create(makeOptions({ environment: {} }));
    t.after(() => preset.dispose());
    assert.equal(
      element(preset, '[data-creative-panel]').style.backgroundImage,
      undefined,
    );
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
