/**
 * `ItemStack`: the unit of everything.
 *
 * The sites this library grew out of modelled slots as `{id, count}` and looked
 * up behaviour from the id alone. That makes `overrides`, `custom_model_data`,
 * potion colours, dyed leather and banners impossible, because two stacks of
 * the same item can look different. Here a stack is `{id, count, components}`
 * and component data is a first-class part of identity and equality.
 *
 * Stacks are **mutable** records (`count` changes constantly while the player
 * drags items), but every operation that changes identity returns a new record.
 * Helpers are pure: they never mutate their arguments except where the function
 * name says so (`takeFromStack`).
 */

import { ItemFrameError } from './errors.ts';
import { DEFAULT_STACK_LIMIT } from './constants.ts';
import { normalizeId, type ResourceLocation } from './resource-location.ts';

/** Component map. Keys may be namespaced (`minecraft:damage`) or bare (`damage`). */
export type ItemComponents = Readonly<Record<string, unknown>>;

/** A stack of items in a slot, or on the pointer. */
export interface ItemStack {
  /** Canonical `namespace:path`. */
  id: ResourceLocation;
  /** Always `>= 1`; empty slots hold `null`, not a zero-count stack. */
  count: number;
  /** Optional component data; absent and `{}` are equivalent. */
  components?: ItemComponents;
}

/** Loose input accepted wherever a stack is configured. */
export type ItemStackInput =
  | string
  | readonly [string, number]
  | readonly [string, number, ItemComponents]
  | { id?: string; item?: string; count?: number; components?: ItemComponents }
  | ItemStack
  | null
  | undefined;

/** Options controlling normalisation. */
export interface NormalizeStackOptions {
  /** Maximum count; defaults to {@link DEFAULT_STACK_LIMIT}. */
  readonly limit?: number;
  /** Throw instead of clamping when `count` <= 0. Defaults to `false`. */
  readonly strict?: boolean;
  /** Drop component data. */
  readonly stripComponents?: boolean;
}

/** Normalise a component key so `damage` and `minecraft:damage` compare equal. */
export function componentKey(key: string): string {
  return key.includes(':') ? key : `minecraft:${key}`;
}

/** Read a component, accepting both bare and namespaced keys. */
export function getComponent<T = unknown>(stack: ItemStack | null | undefined, key: string): T | undefined {
  const components = stack?.components;
  if (!components) return undefined;
  const namespaced = componentKey(key);
  if (namespaced in components) return components[namespaced] as T;
  const bare = namespaced.slice('minecraft:'.length);
  if (bare in components) return components[bare] as T;
  return undefined;
}

/**
 * `minecraft:custom_model_data` in its modern (1.21.4+) or legacy (number) form.
 * Legacy values are the float list index 0; both are normalised so model
 * predicates do not have to care which era the pack targets.
 */
export interface CustomModelData {
  floats: readonly number[];
  flags?: readonly boolean[];
  strings?: readonly string[];
  colors?: readonly number[];
}

/** Read `custom_model_data` in its normalised form. */
export function getCustomModelData(stack: ItemStack | null | undefined): CustomModelData | null {
  const raw = getComponent<number | Partial<CustomModelData>>(stack, 'minecraft:custom_model_data');
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') return { floats: [raw] };
  const floats = Array.isArray(raw.floats) ? raw.floats.map(Number) : [];
  return {
    floats,
    flags: Array.isArray(raw.flags) ? raw.flags : undefined,
    strings: Array.isArray(raw.strings) ? raw.strings : undefined,
    colors: Array.isArray(raw.colors) ? raw.colors : undefined,
  };
}

/** Damage value, or `0`. */
export function getDamage(stack: ItemStack | null | undefined): number {
  return Number(getComponent(stack, 'minecraft:damage') ?? 0);
}

/** Durability of the item, if the stack declares one. */
export function getMaxDamage(stack: ItemStack | null | undefined): number {
  return Number(getComponent(stack, 'minecraft:max_damage') ?? 0);
}

/** Remaining durability in `[0, 1]`, or `null` for undamageable stacks. */
export function getDurabilityFraction(stack: ItemStack | null | undefined): number | null {
  const max = getMaxDamage(stack);
  if (!max) return null;
  return Math.max(0, Math.min(1, 1 - getDamage(stack) / max));
}

/** Stack size limit declared on the stack itself, if any. */
export function getDeclaredMaxStackSize(stack: ItemStack | null | undefined): number | null {
  const value = getComponent<number>(stack, 'minecraft:max_stack_size');
  return typeof value === 'number' && value > 0 ? Math.floor(value) : null;
}

/**
 * Convert loose configuration input into a stack.
 *
 * Accepts `'diamond'`, `['diamond', 3]`, `{ id, count }` and an existing stack.
 * Returns `null` for empty input so `items: { 'main.0': null }` clears a slot.
 */
export function normalizeStack(
  input: ItemStackInput,
  options: NormalizeStackOptions = {},
): ItemStack | null {
  if (input === null || input === undefined) return null;

  let id: string | undefined;
  let count: number | undefined;
  let components: ItemComponents | undefined;

  if (typeof input === 'string') {
    id = input;
    count = 1;
  } else if (Array.isArray(input)) {
    id = input[0] as string;
    count = input[1] as number;
    components = input[2] as ItemComponents | undefined;
  } else if (typeof input === 'object') {
    const record = input as {
      id?: string;
      item?: string;
      type?: string;
      count?: number;
      components?: ItemComponents;
    };
    id = record.id ?? record.item ?? record.type;
    count = record.count;
    components = record.components;
  }

  if (!id || typeof id !== 'string') {
    if (options.strict) {
      throw new ItemFrameError('inventory/invalid-stack', 'Stack is missing an item id');
    }
    return null;
  }

  const canonical = normalizeId(id);
  const limit = options.limit ?? getDeclaredMaxStackSize({ id: canonical, count: 1, components }) ?? DEFAULT_STACK_LIMIT;

  let amount = Number.isFinite(count as number) ? Math.floor(count as number) : 1;
  if (amount <= 0) {
    if (options.strict) {
      throw new ItemFrameError('inventory/invalid-stack', `Stack "${canonical}" has count ${amount}`, {
        resource: canonical,
      });
    }
    return null;
  }
  amount = Math.min(limit, amount);

  const result: ItemStack = { id: canonical, count: amount };
  if (components && !options.stripComponents && Object.keys(components).length > 0) {
    result.components = components;
  }
  return result;
}

/** Copy a stack so mutating `count` cannot leak between containers. */
export function cloneStack(stack: ItemStack | null | undefined): ItemStack | null {
  if (!stack) return null;
  return {
    id: stack.id,
    count: stack.count,
    components: stack.components ? { ...stack.components } : undefined,
  };
}

/**
 * Deep-ish equality including component data.
 *
 * Components are compared by value for JSON-safe payloads, which covers
 * everything a stack can hold. Unknown exotic values fall back to reference
 * equality, which is correct-but-conservative.
 */
export function stacksEqual(
  a: ItemStack | null | undefined,
  b: ItemStack | null | undefined,
  options: { ignoreCount?: boolean; ignoreComponents?: boolean } = {},
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.id !== b.id) return false;
  if (!options.ignoreCount && a.count !== b.count) return false;
  if (options.ignoreComponents) return true;
  return componentsEqual(a.components, b.components);
}

/** True when two stacks hold the same item *and* the same components. */
export function sameItem(
  a: ItemStack | null | undefined,
  b: ItemStack | null | undefined,
  options: { ignoreComponents?: boolean } = {},
): boolean {
  return stacksEqual(a, b, { ignoreCount: true, ignoreComponents: options.ignoreComponents });
}

/** Structural comparison of component maps, order independent. */
export function componentsEqual(a?: ItemComponents, b?: ItemComponents): boolean {
  const aEmpty = !a || Object.keys(a).length === 0;
  const bEmpty = !b || Object.keys(b).length === 0;
  if (aEmpty && bEmpty) return true;
  if (aEmpty !== bEmpty) return false;
  const aKeys = Object.keys(a!);
  const bKeys = Object.keys(b!);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!(key in b!)) return false;
  }
  for (const key of aKeys) {
    if (!deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false;
  }
  return true;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => deepEqual(value, b[index]));
  }
  if (typeof a === 'object') {
    if (Array.isArray(b)) return false;
    const aRecord = a as Record<string, unknown>;
    const bRecord = b as Record<string, unknown>;
    const aKeys = Object.keys(aRecord);
    const bKeys = Object.keys(bRecord);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => key in bRecord && deepEqual(aRecord[key], bRecord[key]));
  }
  return false;
}

/** True when `target` has room for at least one item of `source`. */
export function canMergeInto(source: ItemStack, target: ItemStack | null, limit: number): boolean {
  if (!target) return true;
  if (!sameItem(source, target)) return false;
  return target.count < limit;
}

/**
 * Move as much of `source` into `target` as `limit` allows.
 * Returns the number of items actually transferred.
 */
export function mergeInto(source: ItemStack, target: ItemStack | null, limit: number): number {
  if (!target) return 0;
  if (!sameItem(source, target)) return 0;
  const space = limit - target.count;
  if (space <= 0) return 0;
  const moved = Math.min(space, source.count);
  target.count += moved;
  source.count -= moved;
  return moved;
}

/**
 * Split `count` items off a stack.
 * Mutates `stack.count`; returns the removed portion (or `null` when empty).
 */
export function takeFromStack(stack: ItemStack, count: number): ItemStack | null {
  const take = Math.min(stack.count, Math.max(0, Math.floor(count)));
  if (take <= 0) return null;
  stack.count -= take;
  const taken: ItemStack = { id: stack.id, count: take };
  if (stack.components) taken.components = stack.components;
  return taken;
}

/** Grow a stack in place, returning the leftover that did not fit. */
export function growStack(stack: ItemStack, count: number, limit: number): number {
  const next = Math.min(limit, stack.count + Math.max(0, Math.floor(count)));
  const accepted = next - stack.count;
  stack.count = next;
  return Math.max(0, Math.floor(count) - accepted);
}

/** Replace component data on a stack, returning a new stack. */
export function withComponents(stack: ItemStack, components: ItemComponents | undefined): ItemStack {
  const copy: ItemStack = { id: stack.id, count: stack.count };
  if (components && Object.keys(components).length) copy.components = components;
  return copy;
}

/** Set a single component, returning a new stack. */
export function withComponent(stack: ItemStack, key: string, value: unknown): ItemStack {
  const components: Record<string, unknown> = { ...(stack.components ?? {}) };
  const namespaced = componentKey(key);
  if (value === undefined) {
    delete components[namespaced];
    delete components[namespaced.slice('minecraft:'.length)];
  } else {
    components[namespaced] = value;
  }
  return withComponents(stack, components);
}

/** Remove component data, returning a new stack. */
export function withoutComponents(stack: ItemStack): ItemStack {
  return { id: stack.id, count: stack.count };
}

/**
 * Stable key for grouping stacks by *appearance*.
 * Two stacks with the same key must render identically, so caches can key on it.
 */
export function graphicKey(stack: ItemStack): string {
  if (!stack.components || Object.keys(stack.components).length === 0) return stack.id;
  return `${stack.id}|${stableStringify(stack.components)}`;
}

/** JSON stringify with sorted keys, used for cache keys and snapshots. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

/** A one-line description for logs: `3x minecraft:diamond`. */
export function describeStack(stack: ItemStack | null | undefined): string {
  if (!stack) return 'empty';
  return `${stack.count}x ${stack.id}`;
}
