/**
 * Typed event emitter.
 *
 * The original sites communicated through `window.inventoryApp` plus 200 ms
 * polling, which made ordering and multi-instance use impossible. ItemFrame
 * replaces that with per-instance emitters typed by an event map.
 *
 * Design notes:
 *
 * - `on()` returns a {@link Disposable}; binding a listener to a lifetime is a
 *   single line, which is what keeps `dispose()` complete.
 * - Emitting iterates over a snapshot, so handlers may add/remove listeners.
 * - A throwing handler never prevents the remaining handlers from running; the
 *   errors are rethrown as one `AggregateError` after the loop so bugs stay
 *   visible without corrupting state.
 * - Events are dispatched synchronously. UI layers that need coalescing should
 *   batch on their own rAF tick, which `@itemframe/ui` does.
 */

import type { Disposable } from './disposable.ts';
import { toDisposable } from './disposable.ts';

/** A listener for event `T`. */
export type Listener<T> = (event: T) => void;

/** Anything usable as an event map. */
export type EventMap = Record<string, unknown>;

interface Entry<T> {
  readonly listener: Listener<T>;
  readonly once: boolean;
}

/**
 * A typed, synchronous emitter.
 *
 * ```ts
 * interface SlotEvents {
 *   'stack:change': { slot: string; count: number };
 * }
 * const events = new Emitter<SlotEvents>();
 * events.on('stack:change', ({ count }) => console.log(count));
 * ```
 */
export class Emitter<TMap extends EventMap> {
  private readonly listeners = new Map<keyof TMap, Entry<unknown>[]>();
  private sealed = false;

  /** Number of listeners, all events combined. */
  get size(): number {
    let total = 0;
    for (const list of this.listeners.values()) total += list.length;
    return total;
  }

  /** Number of listeners registered for `type`. */
  listenerCount<K extends keyof TMap>(type: K): number {
    return this.listeners.get(type)?.length ?? 0;
  }

  /** True when at least one listener exists for `type`. */
  hasListeners<K extends keyof TMap>(type: K): boolean {
    return this.listenerCount(type) > 0;
  }

  /**
   * Subscribe. Returns a disposable that removes exactly this listener.
   * Throws once the emitter is sealed (after the owner was disposed).
   */
  on<K extends keyof TMap>(type: K, listener: Listener<TMap[K]>): Disposable {
    return this.add(type, listener, false);
  }

  /** Subscribe for a single dispatch. */
  once<K extends keyof TMap>(type: K, listener: Listener<TMap[K]>): Disposable {
    return this.add(type, listener, true);
  }

  private add<K extends keyof TMap>(type: K, listener: Listener<TMap[K]>, once: boolean): Disposable {
    if (this.sealed) {
      throw new Error(`Cannot subscribe to "${String(type)}": emitter is disposed`);
    }
    let list = this.listeners.get(type);
    if (!list) {
      list = [];
      this.listeners.set(type, list);
    }
    const entry: Entry<unknown> = { listener: listener as Listener<unknown>, once };
    list.push(entry);
    let removed = false;
    return toDisposable(() => {
      if (removed) return;
      removed = true;
      const current = this.listeners.get(type);
      if (!current) return;
      const index = current.indexOf(entry);
      if (index >= 0) current.splice(index, 1);
      if (current.length === 0) this.listeners.delete(type);
    });
  }

  /** Remove a previously registered listener. */
  off<K extends keyof TMap>(type: K, listener: Listener<TMap[K]>): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const index = list.findIndex((entry) => entry.listener === listener);
    if (index >= 0) list.splice(index, 1);
    if (list.length === 0) this.listeners.delete(type);
  }

  /**
   * Dispatch synchronously.
   * Listener errors are collected and rethrown once the dispatch completes.
   */
  emit<K extends keyof TMap>(type: K, event: TMap[K]): void {
    const list = this.listeners.get(type);
    if (!list || list.length === 0) return;

    const snapshot = [...list];
    const errors: unknown[] = [];
    for (const entry of snapshot) {
      if (entry.once) {
        const index = list.indexOf(entry);
        if (index >= 0) list.splice(index, 1);
      }
      try {
        (entry.listener as Listener<TMap[K]>)(event);
      } catch (error) {
        errors.push(error);
      }
    }
    if (list.length === 0) this.listeners.delete(type);
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new AggregateError(errors, `Listener error while dispatching "${String(type)}"`);
    }
  }

  /** Drop every listener without sealing the emitter. */
  clear(): void {
    this.listeners.clear();
  }

  /**
   * Drop every listener and reject new subscriptions.
   * Called by owners in `dispose()` so use-after-dispose fails loudly.
   */
  dispose(): void {
    this.sealed = true;
    this.listeners.clear();
  }

  /** Build a {@link Disposable} that unsubscribes, for use in `DisposableStore`. */
  subscribe<K extends keyof TMap>(type: K, listener: Listener<TMap[K]>): Disposable {
    return this.on(type, listener);
  }
}

/**
 * Re-expose a subset of an emitter's events, optionally transforming payloads.
 * Used by composite widgets (e.g. a screen forwarding slot events).
 */
export function forwardEvents<TSource extends EventMap, TTarget extends EventMap>(
  source: Emitter<TSource>,
  target: Emitter<TTarget>,
  mapping: { [K in keyof TTarget]: keyof TSource },
): Disposable {
  const disposables: Disposable[] = [];
  for (const targetType of Object.keys(mapping) as (keyof TTarget)[]) {
    const sourceType = mapping[targetType];
    disposables.push(
      source.on(sourceType, (payload) => {
        target.emit(targetType, payload as unknown as TTarget[typeof targetType]);
      }),
    );
  }
  let done = false;
  return toDisposable(() => {
    if (done) return;
    done = true;
    for (const disposable of disposables) disposable.dispose();
  });
}
