import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_STACK_LIMIT_RULES,
  StackLimitResolver,
  canMergeInto,
  cloneStack,
  componentsEqual,
  createStackLimitResolver,
  getComponent,
  getCustomModelData,
  getDamage,
  getDurabilityFraction,
  graphicKey,
  growStack,
  mergeInto,
  normalizeStack,
  sameItem,
  stableStringify,
  stacksEqual,
  takeFromStack,
  withComponent,
  type ItemStack,
} from '../src/index.ts';

describe('item stacks', () => {
  it('normalises every accepted input shape', () => {
    assert.deepEqual(normalizeStack('diamond'), { id: 'minecraft:diamond', count: 1 });
    assert.deepEqual(normalizeStack(['diamond', 3]), { id: 'minecraft:diamond', count: 3 });
    assert.deepEqual(normalizeStack({ item: 'diamond', count: 2 }), {
      id: 'minecraft:diamond',
      count: 2,
    });
    assert.deepEqual(
      normalizeStack(['diamond', 1, { 'minecraft:damage': 4 }]),
      { id: 'minecraft:diamond', count: 1, components: { 'minecraft:damage': 4 } },
    );
    assert.equal(normalizeStack(null), null);
    assert.equal(normalizeStack(undefined), null);
    assert.equal(normalizeStack({ count: 3 }), null);
  });

  it('clamps counts to the declared stack size', () => {
    assert.equal(normalizeStack(['diamond', 999])?.count, 64);
    assert.equal(
      normalizeStack(['diamond', 999, { 'minecraft:max_stack_size': 16 }])?.count,
      16,
    );
    assert.equal(normalizeStack(['diamond', 0]), null);
    assert.equal(normalizeStack(['diamond', 2.7])?.count, 2);
  });

  it('throws in strict mode instead of silently dropping', () => {
    assert.throws(() => normalizeStack(['diamond', 0], { strict: true }), /count 0/);
  });

  it('reads components with or without namespace', () => {
    const stack = normalizeStack(['diamond', 1, { damage: 7, 'minecraft:custom_name': 'x' }])!;
    assert.equal(getComponent(stack, 'minecraft:damage'), 7);
    assert.equal(getComponent(stack, 'damage'), 7);
    assert.equal(getComponent(stack, 'minecraft:custom_name'), 'x');
    assert.equal(getComponent(stack, 'minecraft:missing'), undefined);
  });

  it('normalises legacy and modern custom_model_data', () => {
    const legacy = normalizeStack(['diamond', 1, { 'minecraft:custom_model_data': 5 }])!;
    assert.deepEqual(getCustomModelData(legacy), { floats: [5] });

    const modern = normalizeStack([
      'diamond',
      1,
      { 'minecraft:custom_model_data': { floats: [1, 2], strings: ['a'], flags: [true] } },
    ])!;
    const data = getCustomModelData(modern)!;
    assert.deepEqual(data.floats, [1, 2]);
    assert.deepEqual(data.strings, ['a']);
    assert.equal(getCustomModelData(normalizeStack('diamond')), null);
  });

  it('computes durability', () => {
    const stack = normalizeStack([
      'diamond_sword',
      1,
      { 'minecraft:damage': 25, 'minecraft:max_damage': 100 },
    ])!;
    assert.equal(getDamage(stack), 25);
    assert.equal(getDurabilityFraction(stack), 0.75);
    assert.equal(getDurabilityFraction(normalizeStack('diamond')), null);
  });

  it('treats component data as part of identity', () => {
    const plain = normalizeStack('diamond')!;
    const damaged = normalizeStack(['diamond', 1, { 'minecraft:damage': 3 }])!;
    assert.equal(sameItem(plain, damaged), false);
    assert.equal(sameItem(plain, damaged, { ignoreComponents: true }), true);
    assert.equal(stacksEqual({ id: 'a:b', count: 1 }, { id: 'a:b', count: 2 }), false);
    assert.equal(stacksEqual({ id: 'a:b', count: 1 }, { id: 'a:b', count: 2 }, { ignoreCount: true }), true);
  });

  it('compares component maps structurally', () => {
    assert.equal(componentsEqual(undefined, {}), true);
    assert.equal(componentsEqual({ a: [1, 2] }, { a: [1, 2] }), true);
    assert.equal(componentsEqual({ a: [1, 2] }, { a: [2, 1] }), false);
    assert.equal(componentsEqual({ a: 1 }, { a: 1, b: 2 }), false);
  });

  it('merges and splits stacks', () => {
    const target: ItemStack = { id: 'minecraft:diamond', count: 60 };
    const source: ItemStack = { id: 'minecraft:diamond', count: 10 };
    assert.equal(canMergeInto(source, target, 64), true);
    assert.equal(mergeInto(source, target, 64), 4);
    assert.equal(target.count, 64);
    assert.equal(source.count, 6);

    const damaged: ItemStack = { id: 'minecraft:diamond', count: 1, components: { damage: 1 } };
    assert.equal(canMergeInto(source, damaged, 64), false);

    const taken = takeFromStack(target, 20);
    assert.deepEqual(taken, { id: 'minecraft:diamond', count: 20 });
    assert.equal(target.count, 44);
    assert.equal(takeFromStack(target, 0), null);
  });

  it('grows stacks and reports overflow', () => {
    const stack: ItemStack = { id: 'minecraft:diamond', count: 62 };
    assert.equal(growStack(stack, 5, 64), 3);
    assert.equal(stack.count, 64);
  });

  it('clones without sharing component objects', () => {
    const stack = normalizeStack(['diamond', 4, { 'minecraft:damage': 1 }])!;
    const copy = cloneStack(stack)!;
    assert.notEqual(copy.components, stack.components);
    assert.deepEqual(copy, stack);
  });

  it('builds stable graphic keys', () => {
    const a = normalizeStack(['diamond', 1, { b: 2, a: 1 }])!;
    const b = normalizeStack(['diamond', 1, { a: 1, b: 2 }])!;
    assert.equal(graphicKey(a), graphicKey(b));
    assert.equal(graphicKey(normalizeStack('diamond')!), 'minecraft:diamond');
    assert.equal(stableStringify({ b: 2, a: [1, { d: 4, c: 3 }] }), '{"a":[1,{"c":3,"d":4}],"b":2}');
  });

  it('replaces components immutably', () => {
    const stack = normalizeStack('diamond')!;
    const damaged = withComponent(stack, 'damage', 2);
    assert.equal(stack.components, undefined);
    assert.equal(getComponent(damaged, 'damage'), 2);
    const cleared = withComponent(damaged, 'damage', undefined);
    assert.equal(getComponent(cleared, 'damage'), undefined);
  });
});

describe('stack limits', () => {
  it('uses explicit limits, then rules, then the default', () => {
    const resolver = createStackLimitResolver({
      limits: { 'minecraft:ender_pearl': 16 },
    });
    assert.equal(resolver.forId('minecraft:ender_pearl'), 16);
    assert.equal(resolver.forId('minecraft:diamond_sword'), 1);
    assert.equal(resolver.forId('minecraft:oak_sign'), 16);
    assert.equal(resolver.forId('minecraft:stone'), 64);
  });

  it('prefers the component on the concrete stack', () => {
    const resolver = createStackLimitResolver();
    const stack = normalizeStack(['diamond', 1, { 'minecraft:max_stack_size': 1 }])!;
    assert.equal(resolver.forStack(stack), 1);
    assert.equal(resolver.forStack({ id: 'minecraft:diamond', count: 1 }), 64);
  });

  it('has no default rules unless asked', () => {
    const bare = new StackLimitResolver();
    assert.equal(bare.forId('minecraft:diamond_sword'), 64);
    assert.ok(DEFAULT_STACK_LIMIT_RULES.length > 0);
  });

  it('accepts extra limits and rules after construction', () => {
    const resolver = new StackLimitResolver();
    resolver.addLimits(new Map([['minecraft:apple', 1]]));
    assert.equal(resolver.forId('minecraft:apple'), 1);
    resolver.addRule({ pattern: /^totem/, limit: 1 });
    assert.equal(resolver.forId('minecraft:totem_of_undying'), 1);
  });

  it('clamps into range', () => {
    const resolver = createStackLimitResolver();
    assert.equal(resolver.clamp('minecraft:diamond_sword', 5), 1);
    assert.equal(resolver.clamp('minecraft:stone', 0), 1);
  });
});
