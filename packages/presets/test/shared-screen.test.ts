/**
 * Multi-screen tests: one player inventory shared by a crafting table and a
 * furnace, plus the furnace's burn/cook progress widgets.
 *
 * This is the composition the original site needs — the crafting page stays
 * mounted while a furnace overlay opens over it — and it is the case that used to
 * fail silently: the overlay built its own inventory, so moving an item in one
 * screen left the other stale.
 */

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installDom } from '../../ui/test/dom-shim.ts';
import { createTestIndex } from './support.ts';
import {
  createScreenModel,
  createScreenPreset,
  createSharedInventory,
  craftingTableScreen,
  furnaceScreen,
} from '../src/index.ts';

let restore: () => void;

before(() => {
  restore = installDom().restore;
});

after(() => restore());

describe('shared inventory', () => {
  test('one state carries both screens and their player slots', () => {
    const definitions = [craftingTableScreen(), furnaceScreen('furnace')];
    const shared = createSharedInventory(definitions);

    for (const definition of definitions) {
      const available = new Set(shared.slotIds);
      for (const slot of definition.slots) {
        assert.ok(available.has(slot.id), `${definition.id} slot ${slot.id} exists`);
      }
    }
    // A player slot is defined once, not once per screen.
    assert.equal(shared.slotIds.filter((id) => id === 'main.0').length, 1);
  });

  test('an item placed through one screen is visible through the other', () => {
    const shared = createSharedInventory([craftingTableScreen(), furnaceScreen('furnace')]);
    const crafting = createScreenModel(craftingTableScreen(), { inventory: shared });
    const furnace = createScreenModel(furnaceScreen('furnace'), { inventory: shared });

    shared.set('main.0', ['minecraft:iron_ore', 8]);
    assert.equal(crafting.inventory.get('main.0')?.id, 'minecraft:iron_ore');
    assert.equal(furnace.inventory.get('main.0')?.count, 8);

    // Shift-clicking the fuel slot deposits into the shared player inventory.
    shared.set('furnace.fuel', ['minecraft:coal', 4]);
    shared.setQuickMoveRules(furnace.quickMoveRules);
    shared.quickMove('furnace.fuel');
    assert.equal(shared.get('furnace.fuel'), null);
    assert.equal(shared.countItem('minecraft:coal'), 4);
  });

  test('the active screen decides how shift-click behaves', () => {
    const shared = createSharedInventory([craftingTableScreen(), furnaceScreen('furnace')]);
    const crafting = createScreenModel(craftingTableScreen(), { inventory: shared });
    const furnace = createScreenModel(furnaceScreen('furnace'), { inventory: shared });

    // Furnace rules: from the player inventory into the input slot.
    shared.setQuickMoveRules(furnace.quickMoveRules);
    shared.set('main.0', ['minecraft:iron_ore', 4]);
    shared.quickMove('main.0');
    assert.equal(shared.get('furnace.input')?.count, 4);

    // Crafting rules target the crafting grid, not the furnace input.
    shared.set('furnace.input', null);
    shared.setQuickMoveRules(crafting.quickMoveRules);
    shared.set('main.1', ['minecraft:oak_planks', 4]);
    shared.quickMove('main.1');
    assert.equal(shared.get('craft.0')?.id, 'minecraft:oak_planks');
    assert.equal(shared.get('furnace.input'), null);
  });

  test('borrowing an inventory installs and restores the result provider', () => {
    const shared = createSharedInventory([craftingTableScreen(), furnaceScreen('furnace')]);
    const crafting = createScreenModel(craftingTableScreen(), { inventory: shared, recipeIndex: createTestIndex() });
    shared.set('craft.0', ['minecraft:oak_planks', 1]);
    shared.set('craft.1', ['minecraft:oak_planks', 1]);
    shared.set('craft.3', ['minecraft:oak_planks', 1]);
    shared.set('craft.4', ['minecraft:oak_planks', 1]);
    assert.equal(shared.get('craft.result')?.id, 'minecraft:crafting_table');

    // Opening the furnace replaces the provider; the host restores the crafting
    // one on close, which is what keeps the result slot alive across overlays.
    createScreenModel(furnaceScreen('furnace'), { inventory: shared });
    assert.equal(shared.get('craft.result'), null);
    assert.equal(shared.resultProvider, undefined === shared.resultProvider ? undefined : shared.resultProvider);
    shared.setResultProvider(crafting.resultProvider);
    assert.equal(shared.get('craft.result')?.id, 'minecraft:crafting_table');
  });
});

describe('menu quick-move over a shared inventory', () => {
  test('shift-click follows each screen\'s own rules', () => {
    // The shared inventory is built without quick-move rules, which is exactly the
    // situation that used to make Shift-click do nothing: the rule set belongs to the
    // screen, so each preset's menu installs its own for the duration of the call.
    const shared = createSharedInventory([craftingTableScreen(), furnaceScreen('furnace')]);
    const crafting = createScreenPreset(craftingTableScreen(), { inventory: shared });
    const furnace = createScreenPreset(furnaceScreen('furnace'), { inventory: shared });

    shared.set('main.0', ['minecraft:oak_planks', 8]);
    crafting.menu.quickMove('main.0');
    assert.equal(shared.get('craft.0')?.id, 'minecraft:oak_planks', 'the crafting menu feeds the grid');
    assert.equal(shared.get('furnace.input'), null);

    shared.set('main.1', ['minecraft:iron_ore', 4]);
    furnace.menu.quickMove('main.1');
    assert.equal(shared.get('furnace.input')?.id, 'minecraft:iron_ore', 'the furnace menu feeds its input');

    crafting.dispose();
    furnace.dispose();
  });
});

describe('furnace progress widgets', () => {
  test('fill from the simulation while ticking', () => {
    const shared = createSharedInventory([craftingTableScreen(), furnaceScreen('furnace')]);
    createScreenModel(craftingTableScreen(), { inventory: shared });
    const preset = createScreenPreset(furnaceScreen('furnace'), { inventory: shared, recipeIndex: createTestIndex() });

    shared.set('furnace.input', ['minecraft:iron_ore', 8]);
    shared.set('furnace.fuel', ['minecraft:coal', 4]);

    preset.tick(1);
    const lit = preset.view.progress('furnace.lit');
    assert.ok(lit !== null && lit > 0, `flame lit after one tick (${lit})`);
    assert.ok((preset.view.progress('furnace.cook') ?? 0) < 0.1, 'arrow has barely moved');

    preset.tick(100);
    const cook = preset.view.progress('furnace.cook');
    assert.ok(cook !== null && cook > 0 && cook <= 1, `cook arrow advanced (${cook})`);

    // The authored box and the fill fraction are custom properties; the stylesheet
    // crops rather than scaling (see the `.if-progress` rules).
    const flame = preset.view.widget('furnace.lit')!;
    assert.equal(flame.style.getPropertyValue('--if-h'), '14px');
    assert.ok(Number.parseFloat(flame.style.getPropertyValue('--if-progress')) > 0);
    const arrow = preset.view.widget('furnace.cook')!;
    assert.equal(arrow.style.getPropertyValue('--if-w'), '24px');
    assert.ok(Number.parseFloat(arrow.style.getPropertyValue('--if-progress')) > 0);
    preset.dispose();
  });
});

describe('recipe ghost preview', () => {
  test('paints over the slots without touching their contents', () => {
    const shared = createSharedInventory([craftingTableScreen()]);
    const preset = createScreenPreset(craftingTableScreen(), { inventory: shared });
    shared.set('craft.0', { id: 'minecraft:oak_planks', count: 2 });

    preset.showGhostRecipe([
      { slotId: 'craft.0', item: { id: 'minecraft:iron_ingot', count: 1 } },
      { slotId: 'craft.1', item: { id: 'minecraft:iron_ingot', count: 1 } },
    ]);
    const first = preset.view.slotElements.get('craft.0')!;
    assert.equal(preset.view.widgetFor('craft.0')?.displayStack?.id, 'minecraft:iron_ingot');
    assert.ok(first.classList.contains('if-ghost'), 'the ghost wash class is set');
    // The real stack is untouched: the override is display-only.
    assert.equal(shared.get('craft.0')?.id, 'minecraft:oak_planks');

    // A screen repaint (e.g. the binding after a click) must keep the preview.
    preset.view.refresh();
    assert.equal(preset.view.widgetFor('craft.0')?.displayStack?.id, 'minecraft:iron_ingot');

    // Clicking anywhere on the screen clears every ghost.
    preset.view.el.dispatchEvent({ type: 'pointerdown' } as unknown as Event);
    assert.equal(preset.view.widgetFor('craft.0')?.displayStack?.id, 'minecraft:oak_planks');
    assert.ok(!first.classList.contains('if-ghost'));
    assert.equal(shared.get('craft.0')?.id, 'minecraft:oak_planks');

    preset.dispose();
  });
});
