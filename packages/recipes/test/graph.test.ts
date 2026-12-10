import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ItemFrameError } from '@itemframe/core';

import { buildRecipeGraph, buildRecipeIndex } from '../src/index.ts';
import { buildIndex, customRecipe, woodIndex } from './fixtures.ts';

describe('RecipeGraph: dependencies and classification', () => {
  const index = woodIndex();
  const graph = buildRecipeGraph(index);

  it('builds sorted item nodes and expanded dependency edges', () => {
    assert.equal(graph.nodes.includes('minecraft:oak_planks'), true);
    assert.equal(graph.nodes.includes('minecraft:stick'), true);
    assert.deepEqual(graph.dependenciesOf('minecraft:oak_planks'), ['minecraft:oak_log']);
    assert.deepEqual(graph.dependenciesOf('minecraft:wooden_pickaxe'), [
      'minecraft:oak_planks',
      'minecraft:stick',
    ]);
    assert.deepEqual(graph.dependenciesOf('does:not_exist'), []);
    assert.equal(
      graph.dependentsOf('minecraft:stick').includes('minecraft:wooden_pickaxe'),
      true,
    );
  });

  it('classifies base items, craftables and unknown items', () => {
    assert.equal(graph.classify('minecraft:oak_log'), 'no-recipe');
    assert.equal(graph.classify('minecraft:oak_planks'), 'craftable');
    assert.equal(graph.classify('minecraft:wooden_pickaxe'), 'craftable');
    assert.equal(graph.classify('minecraft:trapdoor'), 'craftable');
    assert.equal(graph.classify('minecraft:not_in_index'), 'no-recipe');
  });

  it('reaches items from seed materials only', () => {
    const reachable = graph.reachableFrom(['minecraft:oak_log']);
    assert.equal(reachable.has('minecraft:oak_planks'), true);
    assert.equal(reachable.has('minecraft:stick'), true);
    assert.equal(reachable.has('minecraft:wooden_pickaxe'), true);
    assert.equal(reachable.has('minecraft:oak_log'), true);
    assert.deepEqual([...graph.reachableFrom([])], []);
    // Repeat calls are byte-identical (sorted before returning).
    assert.deepEqual(
      [...graph.reachableFrom(['minecraft:oak_log'])],
      [...graph.reachableFrom(['minecraft:oak_log'])],
    );
  });

  it('orders dependencies before consumers', () => {
    const order = graph.topologicalOrder([
      'minecraft:wooden_pickaxe',
      'minecraft:stick',
      'minecraft:oak_planks',
      'minecraft:oak_log',
    ]);
    assert.deepEqual(order, [
      'minecraft:oak_log',
      'minecraft:oak_planks',
      'minecraft:stick',
      'minecraft:wooden_pickaxe',
    ]);
    const full = graph.topologicalOrder();
    assert.equal(full.length, graph.nodes.length);
    assert.ok(full.indexOf('minecraft:oak_log') < full.indexOf('minecraft:oak_planks'));
    assert.ok(full.indexOf('minecraft:stick') < full.indexOf('minecraft:wooden_pickaxe'));
  });

  it('counts catalysts as dependencies', () => {
    const withCatalyst = buildRecipeGraph(
      buildIndex({
        'recipe/smith.json': customRecipe('minecraft:netherite_ingot', { id: 'minecraft:upgraded' }, {
          catalysts: ['minecraft:upgrade_template'],
        }),
      }),
    );
    assert.deepEqual(withCatalyst.dependenciesOf('minecraft:upgraded'), [
      'minecraft:netherite_ingot',
      'minecraft:upgrade_template',
    ]);
  });
});

describe('RecipeGraph: cycles', () => {
  const cycleIndex = buildIndex({
    'recipe/cyc_a.json': customRecipe('minecraft:cyc_b', { id: 'minecraft:cyc_a' }),
    'recipe/cyc_b.json': customRecipe('minecraft:cyc_a', { id: 'minecraft:cyc_b' }),
  });
  const cycleGraph = buildRecipeGraph(cycleIndex);

  it('finds strongly connected components', () => {
    const components = cycleGraph.stronglyConnectedComponents();
    assert.deepEqual(components, [['minecraft:cyc_a', 'minecraft:cyc_b']]);
    assert.equal(cycleGraph.componentOf('minecraft:cyc_a'), 0);
    assert.equal(cycleGraph.componentOf('minecraft:cyc_b'), 0);
    assert.equal(cycleGraph.componentOf('minecraft:oak_log'), -1);
    assert.deepEqual(cycleGraph.findCycles(), [['minecraft:cyc_a', 'minecraft:cyc_b']]);
    assert.equal(cycleGraph.isCyclic('minecraft:cyc_a'), true);
    assert.equal(cycleGraph.isCyclic('minecraft:oak_log'), false);
  });

  it('classifies cyclic items as cycle and refuses to topologically order them', () => {
    assert.equal(cycleGraph.classify('minecraft:cyc_a'), 'cycle');
    assert.equal(cycleGraph.classify('minecraft:cyc_b'), 'cycle');
    assert.throws(
      () => cycleGraph.topologicalOrder(),
      (error: unknown) =>
        error instanceof ItemFrameError && error.code === 'recipe/cycle',
    );
  });

  it('detects self-dependencies', () => {
    const graph = buildRecipeGraph(
      buildIndex({
        'recipe/loop.json': customRecipe('minecraft:loop', { id: 'minecraft:loop' }),
      }),
    );
    assert.deepEqual(graph.findCycles(), [['minecraft:loop']]);
    assert.equal(graph.classify('minecraft:loop'), 'cycle');
    assert.equal(graph.isCyclic('minecraft:loop'), true);
  });

  it('classifies items behind a cycle as unobtainable', () => {
    const graph = buildRecipeGraph(
      buildIndex({
        'recipe/cyc_a.json': customRecipe('minecraft:cyc_b', { id: 'minecraft:cyc_a' }),
        'recipe/cyc_b.json': customRecipe('minecraft:cyc_a', { id: 'minecraft:cyc_b' }),
        'recipe/tool.json': customRecipe('minecraft:cyc_a', { id: 'minecraft:tool' }),
      }),
    );
    assert.equal(graph.classify('minecraft:cyc_a'), 'cycle');
    assert.equal(graph.classify('minecraft:tool'), 'unobtainable');
  });

  it('is deterministic across calls', () => {
    assert.deepEqual(
      cycleGraph.stronglyConnectedComponents(),
      cycleGraph.stronglyConnectedComponents(),
    );
    assert.deepEqual(cycleGraph.findCycles(), cycleGraph.findCycles());
  });
});

describe('RecipeGraph: deep chains (iterative traversal)', () => {
  it('handles a 1500-item dependency chain without recursion limits', () => {
    const recipes: Record<string, Record<string, unknown>> = {};
    const depth = 1500;
    for (let level = 0; level < depth - 1; level += 1) {
      recipes[`recipe/c${level}.json`] = customRecipe(`minecraft:c${level + 1}`, {
        id: `minecraft:c${level}`,
      });
    }
    const index = buildRecipeIndex({ recipes });
    const graph = buildRecipeGraph(index);
    assert.equal(graph.nodes.length, depth);
    assert.equal(graph.findCycles().length, 0);
    const order = graph.topologicalOrder();
    assert.equal(order.length, depth);
    assert.equal(order[0], 'minecraft:c1499');
    assert.equal(order[order.length - 1], 'minecraft:c0');
    const reachable = graph.reachableFrom(['minecraft:c1499']);
    assert.equal(reachable.has('minecraft:c0'), true);
    assert.equal(graph.classify('minecraft:c1499'), 'no-recipe');
    assert.equal(graph.classify('minecraft:c0'), 'craftable');
  });
});
