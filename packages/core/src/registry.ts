/**
 * Typed registries.
 *
 * Minecraft is built on registries (items, blocks, recipe types, screen
 * handlers...), and ItemFrame's extension points are the same shape: the host
 * registers a custom renderer / recipe type / screen preset and the library
 * looks it up by id. A registry gives that a single, observable contract.
 *
 * Duplicate policy is explicit per registry: `error` (default) catches
 * accidental double registration, `replace` is what a resource-pack style
 * overlay wants, and `ignore` is for idempotent plugin bootstraps.
 */

import { ItemFrameError } from './errors.ts';
import {
  hasNamespace,
  joinId,
  normalizeId,
  splitId,
  type ResourceLocation,
} from './resource-location.ts';

/** How to react when the same id is registered twice. */
export type DuplicatePolicy = 'error' | 'replace' | 'ignore';

/** Options accepted by {@link Registry}. */
export interface RegistryOptions {
  /** Human readable name used in error messages. */
  readonly name?: string;
  /** Duplicate handling. Defaults to `'error'`. */
  readonly duplicatePolicy?: DuplicatePolicy;
  /** Namespace applied to ids without one. Defaults to `minecraft`. */
  readonly namespace?: string;
}

/** One registry entry, as produced by {@link Registry.entries}. */
export interface RegistryEntry<T> {
  readonly id: ResourceLocation;
  readonly value: T;
}

/**
 * An ordered id → value map.
 *
 * Iteration order is insertion order, which is what the creative inventory and
 * recipe book rely on for stable presentation. `replace` keeps the original
 * position so overlaying a value does not reorder a tab.
 */
export class Registry<T> {
  readonly name: string;
  private readonly values = new Map<ResourceLocation, T>();
  private readonly duplicatePolicy: DuplicatePolicy;
  private readonly namespace: string;

  constructor(options: RegistryOptions = {}) {
    this.name = options.name ?? 'registry';
    this.duplicatePolicy = options.duplicatePolicy ?? 'error';
    this.namespace = options.namespace ?? 'minecraft';
  }

  /** Number of entries. */
  get size(): number {
    return this.values.size;
  }

  /**
   * Resolve an id to its canonical form using this registry's namespace.
   * Ids that already carry a namespace are left alone.
   */
  resolveId(id: string): ResourceLocation {
    const normalized = normalizeId(id);
    if (hasNamespace(id)) return normalized;
    if (this.namespace === 'minecraft') return normalized;
    return normalizeId(joinId(this.namespace, splitId(normalized).path));
  }

  /**
   * Register a value.
   * @returns `true` when the registry changed.
   */
  register(id: string, value: T): boolean {
    const key = this.resolveId(id);
    if (this.values.has(key)) {
      switch (this.duplicatePolicy) {
        case 'error':
          throw new ItemFrameError(
            'core/invalid-argument',
            `"${key}" is already registered in ${this.name}`,
            { resource: key },
          );
        case 'ignore':
          return false;
        case 'replace':
          this.values.set(key, value);
          return true;
      }
    }
    this.values.set(key, value);
    return true;
  }

  /** Register many entries at once. */
  registerAll(entries: Iterable<readonly [string, T]>): void {
    for (const [id, value] of entries) this.register(id, value);
  }

  /** Look up a value, or `undefined`. */
  get(id: string): T | undefined {
    return this.values.get(this.tryKey(id));
  }

  /** Look up a value, throwing `core/invalid-argument` when missing. */
  require(id: string): T {
    const key = this.tryKey(id);
    const value = this.values.get(key);
    if (value === undefined) {
      throw new ItemFrameError('core/invalid-argument', `"${key}" is not registered in ${this.name}`, {
        resource: key,
      });
    }
    return value;
  }

  /** True when `id` is registered. */
  has(id: string): boolean {
    return this.values.has(this.tryKey(id));
  }

  /** Remove an entry, returning the previous value. */
  unregister(id: string): T | undefined {
    const key = this.tryKey(id);
    const value = this.values.get(key);
    if (value !== undefined) this.values.delete(key);
    return value;
  }

  /** All ids in insertion order. */
  keys(): ResourceLocation[] {
    return [...this.values.keys()];
  }

  /** All values in insertion order. */
  all(): T[] {
    return [...this.values.values()];
  }

  /** Entries in insertion order. */
  entries(): RegistryEntry<T>[] {
    return [...this.values].map(([id, value]) => ({ id, value }));
  }

  /** Ids whose namespace matches. */
  keysInNamespace(namespace: string): ResourceLocation[] {
    return this.keys().filter((id) => splitId(id).namespace === namespace);
  }

  /** Every namespace present in the registry. */
  namespaces(): string[] {
    const out = new Set<string>();
    for (const id of this.values.keys()) out.add(splitId(id).namespace);
    return [...out].sort();
  }

  /** Remove everything. */
  clear(): void {
    this.values.clear();
  }

  private tryKey(id: string): ResourceLocation {
    try {
      return this.resolveId(id);
    } catch {
      return id;
    }
  }
}

/**
 * A registry whose entries can be decorated without losing the original.
 * Used by the screen preset registry: a mod may shadow `minecraft:crafting_table`
 * while the base definition stays available as the parent.
 */
export class LayeredRegistry<T> extends Registry<T> {
  private readonly base = new Map<ResourceLocation, T>();

  constructor(options: RegistryOptions = {}) {
    // Overriding is the whole point of this registry, so `replace` is the default.
    super({ duplicatePolicy: 'replace', ...options });
  }

  override register(id: string, value: T): boolean {
    const key = this.resolveId(id);
    if (!this.base.has(key)) this.base.set(key, value as T);
    return super.register(id, value);
  }

  /** The value registered first for `id` (before any override). */
  original(id: string): T | undefined {
    return this.base.get(super.resolveId(id));
  }

  override clear(): void {
    this.base.clear();
    super.clear();
  }
}
