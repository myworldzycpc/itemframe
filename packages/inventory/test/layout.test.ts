import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  armorSlots,
  craftingGrid,
  furnaceIo,
  furnaceSlots,
  grid,
  hotbar,
  offhandSlot,
  playerInventory,
  playerInventoryWithHotbar,
  resultSlot,
  slot,
} from '../src/index.ts';

/** Vanilla GUI frame; every layout coordinate must stay inside it. */
const GUI_WIDTH = 176;
const GUI_HEIGHT = 166;

describe('slot and grid helpers', () => {
  it('builds a slot from both signatures', () => {
    assert.deepEqual(slot('a', 1, 2, { container: 'chest' }), { id: 'a', x: 1, y: 2, container: 'chest' });
    assert.deepEqual(slot({ id: 'b', x: 3, y: 4, readOnly: true }), { id: 'b', x: 3, y: 4, readOnly: true });
  });

  it('builds a row-major grid with configurable spacing', () => {
    const slots = grid({ rows: 2, cols: 3, origin: { x: 10, y: 20 }, spacing: 20, idPrefix: 'g.', container: 'chest' });
    assert.equal(slots.length, 6);
    assert.deepEqual(slots[0], { id: 'g.0', x: 10, y: 20, container: 'chest' });
    assert.deepEqual(slots[2], { id: 'g.2', x: 50, y: 20, container: 'chest' });
    assert.deepEqual(slots[3], { id: 'g.3', x: 10, y: 40, container: 'chest' });
  });

  it('supports per-axis spacing', () => {
    const slots = grid({ rows: 2, cols: 2, spacing: { x: 20, y: 30 } });
    assert.deepEqual(slots[3], { id: '3', x: 20, y: 30 });
  });
});

describe('player inventory layout', () => {
  it('matches the vanilla 3×9 main grid', () => {
    const slots = playerInventory();
    assert.equal(slots.length, 27);
    assert.deepEqual(slots[0], {
      id: 'main.0',
      x: 8,
      y: 84,
      container: 'player',
      role: 'player-inventory',
      group: 'main',
    });
    assert.deepEqual(slots[26], { ...slots[0], id: 'main.26', x: 152, y: 120 });
    assert.equal(slots[9].x, 8);
    assert.equal(slots[9].y, 102);
  });

  it('accepts a custom origin', () => {
    const slots = playerInventory({ origin: { x: 0, y: 0 } });
    assert.deepEqual(slots[0], { ...slots[0], x: 0, y: 0 });
  });

  it('adds the hotbar row at the vanilla position', () => {
    const slots = playerInventoryWithHotbar();
    assert.equal(slots.length, 36);
    const hotbarStart = slots[27];
    assert.equal(hotbarStart.id, 'hotbar.0');
    assert.equal(hotbarStart.x, 8);
    assert.equal(hotbarStart.y, 142);
    assert.equal(slots[35].id, 'hotbar.8');
    assert.equal(slots[35].x, 152);
  });

  it('places the hotbar relative to a custom main origin', () => {
    const slots = playerInventoryWithHotbar({ origin: { x: 4, y: 20 } });
    assert.equal(slots[0].x, 4);
    assert.equal(slots[0].y, 20);
    assert.equal(slots[27].x, 4);
    assert.equal(slots[27].y, 78);
  });

  it('builds a standalone hotbar', () => {
    const slots = hotbar();
    assert.equal(slots.length, 9);
    assert.equal(slots[0].id, 'hotbar.0');
    assert.deepEqual([slots[8].x, slots[8].y], [152, 142]);
  });
});

describe('crafting layouts', () => {
  it('matches the vanilla 2×2 player crafting grid', () => {
    const slots = craftingGrid(2);
    assert.equal(slots.length, 4);
    assert.deepEqual(slots[0], { id: 'craft.0', x: 98, y: 18, container: 'craft', role: 'normal', group: 'crafting' });
    assert.deepEqual([slots[1].x, slots[1].y], [116, 18]);
    assert.deepEqual([slots[2].x, slots[2].y], [98, 36]);
    assert.deepEqual([slots[3].x, slots[3].y], [116, 36]);
  });

  it('matches the vanilla 3×3 crafting table grid', () => {
    const slots = craftingGrid(3);
    assert.equal(slots.length, 9);
    assert.deepEqual([slots[0].x, slots[0].y], [30, 17]);
    assert.deepEqual([slots[2].x, slots[2].y], [66, 17]);
    assert.deepEqual([slots[4].x, slots[4].y], [48, 35]);
    assert.deepEqual([slots[8].x, slots[8].y], [66, 53]);
  });

  it('builds a read-only result slot', () => {
    const output = resultSlot();
    assert.deepEqual(output, {
      id: 'craft.result',
      x: 154,
      y: 28,
      container: 'craft',
      role: 'result',
      readOnly: true,
    });
    const tableOutput = resultSlot({ origin: { x: 124, y: 35 } });
    assert.deepEqual([tableOutput.x, tableOutput.y], [124, 35]);
  });
});

describe('player side slots', () => {
  it('matches the vanilla armor column', () => {
    const slots = armorSlots();
    assert.equal(slots.length, 4);
    assert.deepEqual([slots[0].x, slots[0].y], [8, 8]);
    assert.deepEqual([slots[3].x, slots[3].y], [8, 62]);
    assert.equal(slots[0].role, 'armor');
    assert.equal(slots[0].container, 'player');
  });

  it('matches the vanilla offhand slot', () => {
    const offhand = offhandSlot();
    assert.equal(offhand.id, 'offhand');
    assert.deepEqual([offhand.x, offhand.y], [77, 62]);
    assert.equal(offhand.role, 'offhand');
  });
});

describe('furnace layout', () => {
  it('matches the vanilla furnace slots', () => {
    const slots = furnaceSlots();
    assert.deepEqual(slots.map((definition) => definition.id), ['furnace.input', 'furnace.fuel', 'furnace.output']);
    assert.deepEqual([slots[0].x, slots[0].y], [56, 17]);
    assert.deepEqual([slots[1].x, slots[1].y], [56, 53]);
    assert.deepEqual([slots[2].x, slots[2].y], [116, 35]);
    assert.deepEqual(
      slots.map((definition) => definition.role),
      ['input', 'fuel', 'output'],
    );
    assert.equal(slots[2].readOnly, true);
  });

  it('offsets furnace slots by the GUI origin', () => {
    const slots = furnaceIo({ origin: { x: 10, y: 20 } });
    assert.deepEqual(slots.map((definition) => definition.id), ['furnace.input', 'furnace.output']);
    assert.deepEqual([slots[0].x, slots[0].y], [66, 37]);
    assert.deepEqual([slots[1].x, slots[1].y], [126, 55]);
  });

  it('supports custom furnace id prefixes and containers', () => {
    const slots = furnaceSlots({ idPrefix: 'smelter.', container: 'smelter' });
    assert.deepEqual(slots.map((definition) => definition.id), ['smelter.input', 'smelter.fuel', 'smelter.output']);
    assert.equal(slots[0].container, 'smelter');
  });
});

describe('vanilla bounds', () => {
  it('keeps every standard layout inside the 176×166 GUI frame', () => {
    const layouts = [
      playerInventoryWithHotbar(),
      craftingGrid(2),
      craftingGrid(3),
      [resultSlot()],
      armorSlots(),
      [offhandSlot()],
      furnaceSlots(),
    ];
    for (const definitions of layouts) {
      for (const definition of definitions) {
        assert.ok(definition.x >= 0, `${definition.id} x >= 0`);
        assert.ok(definition.y >= 0, `${definition.id} y >= 0`);
        assert.ok(definition.x + 16 <= GUI_WIDTH, `${definition.id} fits horizontally`);
        assert.ok(definition.y + 16 <= GUI_HEIGHT, `${definition.id} fits vertically`);
      }
    }
  });
});
