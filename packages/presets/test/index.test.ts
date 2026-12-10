/**
 * Public API smoke test.
 *
 * Every documented export should be reachable from the package entry point, and
 * importing it must not touch the DOM — this file is the guard against a barrel
 * export that accidentally drags a browser global into a Node consumer.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as presets from '../src/index.ts';
import { createTestIndex } from './support.ts';

test('the entry point exports every documented module', () => {
  for (const name of [
    'createFuelLookup',
    'createSmeltLookup',
    'FurnaceSimulation',
    'CreativeInventoryModel',
    'RecipeBookModel',
    'CalculatorModel',
    'createScreenModel',
    'createScreenPreset',
    'createPlayerInventoryPreset',
    'createCraftingTablePreset',
    'createFurnacePreset',
    'playerInventoryScreen',
    'craftingTableScreen',
    'furnaceScreen',
    'builtinScreens',
  ] as const) {
    assert.equal(typeof presets[name], 'function', `${name} should be exported`);
  }
});

test('the vanilla definitions are exported as a 16-screen registry', () => {
  const screens = presets.builtinScreens();
  assert.equal(screens.length, 16);
  assert.equal(presets.GUI_W, 176);
  assert.equal(presets.GUI_H, 166);
  assert.equal(presets.MAIN_SLOT_IDS.length, 27);
  assert.equal(presets.HOTBAR_SLOT_IDS.length, 9);
  assert.equal(presets.ARMOR_SLOT_IDS.length, 4);
});

test('the exported models compose without a DOM', () => {
  const index = createTestIndex();

  const furnace = presets.createScreenModel(presets.furnaceScreen('furnace'), { recipeIndex: index });
  assert.ok(furnace.furnace);
  assert.equal(furnace.inventory.slotIds.length, 39, '3 furnace slots + 36 player slots');
  furnace.dispose();

  const book = new presets.RecipeBookModel({ index });
  assert.ok(book.categories.length > 0);
  const calc = new presets.CalculatorModel({ index, targets: ['minecraft:stick'] });
  calc.run();
  assert.equal(calc.summary?.steps, 2);

  const creative = new presets.CreativeInventoryModel({
    tabs: [{ id: 'misc', title: 'Misc', items: ['minecraft:stick', 'minecraft:diamond'] }],
  });
  assert.equal(creative.items.length, 2);
  assert.equal(presets.CREATIVE_PAGE_SIZE, 45);
});
