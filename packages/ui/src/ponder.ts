/**
 * Ponder.
 *
 * Ponder is a *tooltip* feature in Create: hovering an item that has a ponder scene
 * shows "Hold [W] to ponder", and holding the key fills a bar that replaces that
 * line. Completing it does **not** open a window by itself — it emits an event, and
 * the host decides what to do (a link, a dialog, nothing).
 *
 * Two things gate the prompt, exactly as the game does:
 *
 * - the **slot** must be ponderable (`SlotWidget` carries a `ponderable` provider), so
 *   a wiki can leave a slot non-ponderable even when the item has a scene;
 * - the **item** must be registered in a {@link PonderRegistry}.
 *
 * The standalone instruction player in `instruction.ts` is a different feature: it is
 * a step-through explanation dialog a host can open from anywhere. It is not what
 * this module does.
 */

import { Emitter, type Locale, type TextComponent } from '@itemframe/core';
import type { Disposable } from '@itemframe/core';
import { HoldPonder, type HoldPonderSegment } from './hold.ts';
import { UI_TEXT, uiText } from './i18n.ts';

/** A scene registered for an item. The library never interprets it. */
export type PonderSceneData = unknown;

/** Events emitted by {@link PonderRegistry}. */
export type PonderEventMap = {
  /** The hold filled: the item was pondered. */
  readonly complete: { readonly itemId: string; readonly slotId?: string };
};

/** Item → ponder scene registry. Hosts register their own scenes. */
export class PonderRegistry {
  /** Typed event source; bind to `complete` to react to a finished ponder. */
  readonly events = new Emitter<PonderEventMap>();

  private readonly scenes = new Map<string, PonderSceneData>();

  /** Register (or replace) the scene for `itemId`. */
  register(itemId: string, scene: PonderSceneData = true): Disposable {
    this.scenes.set(itemId, scene);
    return { dispose: () => this.scenes.delete(itemId) };
  }

  /** True when the item can be pondered. */
  has(itemId: string): boolean {
    return this.scenes.has(itemId);
  }

  /** The registered scene payload, or `undefined`. */
  scene(itemId: string): PonderSceneData | undefined {
    return this.scenes.get(itemId);
  }

  /** Drop every registration. */
  clear(): void {
    this.scenes.clear();
  }

  dispose(): void {
    this.clear();
    this.events.dispose();
  }
}

/**
 * The tooltip border colour while a ponder hold fills.
 *
 * Mirrors the original page's `ponderBorderColor`: dark purple → blue for the first
 * 72% of the bar, then blue → white as it completes. Returned as a CSS colour so the
 * host can drop it into `--if-ponder-accent` (the stylesheet paints the border from
 * that variable).
 */
export function ponderAccentColor(progress: number): string {
  const t = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const dark = [45, 10, 99];
  const blue = [63, 132, 255];
  const white = [255, 255, 255];
  const from = t < 0.72 ? dark : blue;
  const to = t < 0.72 ? blue : white;
  const k = t < 0.72 ? t / 0.72 : (t - 0.72) / 0.28;
  const mix = from.map((value, index) => Math.round(value + (to[index]! - value) * k));
  return `rgb(${mix[0]}, ${mix[1]}, ${mix[2]})`;
}

/** Options for {@link PonderPrompt}. */
export interface PonderPromptOptions {
  readonly registry: PonderRegistry;
  /** Key label shown in the prompt, e.g. `W`. Defaults to `W`. */
  readonly keyLabel?: string;
  /** Hold duration in milliseconds. Defaults to 1000. */
  readonly holdMs?: number;
  /** How long a released bar takes to decay to zero. Defaults to 2000. */
  readonly decayMs?: number;
  /** Segments drawn in the bar. Defaults to 40. */
  readonly segments?: number;
  readonly locale?: Locale;
  /** Document used for frame scheduling; defaults to the global one. */
  readonly document?: Document;
}

/**
 * The hover → hold → complete lifecycle for one hovered item.
 *
 * A binding owns one prompt: it calls {@link lineFor} when the hovered slot changes,
 * {@link start} on keydown and {@link stop} on keyup. Progress is exposed as events so
 * the tooltip can draw the bar without this module knowing about the DOM around it.
 */
export class PonderPrompt implements Disposable {
  /**
   * Progress events, forwarded from the hold: `{ itemId, value, segments }`.
   *
   * They keep coming after the key is released while the bar decays, so the tooltip
   * can show the shrinking bar; `drained` fires once it reaches zero (the moment the
   * host may restore the "hold to ponder" line).
   */
  readonly events = new Emitter<{
    readonly progress: { readonly itemId: string; readonly value: number; readonly segments: readonly HoldPonderSegment[] };
    readonly start: { readonly itemId: string };
    readonly cancel: { readonly itemId: string };
    readonly drained: { readonly itemId: string };
    readonly reset: { readonly itemId: string };
  }>();

  /** Registry this prompt speaks for; bind its `complete` event to react. */
  readonly registry: PonderRegistry;
  private readonly keyLabel: string;
  private readonly locale: Locale | undefined;
  private readonly hold: HoldPonder;
  private readonly subscriptions: Disposable[] = [];
  private current: { itemId: string; slotId?: string } | null = null;
  private holding = false;

  constructor(options: PonderPromptOptions) {
    this.registry = options.registry;
    this.keyLabel = options.keyLabel ?? 'W';
    this.locale = options.locale;
    const doc = options.document ?? (typeof document === 'undefined' ? undefined : document);
    const target = doc?.createElement('div') ?? fallbackElement();
    this.hold = new HoldPonder(target, {
      holdMs: options.holdMs ?? 1000,
      ...(options.decayMs !== undefined ? { decayMs: options.decayMs } : {}),
      // Accelerating fill: the original site eased the hold quadratically, so the bar
      // crawls at first and rushes at the end. Release decays the shown value
      // linearly, and resuming continues from there.
      curve: (raw) => raw * raw,
      invert: (progress) => Math.sqrt(progress),
      ...(options.document ? { document: options.document } : {}),
      segments: options.segments ?? 40,
      onProgress: (value, segments) => {
        const current = this.current;
        if (!current) return;
        if (this.holding || value > 0) {
          this.events.emit('progress', { itemId: current.itemId, value, segments });
          return;
        }
        // The bar finished draining: this is when the prompt line may come back.
        this.current = null;
        this.events.emit('progress', { itemId: current.itemId, value: 0, segments });
        this.events.emit('drained', { itemId: current.itemId });
      },
    });
    this.subscriptions.push(
      this.hold.events.on('complete', () => {
        const current = this.current;
        this.holding = false;
        if (!current) return;
        this.registry.events.emit('complete', {
          itemId: current.itemId,
          ...(current.slotId !== undefined ? { slotId: current.slotId } : {}),
        });
        // A completed hold starts from zero again: without the reset the bar would
        // keep draining invisibly and the next hold would resume mid-way. The reset
        // also restores the prompt line (through the forwarded `reset` event).
        this.hold.reset();
        this.current = null;
      }),
      this.hold.events.on('reset', () => {
        const current = this.current;
        this.holding = false;
        this.current = null;
        if (current) this.events.emit('reset', { itemId: current.itemId });
      }),
    );
  }

  /** The tooltip line for `itemId`, or `null` when it cannot be pondered. */
  lineFor(itemId: string): TextComponent | null {
    if (!this.registry.has(itemId)) return null;
    return uiText(this.locale, UI_TEXT.ponderHold, [this.keyLabel]);
  }

  /** True while the key is held down. */
  get active(): boolean {
    return this.holding;
  }

  /** Begin holding for the hovered item. Returns false when there is nothing to ponder. */
  start(itemId: string, slotId?: string): boolean {
    if (this.holding || !this.registry.has(itemId)) return false;
    if (this.current && this.current.itemId !== itemId) this.hold.reset();
    this.current = { itemId, ...(slotId !== undefined ? { slotId } : {}) };
    this.holding = true;
    this.hold.begin();
    this.events.emit('start', { itemId });
    return true;
  }

  /** Release the hold; the bar keeps decaying and `drained` fires at zero. */
  stop(): void {
    if (!this.holding) return;
    this.holding = false;
    this.hold.release();
    const current = this.current;
    if (current) this.events.emit('cancel', { itemId: current.itemId });
  }

  /** Drop the bar immediately (the tooltip moved to another item). */
  reset(): void {
    if (!this.current && !this.holding) return;
    this.holding = false;
    // The hold's own reset handler clears `current` and forwards the event.
    this.hold.reset();
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.subscriptions.length = 0;
    this.hold.dispose();
    this.events.dispose();
  }
}

/** Detached element for environments without a document (Node tests). */
function fallbackElement(): HTMLElement {
  return { addEventListener: () => {}, removeEventListener: () => {} } as unknown as HTMLElement;
}
