import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildIndex,
  customRecipe,
  woodIndex,
  woodRecipes,
  WOOD_TAGS,
} from './fixtures.ts';
import { formatPlan, planCrafting, planTotals } from '../src/index.ts';

const PICKAXE = 'minecraft:wooden_pickaxe';
const STICK = 'minecraft:stick';
const PLANKS = 'minecraft:oak_planks';
const LOG = 'minecraft:oak_log';

function stepIds(plan: { steps: readonly { recipe: { id: string } }[] }): string[] {
  return plan.steps.map((step) => step.recipe.id);
}

describe('planCrafting: base materials and ordering', () => {
  const index = woodIndex();
  const plan = planCrafting(index, { targets: [{ id: PICKAXE, count: 1 }] });

  it('orders steps topologically (planks → sticks → pickaxe)', () => {
    assert.deepEqual(stepIds(plan), [PLANKS, STICK, PICKAXE]);
    assert.equal(plan.steps[0].crafts, 2);
    assert.equal(plan.steps[1].crafts, 1);
    assert.equal(plan.steps[2].crafts, 1);
  });

  it('aggregates inputs and outputs per step', () => {
    assert.deepEqual(plan.steps[0].inputs, [{ id: LOG, count: 2 }]);
    assert.deepEqual(plan.steps[0].outputs, [{ id: PLANKS, count: 8 }]);
    assert.deepEqual(plan.steps[2].inputs, [
      { id: PLANKS, count: 3 },
      { id: STICK, count: 2 },
    ]);
  });

  it('reports gross base, missing and leftovers', () => {
    assert.equal(plan.base.get(LOG), 2);
    assert.equal(plan.missing.get(LOG), 2);
    assert.equal(plan.stockUsed.size, 0);
    assert.equal(plan.leftovers.get(PLANKS), 3);
    assert.equal(plan.leftovers.get(STICK), 2);
    assert.deepEqual(plan.unresolved, []);
    assert.deepEqual(plan.warnings, []);
  });

  it('is deterministic and idempotent', () => {
    const again = planCrafting(index, { targets: [{ id: PICKAXE, count: 1 }] });
    assert.deepEqual(again, plan);
    assert.equal(JSON.stringify(again), JSON.stringify(plan));
  });

  it('merges duplicate targets and ignores their input order', () => {
    const merged = planCrafting(index, {
      targets: [
        { id: STICK, count: 2 },
        { id: STICK, count: 1 },
      ],
    });
    const single = planCrafting(index, { targets: [{ id: STICK, count: 3 }] });
    assert.deepEqual(merged, single);
    assert.equal(single.leftovers.get(STICK), 1);
  });
});

describe('planCrafting: stock', () => {
  const index = woodIndex();

  it('consumes finite stock before crafting intermediates', () => {
    const plan = planCrafting(index, {
      targets: [{ id: PICKAXE, count: 1 }],
      stock: new Map([[PLANKS, 5]]),
    });
    assert.deepEqual(stepIds(plan), [STICK, PICKAXE]);
    assert.equal(plan.base.size, 0);
    assert.equal(plan.missing.size, 0);
    assert.equal(plan.stockUsed.get(PLANKS), 5);
    assert.equal(plan.leftovers.get(STICK), 2);
  });

  it('treats infinite stock as an unlimited source', () => {
    const plan = planCrafting(index, {
      targets: [{ id: PICKAXE, count: 1 }],
      stock: new Map([[LOG, 'infinite']]),
    });
    assert.equal(plan.base.size, 0);
    assert.equal(plan.missing.size, 0);
    assert.equal(plan.stockUsed.get(LOG), 2);
    assert.equal(stepIds(plan).length, 3);
  });

  it('produces an empty plan when the target is already owned', () => {
    const plan = planCrafting(index, {
      targets: [{ id: STICK, count: 3 }],
      stock: { [STICK]: 3 },
    });
    assert.deepEqual(plan.steps, []);
    assert.equal(plan.stockUsed.get(STICK), 3);
    assert.equal(plan.leftovers.size, 0);
  });
});

describe('planCrafting: leftovers reuse', () => {
  const index = woodIndex();
  const targets = [
    { id: STICK, count: 1 },
    { id: PICKAXE, count: 1 },
  ];

  it('reuses over-production by default', () => {
    const plan = planCrafting(index, { targets });
    assert.equal(plan.steps.find((step) => step.recipe.id === PLANKS)?.crafts, 2);
    assert.equal(plan.base.get(LOG), 2);
    assert.equal(plan.leftovers.get(PLANKS), 3);
    assert.equal(plan.leftovers.get(STICK), 1);
  });

  it('keeps over-production as leftovers when reuse is disabled', () => {
    const plan = planCrafting(index, { targets, reuseLeftovers: false });
    assert.equal(plan.steps.find((step) => step.recipe.id === PLANKS)?.crafts, 3);
    assert.equal(plan.base.get(LOG), 3);
    assert.equal(plan.leftovers.get(PLANKS), 5);
    assert.equal(plan.leftovers.get(STICK), 5);
  });
});

describe('planCrafting: cycles, depth and budget', () => {
  const cycleIndex = buildIndex({
    'recipe/cyc_a.json': customRecipe('minecraft:cyc_b', { id: 'minecraft:cyc_a' }),
    'recipe/cyc_b.json': customRecipe('minecraft:cyc_a', { id: 'minecraft:cyc_b' }),
  });

  it('marks a cyclic target unresolved instead of rejecting the index', () => {
    const plan = planCrafting(cycleIndex, { targets: [{ id: 'minecraft:cyc_a', count: 1 }] });
    assert.deepEqual(plan.steps, []);
    assert.deepEqual(
      plan.unresolved.map((entry) => [entry.id, entry.reason]),
      [['minecraft:cyc_a', 'cycle']],
    );
    assert.equal(plan.missing.get('minecraft:cyc_a'), 1);
    assert.match(plan.warnings.join('\n'), /cycle/);
  });

  it('expands cycles when explicitly allowed', () => {
    const plan = planCrafting(cycleIndex, {
      targets: [{ id: 'minecraft:cyc_a', count: 1 }],
      allowCycles: true,
    });
    assert.equal(plan.steps.length, 2);
    assert.equal(plan.unresolved.some((entry) => entry.reason === 'cycle'), true);
    assert.match(plan.warnings.join('\n'), /cycle/);
  });

  it('stops at maxNodes with a budget unresolved entry', () => {
    const recipes: Record<string, Record<string, unknown>> = {};
    for (let level = 0; level < 8; level += 1) {
      recipes[`recipe/c${level}.json`] = customRecipe(`minecraft:c${level + 1}`, {
        id: `minecraft:c${level}`,
      });
    }
    const deepIndex = buildIndex(recipes);
    const plan = planCrafting(deepIndex, {
      targets: [{ id: 'minecraft:c0', count: 1 }],
      maxNodes: 1,
    });
    assert.equal(plan.steps.length, 1);
    assert.equal(plan.unresolved[0].reason, 'budget');
    assert.match(plan.warnings.join('\n'), /budget/);
  });

  it('stops at maxDepth with a depth unresolved entry', () => {
    const plan = planCrafting(woodIndex(), {
      targets: [{ id: PICKAXE, count: 1 }],
      maxDepth: 1,
    });
    assert.equal(plan.steps.length, 3); // pickaxe + planks + stick, only raw inputs fail
    assert.equal(plan.unresolved.some((entry) => entry.reason === 'depth'), true);
  });

  it('reports targets without any recipe', () => {
    const plan = planCrafting(woodIndex(), {
      targets: [{ id: 'minecraft:unobtainium', count: 2 }],
    });
    assert.deepEqual(plan.steps, []);
    assert.deepEqual(
      plan.unresolved.map((entry) => [entry.id, entry.reason]),
      [['minecraft:unobtainium', 'no-recipe']],
    );
    assert.equal(plan.missing.get('minecraft:unobtainium'), 2);
  });
});

describe('planCrafting: chooseRecipe hook and byproducts', () => {
  it('honours a chooseRecipe hook', () => {
    const index = buildIndex({
      'recipe/stick.json': {
        type: 'minecraft:crafting_shaped',
        pattern: ['#', '#'],
        key: { '#': PLANKS },
        result: { id: STICK, count: 4 },
      },
      'recipe/stick_from_bamboo.json': customRecipe('minecraft:bamboo', { id: STICK, count: 4 }),
    });
    const plan = planCrafting(index, {
      targets: [{ id: STICK, count: 4 }],
      chooseRecipe: (item, recipes) =>
        item === STICK ? recipes.find((recipe) => recipe.id.endsWith('stick_from_bamboo')) : undefined,
    });
    assert.deepEqual(stepIds(plan), ['minecraft:stick_from_bamboo']);
    assert.equal(plan.base.get('minecraft:bamboo'), 1);
  });

  it('treats a null chooseRecipe result as opting out', () => {
    const index = woodIndex();
    const plan = planCrafting(index, {
      targets: [{ id: STICK, count: 1 }],
      chooseRecipe: () => null,
    });
    assert.deepEqual(plan.steps, []);
    assert.equal(plan.unresolved[0].reason, 'blocked');
    assert.equal(plan.missing.get(STICK), 1);
    assert.match(plan.warnings.join('\n'), /opted out/);
  });

  it('credits deterministic byproducts and additional outputs', () => {
    const index = buildIndex(
      {
        ...woodRecipes(),
        'recipe/oak_planks_byproduct.json': customRecipe(
          LOG,
          { id: PLANKS, count: 4 },
          { byproducts: [{ id: STICK, count: 1 }] },
        ),
      },
      WOOD_TAGS,
    );
    const plan = planCrafting(index, {
      targets: [{ id: PICKAXE, count: 1 }],
      chooseRecipe: (item, recipes) =>
        item === PLANKS ? recipes.find((recipe) => recipe.id.endsWith('_byproduct')) : undefined,
    });
    assert.equal(plan.base.get(LOG), 2);
    const planksStep = plan.steps.find((step) => step.recipe.id.endsWith('_byproduct'));
    assert.ok(planksStep);
    assert.deepEqual(planksStep.outputs, [
      { id: PLANKS, count: 8 },
      { id: STICK, count: 2 },
    ]);
    assert.equal(plan.leftovers.get(PLANKS), 3);
    assert.equal(plan.leftovers.get(STICK), 4);
    assert.deepEqual(plan.unresolved, []);
  });

  it('ignores probabilistic byproducts with a warning', () => {
    const index = buildIndex({
      'recipe/gamble.json': customRecipe(
        LOG,
        { id: PLANKS, count: 4 },
        { byproducts: [{ id: STICK, count: 1, chance: 0.5 }] },
      ),
    });
    const plan = planCrafting(index, { targets: [{ id: PLANKS, count: 4 }] });
    assert.match(plan.warnings.join('\n'), /probabilistic byproduct/);
    assert.equal(plan.leftovers.has(STICK), false);
  });

  it('credits extra deterministic outputs of a multi-output recipe', () => {
    const index = buildIndex({
      'recipe/two_outputs.json': {
        type: 'test:custom',
        ingredient: 'minecraft:ore',
        results: [
          { id: 'minecraft:metal', count: 1 },
          { id: 'minecraft:slag', count: 2 },
        ],
      },
    });
    const plan = planCrafting(index, { targets: [{ id: 'minecraft:metal', count: 2 }] });
    assert.equal(plan.steps[0].crafts, 2);
    assert.equal(plan.leftovers.get('minecraft:slag'), 4);
    assert.equal(plan.base.get('minecraft:ore'), 2);
  });
});

describe('planTotals and formatPlan', () => {
  const index = woodIndex();
  const plan = planCrafting(index, { targets: [{ id: PICKAXE, count: 1 }] });

  it('aggregates totals', () => {
    assert.deepEqual(planTotals(plan), {
      steps: 3,
      crafts: 4,
      base: 2,
      stockUsed: 0,
      missing: 2,
      leftovers: 5,
      unresolved: 0,
    });
  });

  it('formats a deterministic human readable plan', () => {
    const text = formatPlan(plan);
    assert.match(text, /Crafting plan: 3 step\(s\), 4 craft\(s\)/);
    assert.match(text, /Steps:/);
    assert.match(text, /1\. 2× minecraft:oak_planks @ minecraft:crafting_table/);
    assert.match(text, /Base: minecraft:oak_log ×2/);
    assert.match(text, /Missing: minecraft:oak_log ×2/);
    assert.match(text, /Unresolved: \(none\)/);
    assert.equal(text, formatPlan(planCrafting(index, { targets: [{ id: PICKAXE, count: 1 }] })));
  });
});
