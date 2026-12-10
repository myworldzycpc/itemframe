/**
 * Small internal helpers shared by the render backends.
 *
 * Nothing here is public API: it exists so the Canvas and CSS 3D backends can
 * use the same cache/eviction rules instead of each growing its own unbounded
 * `Map`. The module is import-safe in Node — every DOM access happens inside a
 * function that is only called once a host has provided a DOM.
 */

/**
 * Insertion-ordered LRU cache.
 *
 * Both backends cache rasterised sprites (shaded/tinted copies of textures) and
 * the CSS backend additionally caches tinted data URLs. Those caches sit on top
 * of texture sheets of arbitrary size, so an unbounded `Map` is a real memory
 * leak for a page showing many animated items. A limit of a few dozen entries
 * is enough for one icon reusing the same handful of faces.
 */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>();
  private readonly limit: number;
  private readonly onEvict: ((key: K, value: V) => void) | undefined;

  constructor(limit: number, onEvict?: (key: K, value: V) => void) {
    // A limit below one would evict the entry we just inserted, so clamp.
    this.limit = Math.max(1, Math.floor(limit));
    this.onEvict = onEvict;
  }

  /** Number of live entries. */
  get size(): number {
    return this.map.size;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  /** Read an entry and mark it most-recently-used. */
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key) as V;
    // Re-insert to move to the end: `Map` preserves insertion order and the
    // first key is the least-recently-used one.
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.limit) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      const evicted = this.map.get(oldest.value) as V;
      this.map.delete(oldest.value);
      this.onEvict?.(oldest.value, evicted);
    }
  }

  delete(key: K): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  keys(): IterableIterator<K> {
    return this.map.keys();
  }
}

/** True when a DOM is available; safe to call in Node, workers and SSR. */
export function hasDom(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

/** Create an offscreen 2D canvas, or `null` outside a DOM. */
export function createCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (!hasDom()) return null;
  const canvas = document.createElement('canvas');
  // Integer backing stores keep nearest-neighbour sampling exact.
  canvas.width = Math.max(1, Math.floor(width));
  canvas.height = Math.max(1, Math.floor(height));
  return canvas;
}

/** A 2D context configured for pixel art; `null` outside a DOM. */
export function createCanvas2D(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  const canvas = createCanvas(width, height);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;
  return { canvas, ctx };
}

/** True when `value` looks like a `CanvasRenderingContext2D`. */
export function isCanvas2D(value: unknown): value is CanvasRenderingContext2D {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as CanvasRenderingContext2D;
  return typeof candidate.drawImage === 'function' && typeof candidate.setTransform === 'function';
}

/** A monotonic clock for animation; falls back to `Date.now` outside browsers. */
export function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/** Read the device pixel ratio, defaulting to 1 outside a window. */
export function devicePixelRatio(): number {
  return typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number'
    ? window.devicePixelRatio
    : 1;
}
