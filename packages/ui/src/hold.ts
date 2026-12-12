/**
 * Hold-to-ponder gesture.
 *
 * The original site's "ponder" is not a dialog: resting the pointer on a recipe
 * fills a 40-segment bar over a second, and letting go makes it decay. Filling it
 * opens the explanation. The gesture is small but the timing rules are easy to get
 * wrong (decay after release, cancel on leave, restart on re-entry), so it lives
 * here as one testable class instead of being copy-pasted into every host.
 *
 * Progress is reported, not drawn: the host decides whether to show it in a
 * tooltip, a bar under the cursor or nowhere at all.
 */

import { Emitter } from '@itemframe/core';
import type { Disposable } from '@itemframe/core';

/** One segment of the hold indicator. */
export interface HoldPonderSegment {
  /** 1-based segment index. */
  readonly index: number;
  /** True when the hold has filled this segment. */
  readonly filled: boolean;
}

/** Events emitted by {@link HoldPonder}. */
export type HoldPonderEventMap = {
  /** The pointer started resting on the target. */
  readonly start: { readonly segments: number };
  /** Progress changed; `value` is 0..1. */
  readonly progress: { readonly value: number; readonly segments: readonly HoldPonderSegment[] };
  /** The bar filled: the host should open the explanation. */
  readonly complete: Record<string, never>;
  /** The fill was dropped without completing (a different item took over). */
  readonly reset: Record<string, never>;
  /** The pointer left (or the button came up) before the bar filled. */
  readonly interrupt: { readonly value: number };
};

/** How the bar behaves. */
export interface HoldPonderOptions {
  /** Milliseconds of resting needed to fill the bar. Defaults to 1000. */
  readonly holdMs?: number;
  /** Milliseconds for a released bar to drain. Defaults to 2000. */
  readonly decayMs?: number;
  /** Number of drawn segments. Defaults to 40, matching the original site. */
  readonly segments?: number;
  /** Called with the current segment layout whenever it changes. */
  readonly onProgress?: (value: number, segments: readonly HoldPonderSegment[]) => void;
  /**
   * Maps the raw fill (0..1, linear in time) to the reported progress.
   *
   * Ponder passes a quadratic curve: the bar accelerates as it fills, exactly like
   * the original page's `Math.pow(elapsed / holdMs, 2)`. Completion still keys off the
   * raw value, so the hold duration does not change.
   */
  readonly curve?: (raw: number) => number;
  /** Inverse of {@link curve}, used to resume a decayed bar from its progress. */
  readonly invert?: (progress: number) => number;
  /** Document used for frame callbacks; defaults to the global one. */
  readonly document?: Document;
}

/**
 * Tracks a press-and-hold gesture on one element.
 *
 * The element is *not* captured exclusively: a host can listen for clicks at the
 * same time, which is what a recipe button needs (click = fill the grid, hold =
 * explain). `complete` fires once per full fill; re-entry starts from zero.
 */
export class HoldPonder implements Disposable {
  /** Typed event source. */
  readonly events = new Emitter<HoldPonderEventMap>();

  private readonly doc: Document;
  private readonly holdMs: number;
  private readonly decayMs: number;
  private readonly segmentCount: number;
  private readonly onProgress?: (value: number, segments: readonly HoldPonderSegment[]) => void;
  private readonly curve: (raw: number) => number;
  private readonly invert: (progress: number) => number;
  private readonly target: HTMLElement;

  /** Milliseconds the button has been down for the current hold. */
  private holdElapsed = 0;
  /** Reported fill, 0..1. Decays linearly on screen after release. */
  private progressValue = 0;
  private holding = false;
  private completed = false;
  private frame: number | null = null;
  private lastTime = 0;
  private disposed = false;
  private readonly listeners: (() => void)[] = [];

  constructor(target: HTMLElement, options: HoldPonderOptions = {}) {
    this.target = target;
    this.doc = options.document ?? document;
    this.holdMs = Math.max(1, options.holdMs ?? 1000);
    this.decayMs = Math.max(1, options.decayMs ?? 2000);
    this.segmentCount = Math.max(1, Math.floor(options.segments ?? 40));
    this.onProgress = options.onProgress;
    this.curve = options.curve ?? ((raw) => raw);
    this.invert = options.invert ?? ((progress) => progress);

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      this.begin();
    };
    const onUp = () => this.release();
    const onLeave = () => this.release();

    target.addEventListener('pointerdown', onDown);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointerleave', onLeave);
    target.addEventListener('pointercancel', onLeave);
    this.listeners.push(
      () => target.removeEventListener('pointerdown', onDown),
      () => target.removeEventListener('pointerup', onUp),
      () => target.removeEventListener('pointerleave', onLeave),
      () => target.removeEventListener('pointercancel', onLeave),
    );
  }

  /** Current reported fill, 0..1 (after {@link HoldPonderOptions.curve}). */
  get progress(): number {
    return this.progressValue;
  }

  /** Segment layout for the current fill. */
  get segments(): readonly HoldPonderSegment[] {
    return this.layout();
  }

  /** Start holding programmatically (tests, touch long-press synthesis). */
  begin(): void {
    if (this.disposed || this.holding) return;
    this.holding = true;
    this.completed = false;
    // Resuming a decayed bar continues from where it is instead of restarting.
    this.holdElapsed = this.invert(this.progressValue) * this.holdMs;
    this.lastTime = now(this.doc);
    this.events.emit('start', { segments: this.segmentCount });
    this.tick();
  }

  /** Drop the fill immediately (a different item took over the tooltip). */
  reset(): void {
    if (this.disposed) return;
    this.holding = false;
    this.completed = false;
    this.holdElapsed = 0;
    this.progressValue = 0;
    this.events.emit('progress', { value: 0, segments: this.layout() });
    this.events.emit('reset', {});
  }

  /** Release the hold; the bar decays from wherever it is. */
  release(): void {
    if (this.disposed || !this.holding) return;
    this.holding = false;
    if (!this.completed) this.events.emit('interrupt', { value: this.progress });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.listeners) off();
    this.listeners.length = 0;
    if (this.frame !== null) this.doc.defaultView?.cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  // ------------------------------------------------------------- internals

  private tick = (): void => {
    this.frame = null;
    if (this.disposed) return;
    const time = now(this.doc);
    const delta = Math.max(0, time - this.lastTime);
    this.lastTime = time;

    if (this.holding) {
      this.holdElapsed += delta;
      this.progressValue = clamp01(this.curve(this.holdElapsed / this.holdMs));
    } else {
      // Decay the *displayed* value linearly, like the original page.
      this.progressValue = clamp01(this.progressValue - delta / this.decayMs);
    }

    if (this.holding && this.progressValue >= 1 && !this.completed) {
      this.completed = true;
      this.emitProgress();
      this.events.emit('complete', {});
      this.holding = false;
      // Keep animating so the filled bar can drain behind the opened overlay.
    } else {
      this.emitProgress();
    }

    if (this.progressValue > 0 || this.holding) {
      // Keep the loop alive while the button is down even at 0%: the first frame
      // always has zero elapsed time, so stopping here would freeze the gesture.
      this.frame = this.doc.defaultView?.requestAnimationFrame(this.tick) ?? null;
    } else {
      this.progressValue = 0;
    }
  };

  private emitProgress(): void {
    const value = this.progress;
    const segments = this.layout();
    this.onProgress?.(value, segments);
    this.events.emit('progress', { value, segments });
  }

  private layout(): readonly HoldPonderSegment[] {
    const filled = Math.round(this.progress * this.segmentCount);
    const segments: HoldPonderSegment[] = [];
    for (let index = 1; index <= this.segmentCount; index += 1) {
      segments.push({ index, filled: index <= filled });
    }
    return segments;
  }
}

/** Monotonic time, tolerant of a missing `performance` (tests). */
function now(doc: Document): number {
  return doc.defaultView?.performance?.now?.() ?? Date.now();
}

/** Clamp to 0..1, mapping non-finite input to 0. */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}
