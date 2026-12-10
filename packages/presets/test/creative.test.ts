/**
 * Creative inventory model tests.
 *
 * The model is pure state, so tabs, paging, search ordering and change events
 * are all asserted here without a DOM.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Locale } from '@itemframe/core';

import {
  CREATIVE_COLUMNS,
  CREATIVE_PAGE_SIZE,
  CREATIVE_ROWS,
  CreativeInventoryModel,
  type CreativeChangeEvent,
  type CreativeItem,
  type CreativeTab,
} from '../src/creative.ts';

/** 50 generated items: enough for two pages (45 + 5). */
const manyItems: string[] = Array.from({ length: 50 }, (_, index) => `minecraft:item_${index}`);

/** Order matters: the substring-only match starts first in the tab. */
const searchItems: CreativeItem[] = [
  'mymod:shiny_diamond_ore',
  'minecraft:diamond',
  'minecraft:diamond_pickaxe',
  'minecraft:oak_planks',
  'minecraft:stone',
];

const tabs: readonly CreativeTab[] = [
  { id: 'building', title: 'Building Blocks', items: manyItems },
  { id: 'search', title: 'Search Fixtures', items: searchItems },
];

test('the vanilla creative grid is 9×5 = 45 slots', () => {
  const model = new CreativeInventoryModel({ tabs });
  assert.equal(CREATIVE_COLUMNS, 9);
  assert.equal(CREATIVE_ROWS, 5);
  assert.equal(CREATIVE_PAGE_SIZE, 45);
  assert.equal(model.columns, 9);
  assert.equal(model.rows, 5);
  assert.equal(model.pageSize, 45);
});

test('items are paged: 50 items is two pages of 45 and 5', () => {
  const model = new CreativeInventoryModel({ tabs });
  assert.equal(model.tab?.id, 'building');
  assert.equal(model.page, 0);
  assert.equal(model.maxPage, 1);
  assert.equal(model.itemCount, 50);
  assert.equal(model.items.length, 45);
  assert.equal(model.items[0].id, 'minecraft:item_0');

  assert.equal(model.nextPage(), true);
  assert.equal(model.page, 1);
  assert.equal(model.items.length, 5);
  assert.equal(model.items[0].id, 'minecraft:item_45');
  assert.equal(model.nextPage(), false, 'already on the last page');

  assert.equal(model.previousPage(), true);
  assert.equal(model.page, 0);
  assert.equal(model.previousPage(), false);
});

test('setPage clamps into range', () => {
  const model = new CreativeInventoryModel({ tabs });
  assert.equal(model.setPage(99), true);
  assert.equal(model.page, 1);
  assert.equal(model.setPage(-4), true);
  assert.equal(model.page, 0);
  assert.equal(model.setPage(0), false, 'no change, no event');
});

test('setTab switches tabs, resets the page and keeps the query', () => {
  const model = new CreativeInventoryModel({ tabs });
  model.setPage(1);
  assert.equal(model.setQuery('diamond'), true);
  assert.equal(model.setTab('search'), true);
  assert.equal(model.tabIndex, 1);
  assert.equal(model.tab?.id, 'search');
  assert.equal(model.page, 0, 'a tab switch starts at its first page');
  assert.equal(model.query, 'diamond', 'the query survives tab switches');
  assert.equal(model.setTab('search'), false);
  assert.equal(model.setTab('nope'), false);
});

test('initialTab accepts an id or an index', () => {
  const byId = new CreativeInventoryModel({ tabs, initialTab: 'search' });
  assert.equal(byId.tabIndex, 1);
  const byIndex = new CreativeInventoryModel({ tabs, initialTab: 1 });
  assert.equal(byIndex.tabIndex, 1);
  const bad = new CreativeInventoryModel({ tabs, initialTab: 'nope' });
  assert.equal(bad.tabIndex, 0);
});

test('search is case-insensitive and ranks prefix matches first', () => {
  const model = new CreativeInventoryModel({ tabs, initialTab: 'search' });
  assert.equal(model.setQuery('DIAMOND'), true);
  assert.equal(model.query, 'DIAMOND', 'the model keeps the user text for display');
  assert.equal(model.itemCount, 3);
  assert.equal(model.items[0].id, 'minecraft:diamond', 'path prefix match comes first');
  assert.equal(model.items[1].id, 'minecraft:diamond_pickaxe');
  assert.equal(model.items[2].id, 'mymod:shiny_diamond_ore', 'substring-only match comes last');
  assert.equal(model.page, 0);
});

test('search also matches the humanized name', () => {
  const model = new CreativeInventoryModel({ tabs, initialTab: 'search' });
  model.setQuery('shiny');
  assert.equal(model.itemCount, 1);
  assert.equal(model.items[0].id, 'mymod:shiny_diamond_ore');
  model.setQuery('oak planks');
  assert.equal(model.itemCount, 1);
  assert.equal(model.items[0].id, 'minecraft:oak_planks');
});

test('search matches the localized name through a Locale', () => {
  const locale = new Locale({ locale: 'zh_cn' });
  locale.add('minecraft', 'zh_cn', {
    'item.minecraft.diamond': '钻石',
    'item.minecraft.diamond_pickaxe': '钻石镐',
  });
  const model = new CreativeInventoryModel({ tabs, initialTab: 'search', locale });
  model.setQuery('钻石');
  assert.equal(model.itemCount, 2);
  assert.equal(model.items[0].id, 'minecraft:diamond');
  model.setQuery('镐');
  assert.equal(model.itemCount, 1);
  assert.equal(model.items[0].id, 'minecraft:diamond_pickaxe');
});

test('a query with no matches yields an empty page', () => {
  const model = new CreativeInventoryModel({ tabs, initialTab: 'search' });
  model.setQuery('definitely-not-an-item');
  assert.equal(model.itemCount, 0);
  assert.equal(model.maxPage, 0);
  assert.deepEqual(model.items, []);
  assert.equal(model.clearSearch(), true);
  assert.equal(model.itemCount, searchItems.length);
});

test('change events report the reason and the new state', () => {
  const model = new CreativeInventoryModel({ tabs });
  const events: CreativeChangeEvent[] = [];
  model.events.on('changed', (event) => events.push(event));
  model.setPage(1);
  model.setQuery('item_4');
  model.setTab('search');
  assert.equal(events.length, 3);
  assert.equal(events[0].reason, 'page');
  assert.equal(events[0].page, 1);
  assert.equal(events[1].reason, 'query');
  assert.equal(events[1].query, 'item_4');
  assert.equal(events[1].page, 0, 'a query resets the page');
  assert.equal(events[2].reason, 'tab');
  assert.equal(events[2].tabId, 'search');
});

test('tab icons fall back to the first item', () => {
  const explicit = new CreativeInventoryModel({
    tabs: [
      {
        id: 'a',
        title: 'A',
        icon: 'minecraft:crafting_table',
        items: ['minecraft:stone'],
      },
    ],
  });
  assert.equal(explicit.iconFor(explicit.tabs[0])?.id, 'minecraft:crafting_table');
  const fallback = new CreativeInventoryModel({ tabs });
  assert.equal(fallback.iconFor(fallback.tabs[0])?.id, 'minecraft:item_0');
});

test('catalogue entries are normalised to single units and invalid entries dropped', () => {
  const model = new CreativeInventoryModel({
    tabs: [
      {
        id: 'odd',
        title: 'Odd',
        items: [
          { id: 'minecraft:diamond', count: 12 },
          '' as unknown as CreativeItem,
          'minecraft:stick',
        ],
      },
    ],
  });
  assert.equal(model.itemCount, 2);
  assert.deepEqual(model.filteredItems[0], { id: 'minecraft:diamond', count: 1 });
});

test('an empty tab list is a valid empty model', () => {
  const model = new CreativeInventoryModel({ tabs: [] });
  assert.equal(model.tab, undefined);
  assert.equal(model.maxPage, 0);
  assert.deepEqual(model.items, []);
  assert.equal(model.setTab(0), false);
  assert.equal(model.itemCount, 0);
});

test('a disposed model rejects further changes', () => {
  const model = new CreativeInventoryModel({ tabs });
  model.dispose();
  assert.throws(() => model.setQuery('x'), /disposed/);
  assert.throws(() => model.setTab(1), /disposed/);
});
