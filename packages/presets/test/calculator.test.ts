/**
 * Crafting calculator tests.
 *
 * The calculator is the only preset model that depends on the planner, so these
 * tests double as the integration check between `@itemframe/presets` and the
 * `@itemframe/recipes` planner: target list + stock → plan, summary and rows.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CalculatorModel,
  type CalculatorChangeEvent,
  type CalculatorRow,
} from '../src/calculator.ts';
import { createTestIndex } from './support.ts';

const index = createTestIndex();

/** Rows of one kind, in order. */
function rowsOfKind(rows: readonly CalculatorRow[], kind: CalculatorRow['kind']): CalculatorRow[] {
  return rows.filter((row) => row.kind === kind);
}

test('the constructor accepts string and object targets and merges duplicates', () => {
  const calc = new CalculatorModel({
    index,
    targets: ['minecraft:stick', { id: 'minecraft:stick', count: 3 }],
    stock: { 'minecraft:oak_planks': 4 },
  });
  assert.equal(calc.targets.length, 1);
  assert.equal(calc.targets[0].id, 'minecraft:stick');
  assert.equal(calc.targets[0].count, 4);
  assert.equal(calc.stock.get('minecraft:oak_planks'), 4);
  assert.equal(calc.hasPlan, false);
  assert.equal(calc.summary, null);
});

test('stock normalisation keeps infinite and drops empty entries', () => {
  const calc = new CalculatorModel({
    index,
    stock: {
      'minecraft:oak_log': 'infinite',
      'minecraft:oak_planks': 0,
      'minecraft:stick': -3,
      'minecraft:iron_ingot': 7.9,
    },
  });
  assert.equal(calc.stock.get('minecraft:oak_log'), 'infinite');
  assert.equal(calc.stock.has('minecraft:oak_planks'), false);
  assert.equal(calc.stock.has('minecraft:stick'), false);
  assert.equal(calc.stock.get('minecraft:iron_ingot'), 7);
});

test('target edits merge, update and remove in place', () => {
  const calc = new CalculatorModel({ index });
  assert.equal(calc.add('minecraft:stick', 4), calc, 'add is chainable');
  assert.equal(calc.targets[0].count, 4);
  calc.add('minecraft:stick', 2);
  assert.equal(calc.targets[0].count, 6);
  calc.add('minecraft:crafting_table');
  assert.equal(calc.targets.length, 2);
  assert.equal(calc.targets[1].count, 1);
  assert.equal(calc.setCount('minecraft:stick', 2), true);
  assert.equal(calc.targets[0].count, 2);
  assert.equal(calc.setCount('minecraft:stick', 2), false, 'unchanged counts are a no-op');
  assert.equal(calc.setCount('minecraft:stick', 0), true);
  assert.equal(calc.targets.length, 1);
  assert.equal(calc.remove('minecraft:crafting_table'), true);
  assert.equal(calc.remove('minecraft:crafting_table'), false);
  assert.equal(calc.targets.length, 0);
});

test('setCount on a missing target creates it', () => {
  const calc = new CalculatorModel({ index });
  assert.equal(calc.setCount('minecraft:stick', 3), true);
  assert.equal(calc.targets[0].count, 3);
  assert.equal(calc.setTargets(['minecraft:crafting_table']), undefined);
  assert.equal(calc.targets[0].id, 'minecraft:crafting_table');
  calc.clearTargets();
  assert.equal(calc.targets.length, 0);
});

test('run produces a plan and a summary for a craft chain', () => {
  const calc = new CalculatorModel({ index, targets: [{ id: 'minecraft:stick', count: 8 }] });
  const plan = calc.run();
  assert.deepEqual(
    plan.steps.map((step) => step.recipe.id),
    ['minecraft:oak_planks', 'minecraft:stick'],
  );
  assert.equal(calc.hasPlan, true);
  const summary = calc.summary;
  assert.ok(summary);
  assert.equal(summary.steps, 2);
  assert.equal(summary.crafts, 3);
  assert.equal(summary.base, 1);
  assert.equal(summary.missing, 1);
  assert.equal(summary.leftovers, 0);
  assert.equal(summary.unresolved, 0);
  assert.equal(summary.baseItems.get('minecraft:oak_log'), 1);
  assert.equal(summary.missingByItem.get('minecraft:oak_log'), 1);
});

test('toRows flattens the plan into renderable rows', () => {
  const calc = new CalculatorModel({ index, targets: [{ id: 'minecraft:stick', count: 8 }] });
  calc.run();
  const rows = calc.toRows();
  assert.deepEqual(
    rows.map((row) => row.kind),
    ['step', 'step', 'base', 'missing'],
  );
  const steps = rowsOfKind(rows, 'step');
  assert.equal(steps[0].recipeId, 'minecraft:oak_planks');
  assert.equal(steps[0].crafts, 1);
  assert.equal(steps[0].id, 'minecraft:oak_planks');
  assert.deepEqual(steps[1].outputs, [{ id: 'minecraft:stick', count: 8 }]);
  assert.deepEqual(rowsOfKind(rows, 'base'), [{ kind: 'base', id: 'minecraft:oak_log', count: 1 }]);
  assert.deepEqual(rowsOfKind(rows, 'missing'), [
    { kind: 'missing', id: 'minecraft:oak_log', count: 1 },
  ]);
});

test('stock reduces the missing materials and can remove base demand entirely', () => {
  const calc = new CalculatorModel({
    index,
    targets: [{ id: 'minecraft:stick', count: 8 }],
    stock: { 'minecraft:oak_planks': 4 },
  });
  calc.run();
  assert.ok(calc.summary);
  assert.equal(calc.summary.steps, 1);
  assert.equal(calc.summary.base, 0);
  assert.equal(calc.summary.missing, 0);
  assert.deepEqual(rowsOfKind(calc.toRows(), 'base'), []);
  assert.deepEqual(rowsOfKind(calc.toRows(), 'missing'), []);
});

test('infinite stock resolves everything without materials', () => {
  const calc = new CalculatorModel({
    index,
    targets: [{ id: 'minecraft:crafting_table', count: 2 }],
    stock: { 'minecraft:oak_planks': 'infinite' },
  });
  calc.run();
  assert.ok(calc.summary);
  assert.equal(calc.summary.missing, 0);
  assert.equal(calc.summary.base, 0);
  assert.equal(calc.summary.steps, 1, 'planks come from stock, only the table is crafted');
});

test('unresolved targets become rows with a reason', () => {
  const calc = new CalculatorModel({ index, targets: ['minecraft:coal'] });
  calc.run();
  assert.ok(calc.summary);
  assert.equal(calc.summary.unresolved, 1);
  const plan = calc.plan;
  assert.ok(plan);
  assert.equal(plan.unresolved[0].id, 'minecraft:coal');
  assert.equal(plan.unresolved[0].reason, 'no-recipe');
  const unresolved = rowsOfKind(calc.toRows(), 'unresolved');
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].reason, 'no-recipe');
  assert.deepEqual(rowsOfKind(calc.toRows(), 'missing'), [
    { kind: 'missing', id: 'minecraft:coal', count: 1 },
  ]);
});

test('chooseRecipe can opt a craftable item out of the plan', () => {
  const calc = new CalculatorModel({
    index,
    targets: ['minecraft:stick'],
    chooseRecipe: () => null,
  });
  calc.run();
  const plan = calc.plan;
  assert.ok(plan);
  assert.equal(plan.steps.length, 0);
  assert.equal(plan.base.get('minecraft:stick'), 1);
  assert.equal(plan.missing.get('minecraft:stick'), 1);
});

test('editing targets or stock invalidates the previous plan', () => {
  const calc = new CalculatorModel({ index, targets: ['minecraft:stick'] });
  calc.run();
  assert.equal(calc.hasPlan, true);
  calc.add('minecraft:crafting_table');
  assert.equal(calc.hasPlan, false);
  assert.equal(calc.summary, null);
  assert.deepEqual(calc.toRows(), []);
  calc.run();
  assert.equal(calc.hasPlan, true);
  calc.setStock('minecraft:oak_planks', 8);
  assert.equal(calc.hasPlan, false);
  calc.run();
  assert.equal(calc.hasPlan, true);
});

test('stock setters report changes', () => {
  const calc = new CalculatorModel({ index });
  assert.equal(calc.setStock('minecraft:oak_log', 2), true);
  assert.equal(calc.setStock('minecraft:oak_log', 2), false);
  assert.equal(calc.setStock('minecraft:oak_log', 'infinite'), true);
  assert.equal(calc.stock.get('minecraft:oak_log'), 'infinite');
  assert.equal(calc.removeStock('minecraft:oak_log'), true);
  assert.equal(calc.removeStock('minecraft:oak_log'), false);
  calc.setStock('minecraft:stick', 1);
  calc.clearStock();
  assert.equal(calc.stock.size, 0);
});

test('change events carry the reason, targets and plan availability', () => {
  const calc = new CalculatorModel({ index });
  const events: CalculatorChangeEvent[] = [];
  calc.events.on('changed', (event) => events.push(event));
  calc.add('minecraft:stick');
  calc.setStock('minecraft:oak_planks', 2);
  calc.run();
  calc.reset();
  assert.deepEqual(
    events.map((event) => event.reason),
    ['target', 'stock', 'run', 'reset'],
  );
  assert.equal(events[0].hasPlan, false);
  assert.equal(events[2].hasPlan, true);
  assert.equal(events[3].hasPlan, false);
  assert.deepEqual(events[0].targets, [{ id: 'minecraft:stick', count: 1 }]);
});

test('reset clears everything and dispose seals the model', () => {
  const calc = new CalculatorModel({ index, targets: ['minecraft:stick'], stock: { 'minecraft:oak_log': 1 } });
  calc.run();
  calc.reset();
  assert.equal(calc.targets.length, 0);
  assert.equal(calc.stock.size, 0);
  assert.equal(calc.plan, null);
  calc.dispose();
  assert.throws(() => calc.add('minecraft:stick'), /disposed/);
  assert.throws(() => calc.run(), /disposed/);
});

test('the constructor validates its inputs and rejects malformed ids', () => {
  assert.throws(
    () => new CalculatorModel({} as unknown as ConstructorParameters<typeof CalculatorModel>[0]),
    /recipe index/,
  );
  const calc = new CalculatorModel({ index });
  assert.throws(() => calc.add('not a valid id'), /Invalid/);
});
