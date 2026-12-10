/**
 * Recipe-book preset tests.
 *
 * The preset is DOM-bound, so these tests run against the tiny shim in
 * `packages/ui/test/dom-shim.ts` (no jsdom). They cover the parts the
 * stylesheet cannot express: the authored geometry from the legacy page, the
 * model wiring behind tabs/search/paging/filter, both pointer gestures, the
 * alternatives popup and disposal.
 *
 * Geometry assertions are deliberately literal (`'25px'`, not a re-exported
 * constant): a test that imports the numbers it verifies cannot catch an
 * accidental change.
 */

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import type { ItemStack } from '@itemframe/core';
import type { Recipe } from '@itemframe/recipes';
import type { UiEnvironment } from '@itemframe/ui';

import { installDom, type FakeDocument, type FakeElement } from '../../ui/test/dom-shim.ts';
import {
  DEFAULT_RECIPE_BOOK_TABS,
  createRecipeBookPreset,
  type RecipeBookPreset,
} from '../src/recipe-book-preset.ts';
import { createTestIndex } from './support.ts';

let doc: FakeDocument;
let restore: () => void;

before(() => {
  const installed = installDom();
  doc = installed.document;
  restore = installed.restore;
});

after(() => restore());

/** Let the constructor's microtask paint and the texture promises settle. */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** A host environment with deterministic icons and URLs. */
function testEnvironment(): UiEnvironment {
  return {
    createIcon: (stack, options) => {
      const size = options?.size ?? 16;
      const el = doc.createElement('div');
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      const setStack = (next: ItemStack | null): void => {
        el.textContent = next ? next.id : '';
      };
      setStack(stack);
      return {
        el: el as unknown as HTMLElement,
        setStack,
        setSize: () => {},
        animated: false,
        dispose: () => el.remove(),
      };
    },
    resolveImageUrl: async (id) => `blob:${id}`,
  };
}

/** Look up one element in the preset, failing with the selector in the message. */
function find(root: HTMLElement, selector: string): FakeElement {
  const el = root.querySelector(selector) as unknown as FakeElement | null;
  assert.ok(el, `expected ${selector}`);
  return el;
}

/** All matching elements, typed as the shim element. */
function findAll(root: HTMLElement, selector: string): FakeElement[] {
  return root.querySelectorAll(selector) as unknown as FakeElement[];
}

/** Extra recipes that force a second page (20 per page). */
function fillerRecipes(): Recipe[] {
  return Array.from({ length: 25 }, (_, index) => ({
    id: `mymod:filler_${index}`,
    station: 'minecraft:crafting_table',
    kind: 'shapeless' as const,
    ingredients: [{ options: ['minecraft:oak_planks'], count: 1 }],
    outputs: [{ id: `mymod:filler_${index}`, count: 1 }],
    category: 'misc',
  }));
}

/** A second way to make a stick, so the alternatives popup has two entries. */
function stickVariant(): Recipe {
  return {
    id: 'mymod:stick_from_bamboo',
    station: 'minecraft:crafting_table',
    kind: 'shapeless',
    ingredients: [{ options: ['minecraft:oak_planks'], count: 2 }],
    outputs: [{ id: 'minecraft:stick', count: 4 }],
    category: 'misc',
  };
}

/** Build a preset with the shared test index unless the test needs another. */
function create(overrides: Partial<Parameters<typeof createRecipeBookPreset>[0]> = {}): RecipeBookPreset {
  return createRecipeBookPreset({
    index: createTestIndex(),
    environment: testEnvironment(),
    station: 'minecraft:crafting_table',
    ...overrides,
  });
}

test('the default tabs are the legacy page tabs in order', () => {
  assert.deepEqual(
    DEFAULT_RECIPE_BOOK_TABS.map((tab) => tab.label),
    ['搜索', '装备', '建筑方块', '杂项', '红石'],
  );
  assert.equal(DEFAULT_RECIPE_BOOK_TABS[0].category, null, 'the first tab is the all-recipes/search tab');
  assert.equal(DEFAULT_RECIPE_BOOK_TABS[1].icons.length, 2, 'equipment keeps its two-icon look');
});

test('every tab draws its icons inside its own button, never on the root', async () => {
  const preset = create();
  await flush();

  const tabs = findAll(preset.el, '.if-recipe-book-tab');
  assert.equal(tabs.length, DEFAULT_RECIPE_BOOK_TABS.length);
  for (const [index, tab] of tabs.entries()) {
    const expectedIcons = DEFAULT_RECIPE_BOOK_TABS[index].icons;
    const iconEls = tab.children.filter((child) => child.tagName.toLowerCase() === 'div');
    assert.deepEqual(
      iconEls.map((icon) => icon.textContent),
      expectedIcons,
      `tab "${DEFAULT_RECIPE_BOOK_TABS[index].id}" owns its icons`,
    );
    // `.recipe-tab-icon` geometry: 16×16 at top 5, one centred at left 9 or two
    // side by side at left 3 / 14.
    assert.equal(iconEls[0].style.top, '5px');
    assert.equal(iconEls[0].style.position, 'absolute');
    if (iconEls.length === 1) {
      assert.equal(iconEls[0].style.left, '9px');
    } else {
      assert.equal(iconEls[0].style.left, '3px');
      assert.equal(iconEls[1].style.left, '14px');
    }
  }

  // Nothing that looks like an item icon may be a direct child of the root; the
  // search-tab icon in particular is the compass *inside* the first tab.
  for (const child of preset.el.children) {
    const isIconWrapper =
      child.tagName.toLowerCase() === 'div' && child.textContent.includes('minecraft:');
    assert.equal(isIconWrapper, false, 'no stray icon nodes on the book root');
  }
  preset.dispose();
});

test('root, chrome and grid use the authored geometry and scale as one unit', async () => {
  const preset = create();
  await flush();

  // `.recipe-book` box and the single transform that scales everything. The tab
  // strip hangs off the left edge, so the root must never clip its overflow.
  assert.equal(preset.el.style.width, '147px');
  assert.equal(preset.el.style.height, '166px');
  assert.equal(preset.el.style.transform, 'scale(1)');
  assert.equal(preset.el.style.transformOrigin, '0 0');
  assert.equal(preset.el.style.overflow, 'visible');

  // `.recipe-search` — the real 81×14 box at 25,13 (not the rewrite's 100×14 at 2,2).
  const search = find(preset.el, '.if-recipe-book-search');
  assert.equal(search.style.left, '25px');
  assert.equal(search.style.top, '13px');
  assert.equal(search.style.width, '81px');
  assert.equal(search.style.height, '14px');
  assert.equal(search.style.padding, '1px 3px');

  // `.recipe-filter` — native 26×16 sprite at 110,12, never a stretched 24×24.
  const filter = find(preset.el, '[data-action="filter"]');
  assert.equal(filter.style.left, '110px');
  assert.equal(filter.style.top, '12px');
  assert.equal(filter.style.width, '26px');
  assert.equal(filter.style.height, '16px');
  assert.equal(filter.style.backgroundSize, '26px 16px');
  assert.match(filter.style.backgroundImage, /filter_enabled/, 'the filter starts enabled');

  // `.recipe-button` — 5×4 grid at origin 11,31 with a 25px pitch.
  const cells = findAll(preset.el, '.if-recipe-book-recipe');
  assert.equal(cells.length, 20, '5 columns × 4 rows');
  assert.equal(cells[0].style.left, '11px');
  assert.equal(cells[0].style.top, '31px');
  assert.equal(cells[1].style.left, '36px');
  assert.equal(cells[5].style.left, '11px');
  assert.equal(cells[5].style.top, '56px');
  assert.equal(cells[0].style.width, '25px');
  assert.equal(cells[0].style.height, '25px');
  assert.equal(cells[0].style.backgroundSize, '25px 25px');

  // `.recipe-tab` — 35×27 buttons hanging off the left edge at a 27px pitch;
  // the selected tab slides 2px further out (`.recipe-tab.selected`).
  const tabs = findAll(preset.el, '.if-recipe-book-tab');
  assert.equal(tabs.length, 5);
  assert.equal(tabs[0].style.left, '-32px', 'the active tab is the selected sprite position');
  assert.equal(tabs[1].style.left, '-30px');
  assert.equal(tabs[0].style.top, '3px');
  assert.equal(tabs[1].style.top, '30px');
  assert.equal(tabs[4].style.top, '111px');
  assert.equal(tabs[0].style.width, '35px');
  assert.equal(tabs[0].style.height, '27px');

  // `.recipe-page-button` — previous at 38, next at 93 (the stylesheet value).
  const previous = find(preset.el, '[data-action="previous"]');
  const next = find(preset.el, '[data-action="next"]');
  assert.equal(previous.style.left, '38px');
  assert.equal(next.style.left, '93px');
  assert.equal(previous.style.top, '137px');
  assert.equal(previous.style.width, '12px');
  assert.equal(previous.style.height, '17px');

  // `.recipe-page-number` is centred across the panel below the grid.
  const pageLabel = find(preset.el, '.if-recipe-book-page-label');
  assert.equal(pageLabel.style.top, '141px');
  assert.equal(pageLabel.style.width, '147px');

  // The 26.4 sheet is 256×256 with the panel in its top-left corner, so it is
  // drawn at its natural size, not stretched into the 147×166 box.
  assert.match(preset.el.style.backgroundImage, /recipe_book/);
  assert.equal(preset.el.style.backgroundSize, '256px 256px');

  preset.setScale(3);
  assert.equal(preset.el.style.transform, 'scale(3)');
  // Invalid scales are ignored rather than producing `scale(NaN)`.
  preset.setScale(0);
  assert.equal(preset.el.style.transform, 'scale(3)');

  preset.dispose();
});

test('fitTo measures the container and clamps to maxScale', () => {
  const preset = create();
  const container = doc.createElement('div') as unknown as FakeElement;
  container.setBoundingRect({ width: 294, height: 332 });
  assert.equal(preset.fitTo(container as unknown as HTMLElement), 2);
  assert.equal(preset.el.style.transform, 'scale(2)');

  container.setBoundingRect({ width: 1470, height: 1660 });
  assert.equal(preset.fitTo(container as unknown as HTMLElement, 3), 3);
  assert.equal(preset.el.style.transform, 'scale(3)');
  preset.dispose();
});

test('label tabs drive the model category and the search tab restores "all"', async () => {
  const preset = create();
  await flush();
  // The book opens on the all-recipes tab.
  assert.equal(preset.model.category, null);

  const building = find(preset.el, '[data-tab="building"]');
  building.dispatchEvent({ type: 'click' });
  assert.equal(preset.model.category, 'building');
  assert.equal(preset.model.recipeCount, 1);
  assert.equal(building.getAttribute('aria-selected'), 'true');

  const searchTab = find(preset.el, '[data-tab="search"]');
  searchTab.dispatchEvent({ type: 'click' });
  assert.equal(preset.model.category, null);
  assert.equal(preset.model.recipeCount, 3);
  assert.equal(searchTab.getAttribute('aria-selected'), 'true');
  const search = find(preset.el, '.if-recipe-book-search');
  assert.equal(doc.activeElement, search, 'the search tab focuses the query field');

  // Typing filters through the model (the original listened to `input`).
  search.value = 'stick';
  search.dispatchEvent({ type: 'input' });
  assert.equal(preset.model.query, 'stick');
  assert.equal(preset.model.recipeCount, 1);
  preset.dispose();
});

test('page buttons page the model and the indicator follows', async () => {
  const preset = create({ index: createTestIndex(fillerRecipes()) });
  await flush();
  assert.equal(preset.model.maxPage, 1);
  assert.equal(preset.model.page, 0);

  const next = find(preset.el, '[data-action="next"]');
  const previous = find(preset.el, '[data-action="previous"]');
  const label = find(preset.el, '.if-recipe-book-page-label');
  assert.equal(next.hidden, false);
  assert.equal(previous.hidden, true, 'the previous arrow is hidden on the first page');
  assert.equal(label.textContent, '1/2');

  next.dispatchEvent({ type: 'click' });
  assert.equal(preset.model.page, 1);
  await flush();
  assert.equal(label.textContent, '2/2');
  assert.equal(next.hidden, true, 'the next arrow is hidden on the last page');
  assert.equal(previous.hidden, false);

  previous.dispatchEvent({ type: 'click' });
  assert.equal(preset.model.page, 0);
  preset.dispose();
});

test('setCraftableOnly re-pages the model through setFilter', async () => {
  const reasons: string[] = [];
  const preset = create({ canCraft: (recipe) => recipe.id === 'minecraft:stick' });
  preset.model.events.on('changed', (event) => reasons.push(event.reason));
  await flush();

  assert.equal(preset.craftableOnly, true, 'the original filter defaults to on');
  assert.deepEqual(
    preset.model.recipes.map((recipe) => recipe.id),
    ['minecraft:stick'],
    'the predicate is applied before pagination',
  );

  const filter = find(preset.el, '[data-action="filter"]');
  assert.equal(filter.getAttribute('aria-pressed'), 'true');

  filter.dispatchEvent({ type: 'click' });
  assert.equal(preset.craftableOnly, false);
  assert.equal(preset.model.recipeCount, 3);
  assert.equal(filter.getAttribute('aria-pressed'), 'false');
  assert.match(filter.style.backgroundImage, /filter_disabled/);
  assert.ok(reasons.includes('filter'), 'the model emitted a filter change');

  preset.setCraftableOnly(true);
  assert.equal(preset.model.recipeCount, 1);
  preset.dispose();
});

test('clicking a recipe selects it and calls onFill (no inventory involved)', async () => {
  const filled: string[] = [];
  const preset = create({ onFill: (recipe) => filled.push(recipe.id) });
  await flush();

  const cell = find(preset.el, '[data-recipe="minecraft:stick"]');
  cell.dispatchEvent({ type: 'click' });
  assert.deepEqual(filled, ['minecraft:stick']);
  assert.equal(preset.model.selected?.id, 'minecraft:stick');
  preset.dispose();
});

test('holding a recipe fires onPonder after the deadline and suppresses the click', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pondered: string[] = [];
  const filled: string[] = [];
  const preset = create({
    onPonder: (recipe) => pondered.push(recipe.id),
    onFill: (recipe) => filled.push(recipe.id),
  });
  await flush();

  const cell = find(preset.el, '[data-recipe="minecraft:stick"]');
  cell.dispatchEvent({ type: 'pointerdown', button: 0 });
  t.mock.timers.tick(899);
  assert.deepEqual(pondered, [], 'nothing fires before the ~900ms deadline');
  t.mock.timers.tick(1);
  assert.deepEqual(pondered, ['minecraft:stick']);

  // Releasing after a ponder must not also fill the grid.
  cell.dispatchEvent({ type: 'pointerup' });
  cell.dispatchEvent({ type: 'click' });
  assert.deepEqual(filled, []);
  preset.dispose();
});

test('releasing before the deadline fills instead of pondering', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pondered: string[] = [];
  const filled: string[] = [];
  const preset = create({
    onPonder: (recipe) => pondered.push(recipe.id),
    onFill: (recipe) => filled.push(recipe.id),
  });
  await flush();

  const cell = find(preset.el, '[data-recipe="minecraft:stick"]');
  cell.dispatchEvent({ type: 'pointerdown', button: 0 });
  t.mock.timers.tick(400);
  cell.dispatchEvent({ type: 'pointerup' });
  cell.dispatchEvent({ type: 'click' });
  t.mock.timers.tick(1000);
  assert.deepEqual(pondered, []);
  assert.deepEqual(filled, ['minecraft:stick']);
  preset.dispose();
});

test('right-click opens the alternatives popup with 24×24 crafting/furnace buttons', async () => {
  const filled: string[] = [];
  const preset = create({
    index: createTestIndex([stickVariant()]),
    onFill: (recipe) => filled.push(recipe.id),
  });
  await flush();

  const cell = find(preset.el, '[data-recipe="minecraft:stick"]');
  cell.dispatchEvent({ type: 'contextmenu' });

  const overlay = find(preset.el, '[data-overlay="alternatives"]');
  assert.equal(overlay.hidden, false, 'the popup opened');
  // `.recipe-overlay` geometry: a four-pixel nine-slice border around the panel.
  assert.equal(overlay.style.border, '4px solid transparent');
  assert.match(overlay.style.borderImageSource, /overlay_recipe/);
  assert.equal(overlay.style.borderImageSlice, '4 fill');

  const options = findAll(preset.el, '.if-recipe-book-overlay-button');
  assert.equal(options.length, 2, 'both stick recipes are offered');
  // `.recipe-overlay-button` geometry: native 24×24, 25px pitch, 1px first row.
  assert.equal(options[0].style.width, '24px');
  assert.equal(options[0].style.height, '24px');
  assert.equal(options[0].style.left, '0px');
  assert.equal(options[0].style.top, '1px');
  assert.equal(options[1].style.left, '25px');
  assert.equal(options[1].style.top, '1px');
  // Crafting variants get the crafting overlay sprite, so the framed button is
  // the same size as the texture instead of being stretched into some box.
  assert.match(options[0].style.backgroundImage, /crafting_overlay/);
  assert.equal(options[0].style.backgroundSize, '24px 24px');

  options[1].dispatchEvent({ type: 'click' });
  assert.equal(filled.length, 1);
  assert.equal(overlay.hidden, true, 'picking a variant closes the popup');
  preset.dispose();
});

test('the rewrite-only furnace shortcut only exists with a callback and sits bottom-right', async () => {
  const withoutCallback = create();
  await flush();
  assert.equal(withoutCallback.el.querySelector('[data-action="open-furnace"]'), null);
  withoutCallback.dispose();

  let opened = 0;
  const withCallback = create({ onOpenFurnace: () => (opened += 1) });
  await flush();
  const button = find(withCallback.el, '[data-action="open-furnace"]');
  assert.equal(button.style.left, '119px');
  assert.equal(button.style.top, '137px');
  assert.equal(button.style.width, '24px');
  assert.equal(button.style.height, '24px');
  // The shortcut must use the same `furnace_overlay` sprite the original
  // alternatives popup uses — *not* one of the 26×16 filter sprites.
  assert.match(button.style.backgroundImage, /furnace_overlay/);
  assert.equal(button.style.backgroundSize, '24px 24px');
  button.dispatchEvent({ type: 'click' });
  assert.equal(opened, 1);
  withCallback.dispose();
});

test('refresh re-runs the craftable predicate after the host inventory changes', async () => {
  let craftable = new Set(['minecraft:stick']);
  const preset = create({ canCraft: (recipe) => craftable.has(recipe.id) });
  await flush();
  assert.equal(preset.model.recipeCount, 1);

  craftable = new Set(['minecraft:stick', 'minecraft:oak_planks']);
  preset.refresh();
  assert.equal(preset.model.recipeCount, 2);
  await flush();
  const cell = find(preset.el, '[data-recipe="minecraft:oak_planks"]');
  assert.match(cell.style.backgroundImage, /slot_craftable/);
  preset.dispose();
});

test('dispose detaches the element, disposes icons and seals the model', async () => {
  const preset = create();
  await flush();
  doc.body.append(preset.el as unknown as FakeElement);
  assert.equal(preset.el.parentNode, doc.body);

  preset.dispose();
  assert.equal(preset.el.parentNode, null);
  assert.throws(() => preset.model.setQuery('anything'), /disposed/);
  // Idempotent: a second dispose must not throw.
  preset.dispose();
});
