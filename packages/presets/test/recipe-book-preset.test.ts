/**
 * Recipe-book preset tests.
 *
 * The preset is DOM-bound, so these tests run against the tiny shim in
 * `packages/ui/test/dom-shim.ts` (no jsdom). They cover the parts a stylesheet
 * cannot express: the authored geometry handed over as custom properties, the
 * model wiring behind tabs/search/paging/filter, the 26.4 hover sprites, hover
 * text through the shared `TooltipManager` (including the two-line multi-recipe
 * tooltip), click-to-fill, the placement policy (which defaults to `'preset'`
 * once a grid is supplied), the craftable/ghost distinction, the opt-in count
 * badge, the alternatives popup grid previews and disposal.
 *
 * The preset no longer writes inline styles, so geometry assertions read the
 * custom properties (`style.getPropertyValue('--if-x')`) or the shipped
 * stylesheet (`presets.css`) instead of `element.style.left`. Literal numbers
 * stay literal (`'25px'`, not a re-exported constant): a test that imports the
 * numbers it verifies cannot catch an accidental change.
 */

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Locale, type ItemStack } from '@itemframe/core';
import { InventoryState, playerInventoryWithHotbar } from '@itemframe/inventory';
import type { Recipe } from '@itemframe/recipes';
import { TOOLTIP_CLASS, type UiEnvironment } from '@itemframe/ui';

import { installDom, type FakeDocument, type FakeElement } from '../../ui/test/dom-shim.ts';
import {
  DEFAULT_RECIPE_BOOK_TABS,
  createRecipeBookPreset,
  type RecipeBookPreset,
} from '../src/recipe-book-preset.ts';
import { readFileSync } from 'node:fs';

/** The shipped preset stylesheet (static CSS, no runtime builder). */
const PRESET_CSS = readFileSync(new URL('../src/presets.css', import.meta.url), 'utf8');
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
function testEnvironment(locale?: Locale): UiEnvironment {
  return {
    createIcon: (stack, options) => {
      const size = options?.size ?? 16;
      const el = doc.createElement('div');
      // Mirror the real renderers: `IconOptions.className` is how the caller
      // styles the icon and positions it from the preset's stylesheet.
      if (options?.className) el.className = options.className;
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
    ...(locale ? { locale } : {}),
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

/**
 * Two stick recipes that share a vanilla `group` (shaped first, shapeless second),
 * so they aggregate into one rotating slot.
 */
function groupedSticks(): Recipe[] {
  return [
    {
      id: 'mymod:stick_group_shaped',
      station: 'minecraft:crafting_table',
      kind: 'shaped',
      ingredients: [{ options: ['#minecraft:planks'], count: 2 }],
      outputs: [{ id: 'minecraft:stick', count: 4 }],
      layout: [['P'], ['P']],
      key: { P: { options: ['#minecraft:planks'], count: 1 } },
      category: 'misc',
      group: 'stick_group',
    },
    { ...stickVariant(), id: 'mymod:stick_group_shapeless', group: 'stick_group' },
  ];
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

/**
 * A 3×3 crafting grid over a real player inventory, mirroring how a host wires
 * the preset's `placement: 'preset'` mode. `items` seeds both halves.
 */
function createGridInventory(
  craftSize: 2 | 3,
  items: Record<string, [string, number]> = {},
): { inventory: InventoryState; gridSlots: string[] } {
  const gridSlots = Array.from({ length: craftSize * craftSize }, (_, index) => `craft.${index}`);
  const inventory = new InventoryState({
    slots: [
      ...gridSlots.map((id) => ({ id, container: 'craft' })),
      { id: 'craft.result', container: 'craft', role: 'result' as const, readOnly: true },
      ...playerInventoryWithHotbar(),
    ],
    items,
  });
  return { inventory, gridSlots };
}

/** The single shared tooltip element, if the manager has created one. */
function tooltipElement(): FakeElement | null {
  return doc.body.querySelector(`.${TOOLTIP_CLASS}`) as unknown as FakeElement | null;
}

/** The rendered `.if-tooltip-line` children of the open tooltip, in DOM order. */
function tooltipLines(): FakeElement[] {
  const tooltip = tooltipElement();
  assert.ok(tooltip, 'expected an open tooltip');
  return tooltip.children.filter((child: FakeElement) =>
    child.className.includes('if-tooltip-line'),
  ) as FakeElement[];
}

/** The inline colour of a rendered tooltip line's first text run (if any). */
function lineColor(line: FakeElement): string | undefined {
  const text = line.children[0] as FakeElement | undefined;
  const segment = text?.children[0] as FakeElement | undefined;
  return segment?.style.color;
}

/** The injected preset stylesheet's rule text. */
/** The shipped preset stylesheet (static CSS, no runtime builder). */
function presetStylesheet(): string {
  assert.ok(PRESET_CSS.includes('.if-preset-recipe-book {'), 'the recipe-book rules are in the shipped stylesheet');
  return PRESET_CSS;
}

/** True when a custom-property value points at the named recipe-book sprite. */
function usesSprite(styleValue: string, name: string): boolean {
  return styleValue.includes(`/recipe_book/${name}")`);
}

/** Read one custom property from a chrome element (the shim's style is a map). */
function property(el: { style: unknown }, name: string): string {
  return (el.style as { getPropertyValue(name: string): string }).getPropertyValue(name);
}

/** The preset's BEM block name, spelled out so a class rename breaks the tests. */
const BLOCK = 'if-preset-recipe-book';

test('the default tabs are the legacy page tabs in order with translatable labels', () => {
  assert.deepEqual(
    DEFAULT_RECIPE_BOOK_TABS.map((tab) => tab.id),
    ['search', 'equipment', 'building', 'misc', 'redstone'],
  );
  // `label` is the English fallback; the attached spec is what the preset
  // resolves against the locale, so neither language is hard-coded in the DOM.
  assert.deepEqual(
    DEFAULT_RECIPE_BOOK_TABS.map((tab) => tab.label),
    ['Search', 'Equipment', 'Building Blocks', 'Miscellaneous', 'Redstone'],
  );
  assert.deepEqual(
    DEFAULT_RECIPE_BOOK_TABS.map((tab) => tab.text?.key),
    [
      'itemframe.recipe_book.category.search',
      'itemframe.recipe_book.category.equipment',
      'itemframe.recipe_book.category.building',
      'itemframe.recipe_book.category.misc',
      'itemframe.recipe_book.category.redstone',
    ],
  );
  assert.equal(DEFAULT_RECIPE_BOOK_TABS[0].category, null, 'the first tab is the all-recipes/search tab');
  assert.equal(DEFAULT_RECIPE_BOOK_TABS[1].icons.length, 2, 'equipment keeps its two-icon look');
});

test('default tab labels are English without a locale and Chinese for zh_cn', async () => {
  // No locale: `uiText` falls back to English, so the book is usable out of the box.
  const english = create();
  await flush();
  assert.equal(
    find(english.el, '[data-tab="equipment"]').getAttribute('aria-label'),
    'Equipment',
  );
  assert.equal(find(english.el, '[data-tab="search"]').getAttribute('aria-label'), 'Search');
  english.dispose();

  // A zh_cn host gets the same table's Chinese fallback; nothing is hard-coded.
  const chinese = create({ environment: testEnvironment(new Locale({ locale: 'zh_cn' })) });
  await flush();
  assert.equal(find(chinese.el, '[data-tab="equipment"]').getAttribute('aria-label'), '装备');
  assert.equal(find(chinese.el, '[data-tab="search"]').getAttribute('aria-label'), '搜索');
  chinese.dispose();
});

test('every tab draws its icons inside its own button, never on the root', async () => {
  const preset = create();
  await flush();

  const tabs = findAll(preset.el, `.${BLOCK}__tab`);
  assert.equal(tabs.length, DEFAULT_RECIPE_BOOK_TABS.length);
  for (const [index, tab] of tabs.entries()) {
    const expectedIcons = DEFAULT_RECIPE_BOOK_TABS[index].icons;
    const iconEls = tab.children.filter((child) => child.tagName.toLowerCase() === 'div');
    assert.deepEqual(
      iconEls.map((icon) => icon.textContent),
      expectedIcons,
      `tab "${DEFAULT_RECIPE_BOOK_TABS[index].id}" owns its icons`,
    );
    // The icon geometry is handed to the stylesheet as custom properties: every
    // icon is 16×16 at top 5, one centred at x 9 or two side by side at x 3 / 14.
    assert.equal(property(iconEls[0], '--if-y'), '0px');
    assert.ok(
      iconEls[0].className.includes(`${BLOCK}__tab-icon`),
      'the host icon carries the class the stylesheet positions',
    );
    if (iconEls.length === 1) {
      assert.equal(property(iconEls[0], '--if-x'), '0px');
    } else {
      assert.equal(property(iconEls[0], '--if-x'), '3px');
      assert.equal(property(iconEls[1], '--if-x'), '-4px');
    }
  }

  // The root is only the scaled footprint; the authored layer and every icon live
  // inside it, so a bare icon node can never end up a direct child of the root.
  assert.ok(preset.el.className.includes(`${BLOCK}`), 'the root carries the BEM block class');
  for (const child of preset.el.children) {
    assert.ok(
      child.className.includes(`${BLOCK}__book`),
      'the root only holds the authored book layer',
    );
  }
  assert.ok(
    findAll(preset.el, `.${BLOCK}__tab-icon`).length > 0,
    'tab icons are nested inside their tabs',
  );
  preset.dispose();
});

test('a headless host without an IconFactory still gets styled placeholder icons', () => {
  // No `createIcon`: the preset builds text placeholders in its own document and
  // sizes them through --if-icon-size instead of inline width/height.
  const preset = createRecipeBookPreset({
    index: createTestIndex(),
    environment: { resolveImageUrl: async (id) => `blob:${id}` },
  });
  const tab = find(preset.el, '[data-tab="search"]');
  const icon = tab.children.find((child: FakeElement) =>
    child.className.includes(`${BLOCK}__tab-icon`),
  ) as FakeElement | undefined;
  assert.ok(icon, 'the placeholder icon carries the positioning class');
  assert.ok(icon.className.includes(`${BLOCK}__icon-fallback`));
  assert.equal(property(icon, '--if-icon-size'), '16px');
  assert.equal(property(icon, '--if-x'), '0px');
  assert.equal(icon.textContent, 'co', 'the placeholder shows the item id initials');
  preset.dispose();
});

test('root, chrome and grid use the authored geometry and scale as one unit', async () => {
  const preset = create();
  await flush();

  // The root is the *scaled footprint*: its size is derived from --if-scale so
  // normal document flow reserves the space the book actually paints.
  const css = presetStylesheet();
  assert.match(css, /@layer itemframe/, 'preset rules join the shared cascade layer');
  assert.match(
    css,
    new RegExp(`\\.${BLOCK} \\{[^}]*width: calc\\(147px \\* var\\(--if-scale, 1\\)\\)`),
    'the root footprint is 147px times the scale',
  );
  assert.equal(property(preset.el, '--if-scale'), '1');
  assert.equal(property(preset.el, 'width'), '', 'the footprint is computed by CSS, not inline');

  // The authored 147×166 layer carries the single transform. The tab strip hangs
  // off the left edge, so the layer must not clip its overflow.
  const book = find(preset.el, `.${BLOCK}__book`);
  assert.ok(book.className.includes(`${BLOCK}__book`), 'the authored layer carries its class');
  assert.equal(property(book, 'transform'), '', 'the scale is a CSS transform, not inline');
  assert.match(
    css,
    new RegExp(
      `\\.${BLOCK}__book \\{[^}]*width: 147px;[^}]*height: 166px;[^}]*transform: scale\\(var\\(--if-scale, 1\\)\\)`,
    ),
  );

  // `.recipe-search` — the real 81×14 box at 25,13 (not the rewrite's 100×14 at 2,2).
  const search = find(preset.el, `.${BLOCK}__search`);
  assert.equal(property(search, '--if-x'), '25px');
  assert.equal(property(search, '--if-y'), '13px');
  assert.equal(property(search, '--if-w'), '81px');
  assert.equal(property(search, '--if-h'), '14px');
  assert.match(css, new RegExp(`\\.${BLOCK}__search \\{[^}]*padding: 1px 3px`));

  // `.recipe-filter` — native 26×16 sprite at 110,12, never a stretched 24×24.
  const filter = find(preset.el, '[data-action="filter"]');
  assert.equal(property(filter, '--if-x'), '110px');
  assert.equal(property(filter, '--if-y'), '12px');
  assert.equal(property(filter, '--if-w'), '26px');
  assert.equal(property(filter, '--if-h'), '16px');
  assert.equal(filter.dataset.selected, 'true');
  assert.match(css, new RegExp(`\\.${BLOCK}__filter \\{[^}]*background-size: var\\(--if-w, 26px\\)`));

  // `.recipe-button` — 5×4 grid at origin 11,31 with a 25px pitch. The grid box
  // holds the origin and the authored cell size; each cell only carries its
  // column/row offset.
  const grid = find(preset.el, `.${BLOCK}__grid`);
  assert.equal(property(grid, '--if-x'), '11px');
  assert.equal(property(grid, '--if-y'), '31px');
  assert.equal(property(grid, '--if-w'), '25px');
  assert.equal(property(grid, '--if-h'), '25px');
  const cells = findAll(preset.el, `.${BLOCK}__recipe`);
  assert.equal(cells.length, 20, '5 columns × 4 rows');
  assert.equal(property(cells[0], '--if-x'), '0px');
  assert.equal(property(cells[0], '--if-y'), '0px');
  assert.equal(property(cells[1], '--if-x'), '25px');
  assert.equal(property(cells[5], '--if-x'), '0px');
  assert.equal(property(cells[5], '--if-y'), '25px');

  // `.recipe-tab` — 35×27 buttons hanging off the left edge at a 27px pitch,
  // driven by --if-tab-index; the selected tab slides 2px further out.
  const tabs = findAll(preset.el, `.${BLOCK}__tab`);
  assert.equal(tabs.length, 5);
  assert.equal(property(tabs[0], '--if-tab-index'), '0');
  assert.equal(property(tabs[1], '--if-tab-index'), '1');
  assert.equal(property(tabs[4], '--if-tab-index'), '4');
  assert.equal(property(tabs[0], '--if-x'), '-32px', 'the active tab is the selected sprite position');
  assert.equal(property(tabs[1], '--if-x'), '-30px');
  assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
  // The uniform tab size is inherited from the strip, so it is written once.
  const strip = find(preset.el, `.${BLOCK}__tabs`);
  assert.equal(property(strip, '--if-w'), '35px');
  assert.equal(property(strip, '--if-h'), '27px');
  assert.match(css, new RegExp(`\\.${BLOCK}__tab \\{[^}]*width: var\\(--if-w, 35px\\)`));
  assert.match(css, new RegExp(`\\.${BLOCK}__tab \\{[^}]*top: calc\\(3px \\+ var\\(--if-tab-index, 0\\) \\* 27px\\)`));

  // `.recipe-page-button` — previous at 38, next at 93 (the stylesheet value, not
  // the legacy rewrite's 97 guess); the strip sits at the authored y.
  const previous = find(preset.el, '[data-action="previous"]');
  const next = find(preset.el, '[data-action="next"]');
  assert.equal(property(previous, '--if-x'), '38px');
  assert.equal(property(next, '--if-x'), '93px');
  assert.equal(property(previous, '--if-w'), '12px');
  assert.equal(property(previous, '--if-h'), '17px');
  assert.equal(property(find(preset.el, `.${BLOCK}__pager`), '--if-y'), '137px');

  // `.recipe-page-number` is centred across the panel below the grid.
  const pageLabel = find(preset.el, `.${BLOCK}__page-label`);
  assert.equal(property(pageLabel, '--if-y'), '4px', '141 - 137, relative to the pager strip');
  assert.equal(property(pageLabel, '--if-w'), '147px');

  // The 26.4 sheet is 256×256 with the panel in its top-left corner; the box
  // crops at the sheet size rather than stretching the sheet into 147×166.
  const background = find(preset.el, `.${BLOCK}__background`);
  assert.match(property(background, '--if-texture'), /recipe_book/);
  assert.equal(property(background, '--if-texture-size'), '256px 256px');
  assert.equal(property(background, 'background-image'), '', 'the URL is a variable');

  preset.setScale(3);
  assert.equal(property(preset.el, '--if-scale'), '3');
  // Invalid scales are ignored rather than producing `scale(NaN)`.
  preset.setScale(0);
  assert.equal(property(preset.el, '--if-scale'), '3');

  preset.dispose();
});

test('fitTo measures the container and clamps to maxScale', () => {
  const preset = create();
  const container = doc.createElement('div') as unknown as FakeElement;
  container.setBoundingRect({ width: 294, height: 332 });
  assert.equal(preset.fitTo(container as unknown as HTMLElement), 2);
  assert.equal(property(preset.el, '--if-scale'), '2');

  container.setBoundingRect({ width: 1470, height: 1660 });
  assert.equal(preset.fitTo(container as unknown as HTMLElement, 3), 3);
  assert.equal(property(preset.el, '--if-scale'), '3');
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
  const searchField = find(preset.el, `.${BLOCK}__search`);
  const search = find(searchField as unknown as HTMLElement, 'input') as unknown as HTMLInputElement;
  assert.equal(doc.activeElement, search, 'the search tab focuses the query field');

  // Typing filters through the model (the original listened to `input`).
  search.value = 'stick';
  (search as unknown as FakeElement).dispatchEvent({ type: 'input' });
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
  const label = find(preset.el, `.${BLOCK}__page-label`);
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
  assert.equal(filter.dataset.selected, 'true');

  filter.dispatchEvent({ type: 'click' });
  assert.equal(preset.craftableOnly, false);
  assert.equal(preset.model.recipeCount, 3);
  assert.equal(filter.getAttribute('aria-pressed'), 'false');
  assert.equal(filter.dataset.selected, 'false');
  // The sprite itself is a custom property filled from the 26.4 sprite table.
  assert.ok(usesSprite(property(preset.el, '--if-filter-texture'), 'filter_disabled'));
  assert.ok(reasons.includes('filter'), 'the model emitted a filter change');

  preset.setCraftableOnly(true);
  assert.equal(preset.model.recipeCount, 1);
  preset.dispose();
});

test('pager and filter swap to their hovered sprites through state attributes', async () => {
  const preset = create({ index: createTestIndex(fillerRecipes()) });
  await flush();
  const previous = find(preset.el, '[data-action="previous"]');
  const next = find(preset.el, '[data-action="next"]');
  const filter = find(preset.el, '[data-action="filter"]');

  // The 26.4 pack ships `*_highlighted` sprites, so the hover is a real texture
  // swap (the original `:hover` rules). JS only records the hover on the element
  // and hands both URLs over as custom properties; the stylesheet picks one.
  assert.equal(next.dataset.hovered, 'false');
  assert.ok(usesSprite(property(next, '--if-texture'), 'page_forward'));
  assert.ok(
    usesSprite(property(next, '--if-texture-highlighted'), 'page_forward_highlighted'),
  );
  next.dispatchEvent({ type: 'mouseenter' });
  assert.equal(next.dataset.hovered, 'true', 'the hovered page button swaps its data attribute');
  next.dispatchEvent({ type: 'mouseleave' });
  assert.equal(next.dataset.hovered, 'false');

  assert.ok(usesSprite(property(previous, '--if-texture'), 'page_backward'));
  assert.ok(
    usesSprite(property(previous, '--if-texture-highlighted'), 'page_backward_highlighted'),
  );

  // The filter defaults live on the root so a host page can override the pair on
  // `.if-preset-recipe-book__filter` without fighting an inline declaration.
  assert.ok(usesSprite(property(preset.el, '--if-filter-texture'), 'filter_enabled'));
  assert.ok(
    usesSprite(property(preset.el, '--if-filter-texture-highlighted'), 'filter_enabled_highlighted'),
  );
  filter.dispatchEvent({ type: 'mouseenter' });
  assert.equal(filter.dataset.hovered, 'true');
  filter.dispatchEvent({ type: 'mouseleave' });
  assert.equal(filter.dataset.hovered, 'false');

  // The disabled state has its own pair of sprites.
  filter.dispatchEvent({ type: 'click' });
  assert.equal(preset.craftableOnly, false);
  assert.ok(usesSprite(property(preset.el, '--if-filter-texture'), 'filter_disabled'));
  assert.ok(
    usesSprite(property(preset.el, '--if-filter-texture-highlighted'), 'filter_disabled_highlighted'),
  );
  filter.dispatchEvent({ type: 'mouseenter' });
  assert.equal(filter.dataset.hovered, 'true');
  preset.dispose();
});

test('the shipped stylesheet owns the filter hooks', async () => {
  const preset = create();
  await flush();

  const css = presetStylesheet();
  // The filter button's two station-themed image hooks are variables, so the
  // page can replace the crafting check with another station's art.
  assert.match(
    css,
    new RegExp(`\\.${BLOCK}__filter \\{[^}]*background-image: var\\(--if-filter-texture, none\\)`),
    'the filter background is a variable, never an inline background-image',
  );
  assert.match(css, /--if-filter-texture-highlighted/, 'the highlighted variant is documented');
  assert.match(css, /@layer itemframe/, 'preset rules sit in the overridable layer');
  // Two books must not add any <style> element: the rules are static.
  assert.equal(
    doc.head.querySelectorAll('style[data-itemframe-preset]').length,
    0,
    'presets inject no stylesheet at runtime',
  );
  preset.dispose();
});

test('tabs, pager and filter show their hover text through the shared TooltipManager', async () => {
  const preset = create({ index: createTestIndex(fillerRecipes()) });
  await flush();
  assert.equal(tooltipElement(), null, 'no tooltip exists before the first hover');

  const next = find(preset.el, '[data-action="next"]');
  next.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  const shown = tooltipElement();
  assert.ok(shown, 'a shared tooltip element appeared');
  // No locale is supplied, so translated copy falls back to English.
  assert.match(shown.textContent, /Next page/);
  // The book registers many widgets but the document owns exactly one tooltip.
  assert.equal(doc.body.querySelectorAll(`.${TOOLTIP_CLASS}`).length, 1, 'one shared tooltip');
  next.dispatchEvent({ type: 'pointerout' });
  assert.equal(tooltipElement()?.dataset.visible, 'false', 'leaving hides it');

  const tab = find(preset.el, '[data-tab="equipment"]');
  tab.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  assert.match(tooltipElement()!.textContent, /Equipment/);
  tab.dispatchEvent({ type: 'pointerout' });

  const filter = find(preset.el, '[data-action="filter"]');
  filter.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  assert.match(tooltipElement()!.textContent, /Showing craftable recipes only/);
  filter.dispatchEvent({ type: 'pointerout' });

  // The provider is re-read on hover, so flipping the toggle re-words the same
  // shared tooltip without re-registering anything.
  filter.dispatchEvent({ type: 'click' });
  filter.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  assert.match(tooltipElement()!.textContent, /Showing every recipe/);
  filter.dispatchEvent({ type: 'pointerout' });
  preset.dispose();
});

test('tooltip scale comes from the host, not from the preset box', async () => {
  // The book sits inside a scaled layer and keeps scale 1; tooltips live outside that
  // transform, so the host supplies the effective GUI scale. Without it the first
  // hover after a reload draws a 1x tooltip over a 4x GUI.
  const preset = create({ index: createTestIndex(fillerRecipes()), getTooltipScale: () => 4 });
  await flush();
  const next = find(preset.el, '[data-action="next"]');
  next.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  const tooltip = tooltipElement();
  assert.ok(tooltip, 'a tooltip is open');
  assert.equal(tooltip.style.getPropertyValue('--if-tooltip-scale'), '4');
  next.dispatchEvent({ type: 'pointerout' });
  preset.dispose();
});


test('tooltip copy resolves to English for en_us and Chinese for zh_cn', async () => {
  const cases = [
    {
      locale: 'en_us',
      pager: 'Next page',
      filter: 'Showing craftable recipes only',
      tab: 'Equipment',
      count: '2 recipes',
      more: 'Right-Click for more',
    },
    {
      locale: 'zh_cn',
      pager: '下一页',
      filter: '只显示可合成',
      tab: '装备',
      count: '共 2 个配方',
      more: '单击鼠标右键获取更多信息',
    },
  ] as const;

  for (const expected of cases) {
    const preset = create({
      index: createTestIndex(groupedSticks()),
      environment: testEnvironment(new Locale({ locale: expected.locale })),
      now: () => 0,
    });
    await flush();

    const next = find(preset.el, '[data-action="next"]');
    next.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
    assert.ok(tooltipElement()!.textContent!.includes(expected.pager), `pager: ${expected.locale}`);
    next.dispatchEvent({ type: 'pointerout' });

    const filter = find(preset.el, '[data-action="filter"]');
    filter.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
    assert.ok(tooltipElement()!.textContent!.includes(expected.filter), `filter: ${expected.locale}`);
    filter.dispatchEvent({ type: 'pointerout' });

    const tab = find(preset.el, '[data-tab="equipment"]');
    tab.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
    assert.ok(tooltipElement()!.textContent!.includes(expected.tab), `tab: ${expected.locale}`);
    tab.dispatchEvent({ type: 'pointerout' });

    // A multi-recipe cell appends the gray count line and the white vanilla hint
    // from the same locale: both keys fall back to the requested language.
    const cell = find(preset.el, '[data-recipe="mymod:stick_group_shaped"]');
    cell.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
    assert.ok(tooltipElement()!.textContent!.includes(expected.count), `count: ${expected.locale}`);
    assert.ok(tooltipElement()!.textContent!.includes(expected.more), `more: ${expected.locale}`);
    cell.dispatchEvent({ type: 'pointerout' });
    preset.dispose();
  }
});

test('grouped recipes share one rotating slot', async () => {
  // Vanilla \`group\` aggregates recipes (every boat wood, every wool colour) into one
  // slot that rotates; the recipe button shows the current entry of the group.
  const station = 'mymod:boat_station';
  const boat = (wood: string): Recipe => ({
    id: `minecraft:${wood}_boat`,
    station,
    kind: 'shaped',
    ingredients: [{ options: ['#minecraft:planks'], count: 5 }],
    outputs: [{ id: `minecraft:${wood}_boat`, count: 1 }],
    group: 'boat',
  });
  let time = 0;
  const preset = create({
    index: createTestIndex([boat('oak'), boat('birch')]),
    station,
    now: () => time,
    cycleMs: 1500,
  });
  await flush();

  // One cell for the group instead of two separate recipes.
  assert.ok(findAll(preset.el, '[data-recipe="minecraft:oak_boat"]').length === 1);
  assert.equal(findAll(preset.el, '[data-recipe="minecraft:birch_boat"]').length, 0);

  // The tooltip counts the whole group.
  const cell = find(preset.el, '[data-recipe="minecraft:oak_boat"]');
  cell.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  assert.match(tooltipElement()!.textContent ?? '', /(2 个配方|2 recipes)/);
  cell.dispatchEvent({ type: 'pointerout' });

  // Advancing the clock rotates the slot to the next entry.
  time = 1500;
  preset.refresh();
  await flush();
  assert.equal(findAll(preset.el, '[data-recipe="minecraft:oak_boat"]').length, 0);
  assert.equal(findAll(preset.el, '[data-recipe="minecraft:birch_boat"]').length, 1);
  preset.dispose();
});

test('a multi-recipe tooltip shows the gray count line above the white hint', async () => {
  const preset = create({ index: createTestIndex(groupedSticks()), now: () => 0 });
  await flush();

  // A unique result shows only the item's own tooltip (the manager draws no
  // item-id line by default), exactly like the legacy page: its count/hint lines
  // are inside `if (count > 1)` (`recipe-book.js:715-720`).
  const unique = find(preset.el, '[data-recipe="minecraft:crafting_table"]');
  unique.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  assert.deepEqual(tooltipLines(), [], 'no extra lines for a single-recipe item');
  unique.dispatchEvent({ type: 'pointerout' });

  // The grouped sticks share one slot: count line first, then the hint.
  const cell = find(preset.el, '[data-recipe="mymod:stick_group_shaped"]');
  cell.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  const lines = tooltipLines();
  const texts = lines.map((line) => line.textContent);
  const countIndex = texts.findIndex((text) => text.includes('2 recipes'));
  const moreIndex = texts.findIndex((text) => text.includes('Right-Click for more'));
  assert.ok(countIndex >= 0, 'the gray count line is rendered');
  assert.equal(moreIndex, countIndex + 1, 'the white hint follows it');
  assert.equal(lineColor(lines[countIndex]), '#aaaaaa', 'the count line is gray');
  assert.equal(lineColor(lines[moreIndex]), '#ffffff', 'the hint line is white');
  cell.dispatchEvent({ type: 'pointerout' });

  // The alternatives popup entries carry the same two lines: a cell only exists
  // when the item has several recipes.
  cell.dispatchEvent({ type: 'contextmenu' });
  const options = findAll(preset.el, `.${BLOCK}__alternatives-option`);
  assert.ok(options.length > 1, 'the popup offers every recipe in the group');
  options[0].dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  const overlayText = tooltipElement()!.textContent!;
  assert.ok(overlayText.includes('2 recipes'), 'the alternatives cell names the count');
  assert.ok(overlayText.includes('Right-Click for more'), 'the alternatives cell adds the hint');
  options[0].dispatchEvent({ type: 'pointerout' });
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

test('clicking a recipe starts no long-press timer at all', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const filled: string[] = [];
  const preset = create({ onFill: (recipe) => filled.push(recipe.id) });
  await flush();

  const cell = find(preset.el, '[data-recipe="minecraft:stick"]');
  // Holding the pointer down is inert: the book no longer waits for a
  // long-press deadline, so nothing fires while the button is held.
  cell.dispatchEvent({ type: 'pointerdown', button: 0 });
  t.mock.timers.tick(5000);
  assert.deepEqual(filled, [], 'holding alone does nothing');
  cell.dispatchEvent({ type: 'pointerup' });

  // The click fills immediately; no deferred gesture can fire afterwards.
  cell.dispatchEvent({ type: 'click' });
  assert.deepEqual(filled, ['minecraft:stick'], 'the click fills right away');
  t.mock.timers.tick(5000);
  assert.deepEqual(filled, ['minecraft:stick'], 'no delayed callback remains');
  preset.dispose();
});

test('recipe icons carry no count badge unless showCounts is on', async () => {
  // `minecraft:stick` produces 4, but the original book draws only the icon.
  const plain = create();
  await flush();
  assert.equal(
    findAll(plain.el, `.${BLOCK}__recipe-count`).length,
    0,
    'the default book has no count element, even for a stack-producing recipe',
  );
  const plainStick = find(plain.el, '[data-recipe="minecraft:stick"]');
  assert.equal(
    plainStick.children.filter((child: FakeElement) =>
      child.className.includes(`${BLOCK}__recipe-count`),
    ).length,
    0,
    'the cell itself has no badge either',
  );
  plain.dispose();

  const counted = create({ showCounts: true });
  await flush();
  assert.equal(
    findAll(counted.el, `.${BLOCK}__recipe-count`).length,
    20,
    'one badge element per prebuilt cell when the option is on',
  );
  const countedStick = find(counted.el, '[data-recipe="minecraft:stick"]');
  const badge = countedStick.children.find((child: FakeElement) =>
    child.className.includes(`${BLOCK}__recipe-count`),
  ) as FakeElement | undefined;
  assert.ok(badge, 'the opt-in badge exists');
  assert.equal(badge.textContent, '4', 'the badge carries the output count');
  counted.dispose();
});

test('uncraftable recipes are ghosted but still attempt placement', async () => {
  const filled: string[] = [];
  const ghosts: (readonly { slotId: string; item: { id: string; count: number } }[] | null)[] = [];
  const { inventory, gridSlots } = createGridInventory(3);
  const preset = create({
    // Only the stick is craftable, so the crafting-table cell is the ghost.
    canCraft: (recipe) => recipe.id === 'minecraft:stick',
    inventory,
    gridSlots,
    resultSlot: 'craft.result',
    onFill: (recipe) => filled.push(recipe.id),
    onGhostRecipe: (placements) => ghosts.push(placements),
  });
  await flush();

  // The craftable-only filter hides the uncraftable recipes entirely.
  assert.equal(
    findAll(preset.el, `.${BLOCK}__recipe-uncraftable`).length,
    0,
    'nothing is ghosted while the craftable-only filter is on',
  );

  preset.setCraftableOnly(false);
  await flush();

  const table = find(preset.el, '[data-recipe="minecraft:crafting_table"]');
  const stick = find(preset.el, '[data-recipe="minecraft:stick"]');
  assert.equal(stick.dataset.craftable, 'true');
  assert.equal(
    stick.classList.contains(`${BLOCK}__recipe-uncraftable`),
    false,
    'a craftable recipe carries no ghost class',
  );
  assert.equal(table.dataset.craftable, 'false');
  assert.equal(
    table.classList.contains(`${BLOCK}__recipe-uncraftable`),
    true,
    'an uncraftable recipe carries the static ghost class',
  );
  // The list dimming is only an indicator; the real ghost is the grid preview below.

  // A ghost is still a button: clicking it runs the placement policy, which
  // refuses all-or-nothing because storage is empty — nothing placed, no onFill.
  table.dispatchEvent({ type: 'click' });
  assert.deepEqual(filled, [], 'the failed placement does not report success');
  // The grid ghost: every ingredient slot plus the result, as display-only items.
  const ghost = ghosts.at(-1);
  assert.ok(ghost, 'the failed click asks the host to paint a ghost');
  assert.deepEqual(
    ghost.map((entry) => entry.slotId),
    ['craft.0', 'craft.1', 'craft.3', 'craft.4', 'craft.result'],
  );
  const gridGhosts = ghost.filter((entry) => entry.slotId !== 'craft.result');
  for (const entry of gridGhosts) assert.equal(entry.item.id, 'minecraft:oak_planks');
  assert.equal(ghost.at(-1)?.item.id, 'minecraft:crafting_table');
  for (const slotId of gridSlots) {
    assert.equal(inventory.get(slotId), null, `${slotId} stayed empty`);
  }
  preset.dispose();
});

test('right-click shows each alternative as a 3×3 crafting-grid preview', async () => {
  const filled: string[] = [];
  const preset = create({
    index: createTestIndex(groupedSticks()),
    now: () => 0,
    onFill: (recipe) => filled.push(recipe.id),
  });
  await flush();

  const cell = find(preset.el, '[data-recipe="mymod:stick_group_shaped"]');
  cell.dispatchEvent({ type: 'contextmenu' });

  const overlay = find(preset.el, '[data-overlay="alternatives"]');
  assert.equal(overlay.hidden, false, 'the popup opened');
  // `.recipe-overlay` geometry: a four-pixel nine-slice border around the panel,
  // chosen by a data attribute, with the sprite URL in a custom property.
  assert.equal(overlay.dataset.frame, 'texture');
  assert.ok(usesSprite(property(overlay, '--if-texture'), 'overlay_recipe'));
  assert.equal(property(overlay, '--if-w'), '58px', 'two columns: 2 * 25 + 8px padding');
  assert.equal(property(overlay, '--if-h'), '33px', 'one row: 25 + 8px padding');

  const options = findAll(preset.el, `.${BLOCK}__alternatives-option`);
  assert.equal(options.length, 2, 'both group recipes are offered');
  // `.recipe-overlay-button` geometry: native 24×24, 25px pitch, 1px first row.
  assert.equal(property(options[0], '--if-w'), '24px');
  assert.equal(property(options[0], '--if-h'), '24px');
  assert.equal(property(options[0], '--if-x'), '0px');
  assert.equal(property(options[0], '--if-y'), '1px');
  assert.equal(property(options[1], '--if-x'), '25px');
  assert.equal(property(options[1], '--if-y'), '1px');
  // Crafting variants get the crafting overlay sprite, so the framed button is
  // the same size as the texture instead of being stretched into some box.
  assert.ok(usesSprite(property(options[0], '--if-texture'), 'crafting_overlay'));
  assert.equal(options[0].dataset.fallback, 'sprite');

  // Each option is a grid preview, not a single output item: the shaped stick
  // recipe (`P` on two rows) is centred in column 1 of the 3×3 preview, one mini
  // icon per occupied cell (7px pitch, 16px icon scaled to 6px around its centre).
  const shapedGrid = options[0].children.find(
    (child: FakeElement) => child.className.includes(`${BLOCK}__alternatives-grid`),
  ) as FakeElement | undefined;
  assert.ok(shapedGrid, 'the option holds a 3×3 preview grid');
  assert.equal(property(shapedGrid, '--if-mini-scale'), '0.375');
  assert.equal(property(shapedGrid, '--if-w'), '16px');
  const shapedPreview = shapedGrid.children.filter((child: FakeElement) =>
    child.className.includes(`${BLOCK}__alternatives-cell`),
  );
  assert.equal(shapedPreview.length, 2, 'the two ingredient cells are drawn');
  assert.deepEqual(
    shapedPreview.map((icon) => icon.textContent),
    ['minecraft:oak_planks', 'minecraft:oak_planks'],
    'tag ingredients resolve to a model icon',
  );
  assert.equal(property(shapedPreview[0], '--if-x'), '4px', '7 * 1 - 3');
  assert.equal(property(shapedPreview[0], '--if-y'), '-3px', '7 * 0 - 3');
  assert.equal(property(shapedPreview[1], '--if-y'), '4px', '7 * 1 - 3');
  assert.equal(
    property(shapedPreview[0], 'transform'),
    '',
    'the scale is a stylesheet rule, not an inline transform',
  );
  assert.match(
    presetStylesheet(),
    new RegExp(
      `\\.${BLOCK}__alternatives-cell \\{[^}]*transform: scale\\(var\\(--if-mini-scale, 0\\.375\\)\\)`,
    ),
  );
  assert.equal(options[0].querySelector(`.${BLOCK}__recipe-icon`), null, 'no single output icon');

  // The shapeless variant has one ingredient, laid out from the top-left cell.
  const shapelessGrid = options[1].children.find(
    (child: FakeElement) => child.className.includes(`${BLOCK}__alternatives-grid`),
  ) as FakeElement | undefined;
  assert.ok(shapelessGrid, 'the option holds a 3×3 preview grid');
  const shapelessPreview = shapelessGrid.children.filter((child: FakeElement) =>
    child.className.includes(`${BLOCK}__alternatives-cell`),
  );
  assert.equal(shapelessPreview.length, 1);
  assert.equal(property(shapelessPreview[0], '--if-x'), '-3px');
  assert.equal(property(shapelessPreview[0], '--if-y'), '-3px');

  options[1].dispatchEvent({ type: 'click' });
  assert.equal(filled.length, 1);
  assert.equal(overlay.hidden, true, 'picking a variant closes the popup');
  preset.dispose();
});

test('onOpenFurnace is accepted for compatibility but renders no shortcut button', async () => {
  const withoutCallback = create();
  await flush();
  assert.equal(withoutCallback.el.querySelector('[data-action="open-furnace"]'), null);
  withoutCallback.dispose();

  // The option stays in the API so existing hosts keep compiling, but the
  // rewrite-only bottom-right button is gone: opening the furnace is the host's
  // affordance now, not part of the book's authored 147×166 layout.
  let opened = 0;
  const withCallback = create({ onOpenFurnace: () => (opened += 1) });
  await flush();
  assert.equal(withCallback.el.querySelector('[data-action="open-furnace"]'), null);
  assert.equal(opened, 0, 'there is no button, so the preset never calls it');
  withCallback.dispose();
});

test('preset placement returns a different recipe to storage before filling', async () => {
  const filled: string[] = [];
  const { inventory, gridSlots } = createGridInventory(3, {
    'craft.0': ['minecraft:stone', 2],
    'main.0': ['minecraft:oak_planks', 4],
  });
  const preset = create({
    placement: 'preset',
    inventory,
    gridSlots,
    onFill: (recipe) => filled.push(recipe.id),
  });
  await flush();

  find(preset.el, '[data-recipe="minecraft:crafting_table"]').dispatchEvent({ type: 'click' });

  // The grid held a different item, so the policy returned it to storage *before*
  // placing the new recipe (the original `clearGridToStorage` order).
  assert.deepEqual(filled, ['minecraft:crafting_table']);
  assert.equal(inventory.countItem('minecraft:stone'), 2, 'the displaced items were not lost');
  assert.equal(inventory.get('main.1')?.id, 'minecraft:stone', 'they went back to storage');
  for (const slotId of ['craft.0', 'craft.1', 'craft.3', 'craft.4']) {
    assert.deepEqual(inventory.get(slotId), { id: 'minecraft:oak_planks', count: 1 }, slotId);
  }
  assert.equal(inventory.get('craft.2'), null, 'the grid was not over-filled');
  preset.dispose();
});

test('clicking the same recipe again adds another set while storage has ingredients', async () => {
  const filled: string[] = [];
  const { inventory, gridSlots } = createGridInventory(3, {
    'main.0': ['minecraft:oak_planks', 8],
  });
  const preset = create({
    placement: 'preset',
    inventory,
    gridSlots,
    onFill: (recipe) => filled.push(recipe.id),
  });
  await flush();
  const cell = find(preset.el, '[data-recipe="minecraft:crafting_table"]');

  cell.dispatchEvent({ type: 'click' });
  assert.equal(inventory.get('craft.0')?.count, 1, 'a first click prepares one craft');
  cell.dispatchEvent({ type: 'click' });
  assert.equal(inventory.get('craft.0')?.count, 2, 'a second click places one more set');
  assert.equal(inventory.countItem('minecraft:oak_planks'), 8, 'each set consumed four planks');
  assert.deepEqual(filled, ['minecraft:crafting_table', 'minecraft:crafting_table']);

  // Storage is empty now: the policy must leave the grid alone and fire nothing.
  cell.dispatchEvent({ type: 'click' });
  assert.equal(inventory.get('craft.0')?.count, 2);
  assert.equal(filled.length, 2);
  preset.dispose();
});

test('a short placement fails cleanly instead of half-filling the grid', async () => {
  const filled: string[] = [];
  const { inventory, gridSlots } = createGridInventory(3, {
    'main.0': ['minecraft:oak_planks', 2],
  });
  const preset = create({
    placement: 'preset',
    inventory,
    gridSlots,
    onFill: (recipe) => filled.push(recipe.id),
  });
  await flush();

  // The crafting table needs four planks and only two exist. The original
  // computed a full assignment up front and refused, so no partial grid and no
  // success callback.
  find(preset.el, '[data-recipe="minecraft:crafting_table"]').dispatchEvent({ type: 'click' });
  assert.deepEqual(filled, []);
  assert.equal(inventory.get('craft.0'), null);
  assert.equal(inventory.countItem('minecraft:oak_planks'), 2, 'storage was not consumed');
  preset.dispose();
});

test('supplying inventory and gridSlots defaults to preset placement', async () => {
  const filled: string[] = [];
  const { inventory, gridSlots } = createGridInventory(3, {
    'main.0': ['minecraft:oak_planks', 4],
  });
  // No `placement` option: passing both halves of a grid selects the original
  // page's policy, so the book places the recipe itself.
  const preset = create({ inventory, gridSlots, onFill: (recipe) => filled.push(recipe.id) });
  await flush();

  find(preset.el, '[data-recipe="minecraft:crafting_table"]').dispatchEvent({ type: 'click' });
  assert.deepEqual(filled, ['minecraft:crafting_table'], 'onFill fires once after the cycle');
  // Four planks moved from storage onto the grid, which can only happen if the
  // preset — not the host — applied the placement policy.
  for (const slotId of ['craft.0', 'craft.1', 'craft.3', 'craft.4']) {
    assert.deepEqual(inventory.get(slotId), { id: 'minecraft:oak_planks', count: 1 }, slotId);
  }
  assert.equal(inventory.get('main.0'), null, 'storage was emptied by the preset');
  assert.equal(
    inventory.countItem('minecraft:oak_planks'),
    4,
    'all four planks now live on the grid, none were duplicated',
  );
  preset.dispose();
});

test('host placement mode leaves the inventory to the host', async () => {
  const filled: string[] = [];
  const { inventory, gridSlots } = createGridInventory(3, {
    'main.0': ['minecraft:oak_planks', 4],
  });
  // Explicit `'host'` opts out of the preset default and keeps the old contract.
  const preset = create({
    placement: 'host',
    inventory,
    gridSlots,
    onFill: (recipe) => filled.push(recipe.id),
  });
  await flush();

  find(preset.el, '[data-recipe="minecraft:crafting_table"]').dispatchEvent({ type: 'click' });
  assert.deepEqual(filled, ['minecraft:crafting_table'], 'the host is told once');
  assert.equal(inventory.get('craft.0'), null, 'the preset did not touch the grid');
  assert.equal(inventory.get('main.0')?.count, 4);
  preset.dispose();
});

test('an inventory without gridSlots keeps host placement', async () => {
  const filled: string[] = [];
  const { inventory } = createGridInventory(3, {
    'main.0': ['minecraft:oak_planks', 4],
  });
  // Only *both* options select preset placement: with no grid there is nothing
  // for the book to place into, so it must not silently become a no-op.
  const preset = create({ inventory, onFill: (recipe) => filled.push(recipe.id) });
  await flush();

  find(preset.el, '[data-recipe="minecraft:crafting_table"]').dispatchEvent({ type: 'click' });
  assert.deepEqual(filled, ['minecraft:crafting_table']);
  assert.equal(inventory.get('craft.0'), null, 'the preset left the grid untouched');
  assert.equal(inventory.get('main.0')?.count, 4);
  preset.dispose();
});

test('placement "preset" requires an inventory and grid slot ids', () => {
  assert.throws(() => create({ placement: 'preset' }), /inventory/);
  const { inventory } = createGridInventory(3);
  assert.throws(() => create({ placement: 'preset', inventory }), /grid slot/);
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
  assert.ok(usesSprite(property(cell, '--if-texture'), 'slot_craftable'));
  assert.equal(cell.dataset.craftable, 'true', 'the state is a data attribute for host CSS');
  assert.equal(cell.dataset.sprite, 'slot');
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

test('a group filtered to one craftable recipe behaves like a single recipe', async () => {
  // "Only craftable" narrows a group to the entries the player can make; when just
  // one survives, the slot reads as a normal single-recipe slot (no count lines and
  // no right-click popup).
  const preset = create({
    index: createTestIndex(groupedSticks()),
    now: () => 0,
    canCraft: (recipe) => recipe.id === 'mymod:stick_group_shapeless',
  });
  await flush();

  const cell = find(preset.el, '[data-recipe="mymod:stick_group_shapeless"]');
  assert.equal(cell.dataset.many, 'false', 'one surviving entry is not "many"');
  cell.dispatchEvent({ type: 'pointerover', clientX: 10, clientY: 10 });
  assert.deepEqual(tooltipLines(), [], 'no count/hint lines for a one-entry group');
  cell.dispatchEvent({ type: 'pointerout' });

  cell.dispatchEvent({ type: 'contextmenu' });
  const overlay = preset.el.querySelector('[data-overlay="alternatives"]') as unknown as FakeElement | null;
  assert.ok(overlay);
  assert.equal(overlay.hidden, true, 'the popup stays closed for a single recipe');
  preset.dispose();
});

test('marks uncraftable popup options with the disabled frame', async () => {
  // Turn the craftable filter off so the group keeps both entries, then make only
  // the shaped one craftable: the popup still lists both, but the frames differ.
  const preset = create({
    index: createTestIndex(groupedSticks()),
    now: () => 0,
    canCraft: (recipe) => recipe.id === 'mymod:stick_group_shaped',
  });
  await flush();
  preset.setCraftableOnly(false);
  await flush();

  const cell = find(preset.el, '[data-recipe="mymod:stick_group_shaped"]');
  cell.dispatchEvent({ type: 'contextmenu' });

  const options = findAll(preset.el, `.${BLOCK}__alternatives-option`);
  assert.equal(options.length, 2, 'the popup lists the whole group');
  const byId = new Map(options.map((option) => [option.dataset.recipe, option]));
  const craftable = byId.get('mymod:stick_group_shaped')!;
  const uncraftable = byId.get('mymod:stick_group_shapeless')!;

  assert.equal(craftable.dataset.craftable, 'true');
  assert.ok(usesSprite(property(craftable, '--if-texture'), 'crafting_overlay'));
  assert.equal(uncraftable.dataset.craftable, 'false');
  assert.ok(
    usesSprite(property(uncraftable, '--if-texture'), 'crafting_overlay_disabled'),
    'an uncraftable option uses the greyed-out overlay sprite',
  );
  preset.dispose();
});
