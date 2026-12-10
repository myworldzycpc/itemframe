/**
 * Generic utilities.
 *
 * Deliberately few, deliberately boring. Anything that encodes *Minecraft*
 * semantics lives in a domain module instead; this file only holds the plumbing
 * that would otherwise be copy-pasted into five packages.
 */

import type { Disposable } from './disposable.ts';

/** True for objects created with `{}` or `new Object()`. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Deep merge; later sources win. Arrays are replaced, not concatenated. */
export function deepMerge<T>(base: T, ...overrides: (Partial<T> | undefined)[]): T {
  const result = { ...base } as Record<string, unknown>;
  for (const override of overrides) {
    if (!override) continue;
    for (const [key, value] of Object.entries(override as Record<string, unknown>)) {
      const current = result[key];
      if (isPlainObject(value) && isPlainObject(current)) {
        result[key] = deepMerge(current, value);
      } else {
        result[key] = value;
      }
    }
  }
  return result as T;
}

/** Group items by a derived key, preserving input order within each group. */
export function groupBy<T, K extends string>(
  items: Iterable<T>,
  keyOf: (item: T) => K,
): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const list = out.get(key);
    if (list) list.push(item);
    else out.set(key, [item]);
  }
  return out;
}

/** Remove duplicates, keeping the first occurrence. */
export function unique<T>(items: Iterable<T>): T[] {
  return [...new Set(items)];
}

/** `[0, 1, ..., n-1]`. */
export function range(n: number): number[];
export function range(start: number, end: number): number[];
export function range(start: number, end?: number): number[] {
  const [from, to] = end === undefined ? [0, start] : [start, end];
  const out: number[] = [];
  for (let i = from; i < to; i++) out.push(i);
  return out;
}

/** Split an array into fixed-size chunks. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (size <= 0) return [items.slice()];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Shallow equality of two arrays. */
export function arraysEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Get an existing map entry or create and store one. */
export function mapGetOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const existing = map.get(key);
  if (existing !== undefined) return existing;
  const value = create();
  map.set(key, value);
  return value;
}

/** Wrap a function so it only runs once. */
export function once<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R | undefined {
  let called = false;
  let result: R | undefined;
  return (...args: A) => {
    if (called) return result;
    called = true;
    result = fn(...args);
    return result;
  };
}

/** A promise together with its settle functions. */
export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason?: unknown): void;
}

/** Create a {@link Deferred}. */
export function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Coalesce repeated calls into one trailing call.
 * Returns a cancellable function; cancelling is a {@link Disposable}.
 */
export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  waitMs: number,
): ((...args: A) => void) & Disposable {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastArgs: A | null = null;

  const run = () => {
    timer = null;
    if (lastArgs) {
      const args = lastArgs;
      lastArgs = null;
      fn(...args);
    }
  };

  const debounced = ((...args: A) => {
    lastArgs = args;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(run, waitMs);
  }) as ((...args: A) => void) & Disposable;

  debounced.dispose = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    lastArgs = null;
  };
  return debounced;
}

/** Human readable byte count: `1.4 MB`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

/** Swap two entries in an array in place. */
export function swap<T>(items: T[], a: number, b: number): void {
  const tmp = items[a];
  items[a] = items[b];
  items[b] = tmp;
}

/** Narrow a value to `NonNullable`. */
export function isNonNull<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

/** Assert `never` for exhaustive switches. */
export function assertNever(value: never, message = 'Unexpected value'): never {
  throw new Error(`${message}: ${String(value)}`);
}
