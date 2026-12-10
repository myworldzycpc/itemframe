/**
 * Screen preset tests.
 *
 * The DOM-bound factories need a browser, so the *behaviour* is tested through
 * {@link createScreenModel}, which is the exact half a real preset uses: the
 * same InventoryState, the same result providers and the same furnace ticking.
 * These tests therefore check the composed screens structurally and
 * behaviourally without a DOM.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { InventoryState } from '@itemframe/inventory';
import type { ScreenDefinition } from '@itemframe/ui';

import { chestScreen, craftingTableScreen, furnaceScreen, playerInventoryScreen } from '../src/definitions.ts';
import {
  cookingKindsFor,
  createScreenModel,
  readCraftingGrid,
  readFurnaceIo,
  screenSlots,
} from '../src/screens.ts';
import { createTestIndex } from './support.ts';

const index = createTestIndex();

test('screenSlots maps placements to inventory definitions and drops coordinates', () => {
  const definition = playerInventoryScreen();
  const slots = screenSlots(definition);
  assert.equal(slots.length, definition.slots.length);
  assert.equal(slots.length, 46, '4 armor + 4 craft + result + offhand + 27 main + 9 hotbar');

  const armor = slots.find((slot) => slot.id === 'armor.0');
  assert.ok(armor);
  assert.deepEqual(armor, { id: 'armor.0', container: 'player', role: 'armor' });
  assert.equal((armor as unknown as { x?: number }).x, undefined, 'coordinates stay in the definition');

  const result = slots.find((slot) => slot.id === 'craft.result');
  assert.ok(result);
  assert.equal(result.readOnly, true);
});

test('readCraftingGrid reads definition flags for 2×2 and 3×3 screens', () => {
  assert.deepEqual(readCraftingGrid(playerInventoryScreen()), {
    width: 2,
    height: 2,
    slots: ['craft.0', 'craft.1', 'craft.2', 'craft.3'],
    result: 'craft.result',
  });
  assert.deepEqual(readCraftingGrid(craftingTableScreen()), {
    width: 3,
    height: 3,
    slots: ['craft.0', 'craft.1', 'craft.2', 'craft.3', 'craft.4', 'craft.5', 'craft.6', 'craft.7', 'craft.8'],
    result: 'craft.result',
  });
  assert.equal(readCraftingGrid(chestScreen()), null);
});

test('readCraftingGrid falls back to craft.N slot ids when flags are absent', () => {
  const definition: ScreenDefinition = {
    id: 'test:handmade_grid',
    slots: [
      { id: 'craft.2', x: 0, y: 0 },
      { id: 'craft.0', x: 18, y: 0 },
      { id: 'craft.3', x: 0, y: 18 },
      { id: 'craft.1', x: 18, y: 18 },
      { id: 'craft.result', x: 60, y: 9, role: 'result', readOnly: true },
    ],
  };
  const grid = readCraftingGrid(definition);
  assert.ok(grid);
  assert.equal(grid.width, 2);
  assert.equal(grid.height, 2);
  assert.deepEqual(grid.slots, ['craft.0', 'craft.1', 'craft.2', 'craft.3']);
});

test('readFurnaceIo reads flags and falls back to slot roles', () => {
  assert.deepEqual(readFurnaceIo(furnaceScreen('blast_furnace')), {
    input: 'furnace.input',
    fuel: 'furnace.fuel',
    output: 'furnace.output',
    kind: 'blast_furnace',
  });
  const handmade: ScreenDefinition = {
    id: 'test:furnace',
    slots: [
      { id: 'in', x: 0, y: 0, role: 'input' },
      { id: 'fuel', x: 0, y: 20, role: 'fuel' },
      { id: 'out', x: 40, y: 10, role: 'result', readOnly: true },
    ],
  };
  assert.deepEqual(readFurnaceIo(handmade), {
    input: 'in',
    fuel: 'fuel',
    output: 'out',
    kind: 'furnace',
  });
  assert.equal(readFurnaceIo(chestScreen()), null);
});

test('cookingKindsFor restricts each station to its own recipes', () => {
  assert.deepEqual(cookingKindsFor('furnace'), ['smelting']);
  assert.deepEqual(cookingKindsFor('blast_furnace'), ['blasting']);
  assert.deepEqual(cookingKindsFor('smoker'), ['smoking']);
  assert.equal(cookingKindsFor('mymod:arc_furnace').length, 4);
});

test('the player inventory model owns a proper 2×2 crafting screen', () => {
  const model = createScreenModel(playerInventoryScreen(), { recipeIndex: index });
  assert.equal(model.inventory.slotIds.length, 46);
  assert.deepEqual(model.inventory.hotbar, [
    'hotbar.0',
    'hotbar.1',
    'hotbar.2',
    'hotbar.3',
    'hotbar.4',
    'hotbar.5',
    'hotbar.6',
    'hotbar.7',
    'hotbar.8',
  ]);
  assert.equal(model.inventory.offhand, 'offhand');
  assert.ok(model.inventory.getContainer('craft')?.includes('craft.0'));
  assert.equal(model.furnace, undefined);
  assert.equal(model.tick(5), false, 'a static screen has no time-driven state');
  model.dispose();
  assert.equal(model.inventory.isDisposed, true);
});

test('2×2 crafting resolves shapeless recipes and consumes the grid', () => {
  const model = createScreenModel(playerInventoryScreen(), { recipeIndex: index });
  model.inventory.set('craft.0', ['minecraft:oak_log', 1]);
  assert.deepEqual(model.inventory.get('craft.result'), {
    id: 'minecraft:oak_planks',
    count: 4,
  });
  model.inventory.click('craft.result');
  assert.deepEqual(model.inventory.held, { id: 'minecraft:oak_planks', count: 4 });
  assert.equal(model.inventory.get('craft.0'), null);
  assert.equal(model.inventory.get('craft.result'), null);
  model.dispose();
});

test('3×3 crafting resolves shaped recipes', () => {
  const model = createScreenModel(craftingTableScreen(), { recipeIndex: index });
  model.inventory.set('craft.0', ['minecraft:oak_planks', 1]);
  model.inventory.set('craft.1', ['minecraft:oak_planks', 1]);
  model.inventory.set('craft.3', ['minecraft:oak_planks', 1]);
  model.inventory.set('craft.4', ['minecraft:oak_planks', 1]);
  assert.deepEqual(model.inventory.get('craft.result'), {
    id: 'minecraft:crafting_table',
    count: 1,
  });
  model.inventory.click('craft.result');
  assert.equal(model.inventory.held?.id, 'minecraft:crafting_table');
  assert.equal(model.inventory.get('craft.0'), null);
  assert.equal(model.inventory.get('craft.1'), null);
  assert.equal(model.inventory.get('craft.3'), null);
  assert.equal(model.inventory.get('craft.4'), null);
  model.dispose();
});

test('vertical shaped recipes match in a 3×3 grid and non-matches stay empty', () => {
  const model = createScreenModel(craftingTableScreen(), { recipeIndex: index });
  model.inventory.set('craft.0', ['minecraft:oak_planks', 1]);
  model.inventory.set('craft.3', ['minecraft:oak_planks', 1]);
  assert.equal(model.inventory.get('craft.result')?.id, 'minecraft:stick');
  model.inventory.set('craft.3', null);
  assert.equal(model.inventory.get('craft.result'), null);
  model.dispose();
});

test('without a recipe index the crafting result stays empty', () => {
  const model = createScreenModel(craftingTableScreen());
  model.inventory.set('craft.0', ['minecraft:oak_planks', 1]);
  model.inventory.set('craft.1', ['minecraft:oak_planks', 1]);
  model.inventory.set('craft.3', ['minecraft:oak_planks', 1]);
  model.inventory.set('craft.4', ['minecraft:oak_planks', 1]);
  assert.equal(model.inventory.get('craft.result'), null);
  model.dispose();
});

test('initial items can seed a freshly built inventory', () => {
  const model = createScreenModel(playerInventoryScreen(), {
    recipeIndex: index,
    items: { 'main.0': ['minecraft:iron_ingot', 5] },
  });
  assert.deepEqual(model.inventory.get('main.0'), { id: 'minecraft:iron_ingot', count: 5 });
  model.dispose();
});

test('hotbar and offhand swaps work on the preset inventory', () => {
  const model = createScreenModel(playerInventoryScreen());
  model.inventory.set('main.0', ['minecraft:stone', 2]);
  model.inventory.swapWithHotbar('main.0', 4);
  assert.equal(model.inventory.get('main.0'), null);
  assert.deepEqual(model.inventory.get('hotbar.4'), { id: 'minecraft:stone', count: 2 });
  model.inventory.set('main.1', ['minecraft:diamond', 1]);
  model.inventory.swapOffhand('main.1');
  assert.equal(model.inventory.get('main.1'), null);
  assert.equal(model.inventory.get('offhand')?.id, 'minecraft:diamond');
  model.dispose();
});

test('the furnace model smelts on tick and reports changes', () => {
  const model = createScreenModel(furnaceScreen('furnace'), { recipeIndex: index });
  assert.ok(model.furnace);
  assert.equal(model.tick(1), false, 'an empty furnace has nothing to advance');

  model.inventory.set('furnace.input', ['minecraft:iron_ore', 3]);
  model.inventory.set('furnace.fuel', ['minecraft:coal', 1]);
  assert.equal(model.tick(200), true);
  assert.deepEqual(model.inventory.get('furnace.output'), {
    id: 'minecraft:iron_ingot',
    count: 1,
  });
  assert.equal(model.inventory.get('furnace.input')?.count, 2);
  assert.equal(model.inventory.get('furnace.fuel'), null, 'the coal is consumed');
  assert.equal(model.furnace.lit, true);
  assert.equal(model.furnace.burnTime, 1401);
  assert.equal(Math.abs(model.furnace.experience - 0.7) < 1e-9, true);

  // Taking the virtual result clears the simulation's output stack.
  model.inventory.click('furnace.output');
  assert.deepEqual(model.inventory.held, { id: 'minecraft:iron_ingot', count: 1 });
  assert.equal(model.inventory.get('furnace.output'), null);
  assert.equal(model.furnace.output, null);
  model.dispose();
  assert.equal(model.inventory.isDisposed, true);
});

test('the blast furnace only consumes blasting recipes (100 ticks)', () => {
  const model = createScreenModel(furnaceScreen('blast_furnace'), { recipeIndex: index });
  model.inventory.set('furnace.input', ['minecraft:iron_ore', 1]);
  model.inventory.set('furnace.fuel', ['minecraft:coal', 1]);
  model.tick(100);
  assert.equal(model.inventory.get('furnace.output')?.id, 'minecraft:iron_ingot');
  model.dispose();
});

test('the smoker only consumes smoking recipes', () => {
  const model = createScreenModel(furnaceScreen('smoker'), { recipeIndex: index });
  model.inventory.set('furnace.input', ['minecraft:porkchop', 1]);
  model.inventory.set('furnace.fuel', ['minecraft:coal', 1]);
  model.tick(100);
  assert.deepEqual(model.inventory.get('furnace.output'), {
    id: 'minecraft:cooked_porkchop',
    count: 1,
  });
  model.dispose();
});

test('a plain furnace does not accept smoker recipes', () => {
  const model = createScreenModel(furnaceScreen('furnace'), { recipeIndex: index });
  model.inventory.set('furnace.input', ['minecraft:porkchop', 1]);
  model.inventory.set('furnace.fuel', ['minecraft:coal', 1]);
  model.tick(200);
  assert.equal(model.inventory.get('furnace.output'), null);
  model.dispose();
});

test('a host-supplied inventory is used as-is for a static screen', () => {
  const custom = new InventoryState({ slots: [{ id: 'main.0', role: 'normal' }] });
  const model = createScreenModel(chestScreen(), { inventory: custom });
  assert.equal(model.inventory, custom);
  assert.equal(model.tick(10), false);
  model.dispose();
  assert.equal(custom.isDisposed, false, 'the model does not dispose a host-owned inventory');
});

test('engine screens reject an inventory that lacks their slots', () => {
  const custom = new InventoryState({ slots: [{ id: 'main.0', role: 'normal' }] });
  assert.throws(
    () => createScreenModel(craftingTableScreen(), { inventory: custom }),
    /missing .* slot/,
  );
  assert.throws(
    () => createScreenModel(furnaceScreen('furnace'), { inventory: custom }),
    /missing .* slot/,
  );
});

test('an engine can attach to a matching inventory instead of rebuilding it', () => {
  // The "one player inventory, many screens" case: take the inventory a crafting
  // table built, then hand it to a second crafting table. Stacks must not move.
  const first = createScreenModel(craftingTableScreen());
  first.inventory.set('craft.0', ['minecraft:oak_planks', 4]);
  first.inventory.set('craft.1', ['minecraft:oak_planks', 4]);

  const second = createScreenModel(craftingTableScreen(), { inventory: first.inventory });
  assert.equal(second.inventory, first.inventory);
  assert.equal(second.inventory.get('craft.0')?.count, 4);
  // The second screen installed its own provider on the shared inventory.
  assert.ok(second.inventory.resultProvider, 'expected a result provider');
  first.dispose();
  second.dispose();
});
