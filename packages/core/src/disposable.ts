/**
 * Lifecycle primitives.
 *
 * Every ItemFrame object that owns resources (listeners, timers, animation
 * frames, DOM nodes, object URLs, audio) implements {@link Disposable}. The
 * library never relies on garbage collection for teardown: a disposed icon must
 * stop its rAF loop even while the host keeps a reference.
 *
 * `DisposableStore` exists so callers can collect many disposables and drop
 * them at once without bookkeeping. It is idempotent and safe to add to after
 * disposal (the child is disposed immediately).
 */

/** Anything with an explicit teardown step. */
export interface Disposable {
  dispose(): void;
}

/** A function that removes whatever it was created for. */
export type Disposer = () => void;

/** Wrap a function as a {@link Disposable}. Idempotent. */
export function toDisposable(fn: Disposer): Disposable {
  let done = false;
  return {
    dispose() {
      if (done) return;
      done = true;
      fn();
    },
  };
}

/** No-op disposable, useful as a default value. */
export const NOOP_DISPOSABLE: Disposable = { dispose() {} };

/** Type guard for {@link Disposable}. */
export function isDisposable(value: unknown): value is Disposable {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Disposable).dispose === 'function'
  );
}

/**
 * Ordered bag of disposables.
 *
 * Disposal runs in reverse insertion order so dependents are torn down before
 * their dependencies (e.g. a slot binding before the renderer it uses).
 * Individual errors are collected and rethrown as an `AggregateError` so one
 * broken child cannot leak the rest.
 */
export class DisposableStore implements Disposable {
  private items: Disposable[] = [];
  private disposed = false;

  /** Number of live entries. */
  get size(): number {
    return this.items.length;
  }

  /** True once {@link dispose} ran. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Add a disposable. If the store is already disposed, `item` is disposed now. */
  add<T extends Disposable>(item: T): T {
    if (this.disposed) {
      item.dispose();
      return item;
    }
    this.items.push(item);
    return item;
  }

  /** Add a bare disposer function. */
  addFn(fn: Disposer): Disposable {
    return this.add(toDisposable(fn));
  }

  /**
   * Remove a single disposable without disposing it.
   * Returns `true` when it was present.
   */
  delete(item: Disposable): boolean {
    const index = this.items.indexOf(item);
    if (index < 0) return false;
    this.items.splice(index, 1);
    return true;
  }

  /** Dispose and forget everything currently held. Reusable afterwards. */
  clear(): void {
    const items = this.items;
    this.items = [];
    // Reverse order: dependents were added after their dependencies.
    disposeAll(items.reverse());
  }

  /** Dispose everything and mark the store unusable. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
  }

  /** Iterate the live disposables (a snapshot; safe to mutate during iteration). */
  [Symbol.iterator](): Iterator<Disposable> {
    return [...this.items].values();
  }
}

/** Dispose every item, collecting errors into one `AggregateError`. */
export function disposeAll(items: Iterable<Disposable>): void {
  const errors: unknown[] = [];
  for (const item of items) {
    try {
      item.dispose();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, `Failed to dispose ${errors.length} item(s)`);
  }
}

/**
 * Create an `AbortSignal` that also aborts when `disposed`.
 * Useful for `fetch` calls tied to an icon that may be destroyed mid-flight.
 */
export function disposableSignal(disposable: Disposable): {
  signal: AbortSignal;
  dispose: Disposable;
} {
  const controller = new AbortController();
  const store = new DisposableStore();
  store.add(toDisposable(() => controller.abort()));
  store.add(disposable);
  return { signal: controller.signal, dispose: store };
}
