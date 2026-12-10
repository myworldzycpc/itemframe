/**
 * Furnace-family simulation tests.
 *
 * These assert the timing rules that make a furnace *feel* vanilla: a coal must
 * smelt exactly eight items, a full output must pause cooking without wasting
 * fuel, and the last burn tick must not cook a ninth item. All of it runs in
 * Node because the simulation is DOM-free.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  COOK_TIMES,
  DEFAULT_FUEL_RESIDUE,
  FurnaceSimulation,
  createFuelLookup,
  createSmeltLookup,
  fuelLookupFrom,
  type SmeltLookup,
} from '../src/furnace.ts';
import { createTestIndex } from './support.ts';

const IRON: SmeltLookup = {
  recipeFor: (inputId) =>
    inputId === 'minecraft:iron_ore'
      ? { output: { id: 'minecraft:iron_ingot', count: 1 }, duration: 200, experience: 0.7 }
      : null,
};

/** Build a simulation with a coal fuel and the iron fixture. */
function createSim(overrides: Partial<ConstructorParameters<typeof FurnaceSimulation>[0]> = {}): FurnaceSimulation {
  return new FurnaceSimulation({ fuel: createFuelLookup(), smelt: IRON, ...overrides });
}

// --------------------------------------------------------------- fuel lookup

test('vanilla fuel table matches the documented burn times', () => {
  const fuel = createFuelLookup();
  assert.equal(fuel.burnTicks('minecraft:coal'), 1600);
  assert.equal(fuel.burnTicks('coal'), 1600, 'bare ids are namespaced with minecraft');
  assert.equal(fuel.burnTicks('minecraft:charcoal'), 1600);
  assert.equal(fuel.burnTicks('minecraft:lava_bucket'), 20000);
  assert.equal(fuel.burnTicks('minecraft:blaze_rod'), 2400);
  assert.equal(fuel.burnTicks('minecraft:stick'), 100);
  assert.equal(fuel.burnTicks('minecraft:dried_kelp_block'), 4001);
  assert.equal(fuel.burnTicks('minecraft:oak_planks'), 300);
  assert.equal(fuel.burnTicks('minecraft:oak_log'), 300);
  assert.equal(fuel.burnTicks('minecraft:cherry_log'), 300);
  assert.equal(fuel.burnTicks('minecraft:stripped_oak_wood'), 300);
  assert.equal(fuel.burnTicks('minecraft:wooden_pickaxe'), 200);
  assert.equal(fuel.burnTicks('minecraft:wooden_sword'), 200);
  assert.equal(fuel.burnTicks('minecraft:diamond'), 0);
  assert.equal(fuel.burnTicks('not a valid id'), 0);
  assert.equal(fuel.burnTicks(''), 0);
});

test('overrides win over the exact table, tags and heuristics', () => {
  const fuel = createFuelLookup({
    overrides: {
      'minecraft:coal': 100,
      'minecraft:stick': 0,
      'mymod:magic_log': 9000,
    },
    tagMembers: { '#mymod:fuels': ['mymod:magic_log', 'mymod:ember'] },
  });
  assert.equal(fuel.burnTicks('minecraft:coal'), 100);
  assert.equal(fuel.burnTicks('minecraft:stick'), 0, 'an override can disable a fuel');
  assert.equal(fuel.burnTicks('mymod:magic_log'), 9000);
});

test('custom tag membership feeds the coals and logs_that_burn rules', () => {
  const fuel = createFuelLookup({
    tagMembers: new Map([
      ['minecraft:coals', ['mymod:ember']],
      ['minecraft:logs_that_burn', ['mymod:rubber_log']],
    ]),
  });
  assert.equal(fuel.burnTicks('mymod:ember'), 1600);
  assert.equal(fuel.burnTicks('mymod:rubber_log'), 300);
  // Untouched default tags still resolve.
  assert.equal(fuel.burnTicks('minecraft:coal'), 1600);
  assert.equal(fuel.burnTicks('minecraft:birch_log'), 300);
});

test('path heuristics cover pack items that ship no tags', () => {
  const fuel = createFuelLookup();
  assert.equal(fuel.burnTicks('mymod:rubber_planks'), 300);
  assert.equal(fuel.burnTicks('mymod:rubber_wood'), 300);
  assert.equal(fuel.burnTicks('mymod:wooden_hoe'), 200);
  assert.equal(fuel.burnTicks('mymod:stone_hoe'), 0);
});

test('fuelLookupFrom builds the smallest literal lookup', () => {
  const fuel = fuelLookupFrom({ coal: 10, 'mymod:peat': 40 });
  assert.equal(fuel.burnTicks('minecraft:coal'), 10);
  assert.equal(fuel.burnTicks('mymod:peat'), 40);
  assert.equal(fuel.burnTicks('minecraft:diamond'), 0);
});

// -------------------------------------------------------------- smelt lookup

test('createSmeltLookup maps cooking recipes and uses per-kind durations', () => {
  const index = createTestIndex();
  const lookup = createSmeltLookup(index);
  const iron = lookup.recipeFor('minecraft:iron_ore');
  assert.ok(iron, 'iron ore smelts');
  assert.equal(iron.output.id, 'minecraft:iron_ingot');
  assert.equal(iron.output.count, 1);
  assert.equal(iron.duration, COOK_TIMES.smelting);
  assert.equal(iron.experience, 0.7);
  assert.equal(lookup.recipeFor('minecraft:oak_log'), null);
  assert.equal(lookup.recipeFor('nonsense'), null);
});

test('createSmeltLookup honours kind and station filters and expands tags', () => {
  const index = createTestIndex();
  const blasting = createSmeltLookup(index, { kinds: ['blasting'] });
  assert.equal(blasting.recipeFor('minecraft:iron_ore')?.duration, COOK_TIMES.blasting);
  assert.equal(blasting.recipeFor('minecraft:porkchop'), null);

  const smoking = createSmeltLookup(index, { kinds: ['smoking'] });
  assert.equal(smoking.recipeFor('minecraft:porkchop')?.output.id, 'minecraft:cooked_porkchop');

  const campfire = createSmeltLookup(index, { kinds: ['campfire_cooking'] });
  assert.equal(campfire.recipeFor('minecraft:beef')?.duration, COOK_TIMES.campfire_cooking);

  const station = createSmeltLookup(index, { station: 'minecraft:blast_furnace' });
  assert.equal(station.recipeFor('minecraft:iron_ore')?.duration, COOK_TIMES.blasting);
  assert.equal(station.recipeFor('minecraft:porkchop'), null);

  // `#minecraft:ores` includes copper ore, so tag expansion registered it.
  assert.equal(createSmeltLookup(index).recipeFor('minecraft:copper_ore')?.output.id, 'minecraft:copper_ingot');
});

// ----------------------------------------------------------------- simulation

test('a 200-tick smelt completes exactly one item', () => {
  const sim = createSim();
  sim.input = { id: 'minecraft:iron_ore', count: 3 };
  sim.fuel = { id: 'minecraft:coal', count: 1 };
  sim.tick(200);
  assert.deepEqual(sim.output, { id: 'minecraft:iron_ingot', count: 1 });
  assert.equal(sim.cookProgress, 0);
  assert.equal(sim.cookTotal, 200);
  assert.equal(sim.input?.count, 2);
  assert.equal(sim.fuel, null, 'a single coal is consumed completely');
  assert.equal(Math.abs(sim.experience - 0.7) < 1e-9, true);
  assert.equal(sim.lit, true);
  assert.equal(sim.burnTime, 1401);
  assert.equal(sim.burnTotal, 1600);
});

test('one coal smelts exactly eight items and the dark tick does not cook', () => {
  const sim = createSim();
  sim.input = { id: 'minecraft:iron_ore', count: 8 };
  sim.fuel = { id: 'minecraft:coal', count: 1 };
  sim.tick(1600);
  assert.deepEqual(sim.output, { id: 'minecraft:iron_ingot', count: 8 });
  assert.equal(sim.input, null);
  assert.equal(sim.fuel, null);
  assert.equal(sim.burnTime, 1, 'the last flame unit is consumed on the next tick');
  assert.equal(sim.lit, true);
  assert.equal(sim.cookProgress, 0);
  sim.tick(1);
  assert.equal(sim.burnTime, 0);
  assert.equal(sim.lit, false);
  assert.equal(sim.cookProgress, 0);
});

test('fuel is consumed only while idle and an input exists', () => {
  const noInput = createSim();
  noInput.fuel = { id: 'minecraft:coal', count: 1 };
  noInput.tick(10);
  assert.equal(noInput.fuel?.count, 1);
  assert.equal(noInput.lit, false);
  assert.equal(noInput.burnTime, 0);

  const notFuel = createSim();
  notFuel.input = { id: 'minecraft:iron_ore', count: 1 };
  notFuel.fuel = { id: 'minecraft:dirt', count: 1 };
  notFuel.tick(10);
  assert.equal(notFuel.fuel?.count, 1);
  assert.equal(notFuel.lit, false);
});

test('the second coal ignites only after the first burn ends', () => {
  const sim = createSim();
  sim.input = { id: 'minecraft:iron_ore', count: 16 };
  sim.fuel = { id: 'minecraft:coal', count: 2 };
  sim.tick(1599);
  assert.equal(sim.output?.count, 7);
  assert.equal(sim.cookProgress, 199);
  assert.equal(sim.fuel?.count, 1, 'one of the two coals was consumed at ignition');
  assert.equal(sim.burnTime, 2);
  sim.tick(1);
  assert.equal(sim.output?.count, 8, 'the last burn tick completes the eighth smelt');
  assert.equal(sim.burnTime, 1);
  sim.tick(1);
  assert.equal(sim.fuel, null, 'both coals are consumed by ignition');
  assert.equal(sim.burnTime, 1600, 'the second coal grants its full burn time');
  assert.equal(sim.cookProgress, 1);
});

test('output stacks onto a matching stack', () => {
  const sim = createSim();
  sim.output = { id: 'minecraft:iron_ingot', count: 5 };
  sim.input = { id: 'minecraft:iron_ore', count: 1 };
  sim.fuel = { id: 'minecraft:coal', count: 1 };
  sim.tick(200);
  assert.deepEqual(sim.output, { id: 'minecraft:iron_ingot', count: 6 });
});

test('a full output pauses cooking instead of wasting the result', () => {
  const sim = createSim();
  sim.output = { id: 'minecraft:iron_ingot', count: 64 };
  sim.input = { id: 'minecraft:iron_ore', count: 1 };
  sim.fuel = { id: 'minecraft:coal', count: 1 };
  sim.tick(100);
  assert.equal(sim.cookProgress, 0, 'no progress is accumulated into a full slot');
  assert.deepEqual(sim.output, { id: 'minecraft:iron_ingot', count: 64 });
  assert.equal(sim.lit, true, 'the fuel keeps burning');
  assert.equal(sim.burnTime, 1501);
});

test('a different item in the output pauses cooking', () => {
  const sim = createSim();
  sim.output = { id: 'minecraft:stone', count: 1 };
  sim.input = { id: 'minecraft:iron_ore', count: 1 };
  sim.fuel = { id: 'minecraft:coal', count: 1 };
  sim.tick(100);
  assert.equal(sim.cookProgress, 0);
  assert.equal(sim.output?.id, 'minecraft:stone');
});

test('the burn continues after the last input item is gone', () => {
  const sim = createSim();
  sim.input = { id: 'minecraft:iron_ore', count: 1 };
  sim.fuel = { id: 'minecraft:coal', count: 2 };
  sim.tick(200);
  assert.equal(sim.input, null);
  assert.equal(sim.output?.count, 1);
  assert.equal(sim.lit, true);
  assert.equal(sim.burnTime, 1401);
  assert.equal(sim.fuel?.count, 1);
  sim.tick(1401);
  assert.equal(sim.lit, false);
  assert.equal(sim.burnTime, 0);
  assert.equal(sim.fuel?.count, 1, 'unused fuel stays in the slot');
  assert.equal(sim.output?.count, 1);
});

test('a lava bucket leaves an empty bucket as fuel residue', () => {
  const sim = createSim();
  sim.input = { id: 'minecraft:iron_ore', count: 1 };
  sim.fuel = { id: 'minecraft:lava_bucket', count: 1 };
  sim.tick(1);
  assert.deepEqual(sim.fuel, { id: 'minecraft:bucket', count: 1 });
  assert.equal(sim.burnTotal, 20000);
  assert.equal(DEFAULT_FUEL_RESIDUE['minecraft:lava_bucket'], 'minecraft:bucket');
});

test('fuel residue is configurable', () => {
  const sim = createSim({ fuelResidue: { 'minecraft:lava_bucket': null } });
  sim.input = { id: 'minecraft:iron_ore', count: 1 };
  sim.fuel = { id: 'minecraft:lava_bucket', count: 1 };
  sim.tick(1);
  assert.equal(sim.fuel, null);
});

test('canAccept and canSmelt expose the slot rules for hosts and UIs', () => {
  const sim = createSim();
  assert.equal(sim.canAccept({ id: 'minecraft:iron_ingot', count: 1 }), true);
  sim.output = { id: 'minecraft:iron_ingot', count: 63 };
  assert.equal(sim.canAccept({ id: 'minecraft:iron_ingot', count: 1 }), true);
  assert.equal(sim.canAccept({ id: 'minecraft:iron_ingot', count: 2 }), false);
  assert.equal(sim.canAccept({ id: 'minecraft:stone', count: 1 }), false);
  assert.equal(sim.canSmelt, false);
  sim.input = { id: 'minecraft:iron_ore', count: 1 };
  assert.equal(sim.canSmelt, true);
});

test('tick sanitises its argument and reset clears everything', () => {
  const sim = createSim();
  sim.input = { id: 'minecraft:iron_ore', count: 1 };
  sim.fuel = { id: 'minecraft:coal', count: 1 };
  sim.tick(-5);
  sim.tick(Number.NaN);
  sim.tick(0);
  assert.equal(sim.burnTime, 0);
  assert.equal(sim.fuel?.count, 1);
  sim.tick(200);
  sim.reset();
  assert.equal(sim.input, null);
  assert.equal(sim.fuel, null);
  assert.equal(sim.output, null);
  assert.equal(sim.experience, 0);
  assert.equal(sim.cookProgress, 0);
  assert.equal(sim.cookTotal, 0);
  assert.equal(sim.burnTime, 0);
  assert.equal(sim.burnTotal, 0);
});

test('a malformed construction is rejected loudly', () => {
  assert.throws(
    () => new FurnaceSimulation({} as ConstructorParameters<typeof FurnaceSimulation>[0]),
    /fuel and a smelt lookup/,
  );
});
