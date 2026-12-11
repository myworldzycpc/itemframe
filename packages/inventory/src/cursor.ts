/**
 * The cursor: the stack a player is "carrying" with the mouse.
 *
 * In vanilla this is `Menu.getCarried()` — one stack owned by the menu, not by a
 * container. That distinction matters as soon as several screens share a player
 * inventory: each container having its own carried stack is how you end up with two
 * held-item layers on screen after opening and closing an overlay.
 *
 * So the cursor lives here, in `@itemframe/inventory`, and is injectable into
 * `InventoryState` and `Menu`. A host passes the same instance to every menu it
 * keeps alive, and the UI mirrors it once.
 */

import { Emitter, normalizeStack, type ItemStack, type ItemStackInput } from '@itemframe/core';
import type { StackLimitResolver } from '@itemframe/core';

/** Events emitted by {@link Cursor}. */
export type CursorEventMap = {
  /** The carried stack changed; `stack` is a copy. */
  readonly change: { readonly stack: ItemStack | null };
};

/** Options for {@link Cursor}. */
export interface CursorOptions {
  /** Clamps stacks placed on the cursor; defaults to no clamping. */
  readonly limits?: StackLimitResolver;
  /** Initial stack. */
  readonly stack?: ItemStackInput;
}

/** A single carried stack, shared by every menu in a scene. */
export class Cursor {
  /** Typed event source. */
  readonly events = new Emitter<CursorEventMap>();

  private readonly limits: StackLimitResolver | undefined;
  private current: ItemStack | null = null;
  private disposed = false;

  constructor(options: CursorOptions = {}) {
    this.limits = options.limits;
    if (options.stack !== undefined) this.set(options.stack);
  }

  /** The carried stack, or `null`. Always a copy. */
  get stack(): ItemStack | null {
    return this.current ? { ...this.current } : null;
  }

  /** True while something is carried. */
  get empty(): boolean {
    return this.current === null;
  }

  /** Replace the carried stack (also accepts a bare stack input). */
  set(value: ItemStackInput | null): void {
    const stack = normalize(value, this.limits);
    if (sameStack(this.current, stack)) return;
    this.current = stack;
    this.events.emit('change', { stack: this.stack });
  }

  /** Empty the cursor. */
  clear(): void {
    this.set(null);
  }

  /**
   * Remove `count` items from the cursor and return them as a new stack.
   *
   * Returns what was actually removed — asking for more than the cursor holds
   * takes everything rather than lying about the amount.
   */
  take(count = Number.POSITIVE_INFINITY): ItemStack | null {
    const stack = this.current;
    if (!stack) return null;
    const taken = Math.max(1, Math.min(stack.count, Math.floor(count)));
    const result = { ...stack, count: taken };
    const remaining = stack.count - taken;
    this.set(remaining > 0 ? { ...stack, count: remaining } : null);
    return result;
  }

  /**
   * Put `stack` on the cursor.
   *
   * Walking over a stack merges into the same item and returns the overflow; a
   * different item replaces the carried stack (the caller decides what happens to
   * the old one, because destroying or dropping is a policy, not a mechanism).
   */
  put(stack: ItemStack | null): ItemStack | null {
    if (!stack) return null;
    const current = this.current;
    if (!current) {
      this.set(stack);
      return null;
    }
    if (!sameItem(current, stack)) {
      this.set(stack);
      return null;
    }
    const limit = this.limits?.forStack(current) ?? 64;
    const total = current.count + stack.count;
    const kept = Math.min(limit, total);
    this.set({ ...current, count: kept });
    return total > kept ? { ...stack, count: total - kept } : null;
  }

  /** Stop emitting; further calls are no-ops. */
  dispose(): void {
    this.disposed = true;
    this.events.dispose();
  }

  /** True after {@link dispose}. */
  get isDisposed(): boolean {
    return this.disposed;
  }
}

/** Normalise a stack input and clamp its count against the resolver. */
function normalize(input: ItemStackInput | null, limits: StackLimitResolver | undefined): ItemStack | null {
  const stack = normalizeStack(input);
  if (!stack) return null;
  if (limits) {
    const limit = limits.forStack(stack);
    if (stack.count > limit) stack.count = limit;
  }
  return stack;
}

/** Compare two stacks by content, ignoring copy identity. */
function sameStack(a: ItemStack | null, b: ItemStack | null): boolean {
  if (!a || !b) return a === b;
  if (a.id !== b.id || a.count !== b.count) return false;
  const left = a.components ? JSON.stringify(a.components) : '';
  const right = b.components ? JSON.stringify(b.components) : '';
  return left === right;
}

/** Compare two stacks by item only (count ignored). */
export function sameItem(a: ItemStack | null, b: ItemStack | null): boolean {
  if (!a || !b) return false;
  if (a.id !== b.id) return false;
  const left = a.components ? JSON.stringify(a.components) : '';
  const right = b.components ? JSON.stringify(b.components) : '';
  return left === right;
}
