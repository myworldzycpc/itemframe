/**
 * Creative-inventory preset tests.
 *
 * The preset is DOM-bound, so everything here runs against the UI package's DOM
 * shim: structure, authored coordinates, tab paging, scrollbar paging, click
 * semantics and lifetimes. Textures are resolved through a stub environment —
 * their content is never asserted, only that the right sprite ids are requested
 * and applied, so the tests do not depend on any pack being loaded.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { ItemStack } from '@itemframe/core';
import type { IconFactory } from '@itemframe/ui';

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

/** The shim element behind a typed element, for `setBoundingRect`. */
function shim(preset: CreativeInventoryPreset, selector: string): FakeElement {
  return element(preset, selector) as unknown as FakeElement;
}

function tabButton(preset: CreativeInventoryPreset, id: string): TestElement {
  return element(preset, `[data-tab-id="${id}"]`);
}

function gridSlot(preset: CreativeInventoryPreset, index: number): TestElement {
  return element(preset, `[data-slot="${index}"]`);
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

  it('places the persistent tabs in the fixed right-hand slots and hides admin by default', async (t) => {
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
    // inventory: bottom column 6 → 169 / y 160
    const inventory = tabButton(preset, 'inventory');
    assert.equal(inventory.style.left, '169px');
    assert.equal(inventory.style.top, '160px');
    // op_blocks/admin was hidden by commit 79a6341.
    assert.equal(preset.el.querySelector('[data-tab-id="admin"]'), null);
    assert.equal(preset.el.querySelector('[data-persistent-kind="admin"]'), null);

    await flush();
    assert.match(search.style.backgroundImage, /tab_top_unselected_7/);
    assert.match(inventory.style.backgroundImage, /tab_bottom_unselected_7/);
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
    assert.equal(preset.el.querySelector('[data-tab-id="hotbar"]'), null);
    assert.equal(preset.el.querySelector('[data-tab-id="inventory"]'), null);
  });

  it('clicking a tab selects it and swaps the panel sheet and title', async (t) => {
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

  it('the search tab searches every item tab and shows the search field', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    const searchInputEl = element(preset, '[data-creative-search]');
    const searchInput = searchInputEl as unknown as HTMLInputElement;
    assert.equal(searchInput.style.display, 'none', 'hidden outside the search tab');
    assert.equal(searchInput.getAttribute('placeholder'), '搜索...');

    tabButton(preset, 'search').dispatchEvent({ type: 'click' });
    assert.equal(searchInput.style.display, 'block');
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

  it('the survival inventory tab shows the destroy slot and the player slots', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ environment }));
    t.after(() => preset.dispose());

    const destroy = element(preset, '[data-creative-destroy]');
    assert.equal(destroy.style.display, 'none');
    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });

    assert.equal(destroy.style.display, 'block');
    assert.equal(element(preset, '[data-creative-title]').textContent, '');
    assert.equal(element(preset, '.if-creative-grid').style.display, 'none');
    assert.equal(element(preset, '.if-creative-main').style.display, 'block');
    await flush();
    assert.match(
      element(preset, '[data-creative-panel]').style.backgroundImage,
      /container\/creative_inventory\/tab_inventory/,
    );
  });

  it('the admin tab becomes an empty item grid when enabled', (t) => {
    const preset = create(makeOptions({ showPersistentTabs: ['hotbar', 'search', 'admin', 'inventory'] }));
    t.after(() => preset.dispose());
    tabButton(preset, 'admin').dispatchEvent({ type: 'click' });
    assert.equal(element(preset, '[data-creative-title]').textContent, '管理员用品');
    assert.equal(element(preset, '.if-creative-grid').style.display, 'block');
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
  it('drags and click-jumps with a handle proportional to visible/total', async (t) => {
    const { environment } = texturedEnvironment();
    const preset = create(makeOptions({ tabs: [makeTab(0, 50), makeTab(1)], environment }));
    t.after(() => preset.dispose());

    const track = shim(preset, '[data-creative-scroll-track]');
    track.setBoundingRect({ left: 0, top: 0, width: 12, height: 112 });
    assert.equal(track.dataset.enabled, 'true');
    assert.equal(preset.model.maxPage, 1);

    // 50 items over 45-slot pages: handle = round(112 * 45/50) = 101, not the 15 px minimum.
    const handle = element(preset, '[data-creative-scroller]');
    assert.equal(handle.style.height, '101px');

    // Pointer down near the bottom of the track jumps to the last item page.
    track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 6, clientY: 110, pointerId: 1 });
    assert.equal(preset.model.page, 1);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_45');

    // While captured, moving the pointer pages continuously.
    track.dispatchEvent({ type: 'pointermove', clientX: 6, clientY: 0, pointerId: 1 });
    assert.equal(preset.model.page, 0);
    assert.equal(gridSlot(preset, 0).dataset.item, 'minecraft:item_0_0');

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

    track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 6, clientY: 90, pointerId: 1 });
    assert.equal(preset.model.page, 0);

    await flush();
    assert.match(handle.style.backgroundImage, /creative_inventory\/scroller_disabled/);
  });
});

describe('click semantics', () => {
  function recordingOptions(
    overrides: Partial<CreativeInventoryPresetOptions> = {},
  ): { options: CreativeInventoryPresetOptions; picks: (readonly [ItemStack | null, CreativePickAction])[] } {
    const picks: (readonly [ItemStack | null, CreativePickAction])[] = [];
    return {
      picks,
      options: makeOptions({
        ...overrides,
        onPick: (stack, action) => picks.push([stack, action] as const),
      }),
    };
  }

  it('reports take on left/right click and destroy on shift-click', (t) => {
    const { options, picks } = recordingOptions();
    const preset = create(options);
    t.after(() => preset.dispose());

    const slot = gridSlot(preset, 0);
    slot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(picks.length, 1);
    assert.equal(picks[0][0]?.id, 'minecraft:item_0_0');
    assert.equal(picks[0][0]?.count, 64, 'left click takes the full stack');
    assert.equal(picks[0][1], 'take');

    slot.dispatchEvent({ type: 'pointerdown', button: 2 });
    assert.equal(picks[1][0]?.count, 1, 'right click takes one unit');
    assert.equal(picks[1][1], 'take');

    slot.dispatchEvent({ type: 'pointerdown', button: 0, shiftKey: true });
    assert.equal(picks[2][0], null);
    assert.equal(picks[2][1], 'destroy');

    // Empty slots do nothing.
    gridSlot(preset, 40).dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(picks.length, 3);
  });

  it('the destroy slot reports destroy and is only on the survival inventory tab', (t) => {
    const { options, picks } = recordingOptions();
    const preset = create(options);
    t.after(() => preset.dispose());

    tabButton(preset, 'inventory').dispatchEvent({ type: 'click' });
    element(preset, '[data-creative-destroy]').dispatchEvent({ type: 'pointerdown' });
    assert.deepEqual(picks, [[null, 'destroy']]);
  });

  it('mode "unlocked" draws locked items but does not let them be taken', (t) => {
    const unlocked = new Set(['minecraft:item_0_1']);
    const { options, picks } = recordingOptions({
      mode: 'unlocked',
      isUnlocked: (id) => unlocked.has(id),
    });
    const preset = create(options);
    t.after(() => preset.dispose());

    const lockedSlot = gridSlot(preset, 0);
    const openSlot = gridSlot(preset, 1);
    assert.equal(lockedSlot.dataset.locked, 'true');
    const lock = lockedSlot.querySelector('.if-creative-lock') as HTMLElement | null;
    assert.ok(lock, 'the lock overlay exists');
    assert.equal(lock.style.display, 'block');
    assert.equal(openSlot.dataset.locked, 'false');

    lockedSlot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(picks.length, 0, 'a locked item is drawn but inert');

    openSlot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(picks.length, 1);
    assert.equal(picks[0][0]?.id, 'minecraft:item_0_1');

    // Host state changes: refresh() repaints the locks.
    unlocked.add('minecraft:item_0_0');
    preset.refresh();
    assert.equal(lockedSlot.dataset.locked, 'false');
    lockedSlot.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(picks.length, 2);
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
  it('dispose removes the element, disposes icons and the models', (t) => {
    const { environment } = iconEnvironment();
    const preset = create(makeOptions({ environment }));
    assert.equal(dom.body.children.length, 1);

    preset.dispose();
    assert.equal(dom.body.children.length, 0);
    assert.equal(preset.el.parentNode, null);
    assert.throws(() => preset.model.setPage(1), /disposed/);

    // Idempotent and inert afterwards.
    preset.dispose();
    preset.refresh();
    preset.setScale(3);
    assert.equal(preset.fitTo(dom.body as unknown as HTMLElement), 1);
  });
});
