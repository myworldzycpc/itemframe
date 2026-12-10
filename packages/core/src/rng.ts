/**
 * Deterministic pseudo-random numbers.
 *
 * Recipe selection tie-breaks, ponder animations and test fixtures must be
 * reproducible: "same input, same plan" is part of the planner contract. Math.random
 * is therefore never used inside the library; callers that want randomness pass a
 * {@link Random} seeded however they like.
 */

/** FNV-1a 32-bit hash of a string. Stable across engines. */
export function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32: tiny, fast, good enough for UI effects and shuffles. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A small stateful RNG. Every method is deterministic for a given seed. */
export class Random {
  private readonly next: () => number;

  constructor(seed: number | string = 0) {
    this.next = mulberry32(typeof seed === 'string' ? hashString(seed) : seed);
  }

  /** Float in `[0, 1)`. */
  float(): number {
    return this.next();
  }

  /** Float in `[min, max)`. */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Integer in `[0, maxExclusive)`. */
  int(maxExclusive: number): number {
    if (maxExclusive <= 0) return 0;
    return Math.floor(this.next() * maxExclusive);
  }

  /** Integer in `[min, max]` inclusive. */
  intBetween(min: number, max: number): number {
    if (max <= min) return min;
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** True with probability `p`. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Random element, or `undefined` for an empty list. */
  pick<T>(items: readonly T[]): T | undefined {
    if (items.length === 0) return undefined;
    return items[Math.floor(this.next() * items.length)];
  }

  /** Fisher–Yates shuffle into a new array; the input is untouched. */
  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  /** Deterministic tie-break key in `[0, 1)` for an id. */
  keyFor(value: string): number {
    return mulberry32(hashString(`${value}`))();
  }
}

/** Shared generator used when a caller does not care about reproducibility. */
export const sharedRandom = new Random(0x1f2e3d4c);
