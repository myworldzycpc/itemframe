/**
 * One tooltip at a time.
 *
 * Vanilla renders tooltips from one top-level renderer: widgets expose
 * `getTooltip()`, the screen asks the hovered widget, and exactly one box is drawn.
 * Doing it per widget in the DOM is how overlapping tooltips appear, so this manager
 * owns the single {@link TooltipController} and the registration of elements that
 * have something to say.
 *
 * Widgets register `() => SlotTooltip | null`; the provider is re-read on every
 * hover so a slot can change its description without re-registering.
 */

import type { Locale } from '@itemframe/core';
import { cls } from './dom.ts';
import { TooltipController } from './tooltip.ts';
import type { FontStack } from './font.ts';
import type { SlotTooltip } from './types.ts';

/** A hover/focus registration, disposable to unregister. */
interface Registration {
  readonly el: HTMLElement;
  readonly provider: () => SlotTooltip | null;
  readonly off: () => void;
}

/** Default description lines for the widgets that explain themselves. */
const DEFAULT_DESCRIPTIONS: Readonly<Record<string, string>> = Object.freeze({
  destroy: '销毁物品',
});

/**
 * The single tooltip for a document.
 *
 * `for(document)` returns the same instance per document, which keeps tests and
 * multi-root pages from growing several floating boxes.
 */
export class TooltipManager {
  private static readonly byDocument = new WeakMap<Document, TooltipManager>();

  private readonly doc: Document;
  private readonly controller: TooltipController;
  private readonly registrations = new Map<HTMLElement, Registration>();
  private readonly locale: Locale | undefined;
  private hovered: HTMLElement | null = null;
  private lastPointer = { x: 0, y: 0 };
  private scale = 1;

  private constructor(doc: Document, locale: Locale | undefined, fonts: FontStack | undefined) {
    this.doc = doc;
    this.locale = locale;
    this.controller = new TooltipController({ doc, ...(locale ? { locale } : {}), ...(fonts ? { fonts } : {}) });
  }

  /** Shared instance for a document. */
  static for(doc: Document, locale?: Locale, fonts?: FontStack): TooltipManager {
    const existing = TooltipManager.byDocument.get(doc);
    if (existing) return existing;
    const created = new TooltipManager(doc, locale, fonts);
    TooltipManager.byDocument.set(doc, created);
    return created;
  }

  /** Match the tooltip to the active GUI's scale. */
  setScale(scale: number): void {
    const next = Number.isFinite(scale) && scale > 0 ? scale : 1;
    if (next === this.scale) return;
    this.scale = next;
    this.controller.setScale(next);
  }

  /**
   * Register an element that can show a tooltip.
   *
   * Returns a disposable: widgets are created and destroyed as tabs change, and a
   * stale registration would keep showing tooltips for elements that are gone.
   */
  register(el: HTMLElement, provider: () => SlotTooltip | null): { dispose(): void } {
    const onOver = (event: Event) => {
      this.hovered = el;
      this.lastPointer = pointerOf(event, this.lastPointer);
      this.showFor(el);
    };
    const onMove = (event: Event) => {
      if (this.hovered !== el) return;
      this.lastPointer = pointerOf(event, this.lastPointer);
      if (this.controller.isVisible) this.controller.move(this.lastPointer);
    };
    const onOut = (event: Event) => {
      const next = (event as PointerEvent).relatedTarget as HTMLElement | null;
      // Moving into a child of the same slot is not leaving it.
      if (next && el.contains(next)) return;
      if (this.hovered === el) this.hovered = null;
      this.controller.hide();
    };
    const onFocus = () => {
      this.hovered = el;
      const rect = el.getBoundingClientRect();
      this.lastPointer = { x: rect.left + rect.width / 2, y: rect.bottom };
      this.showFor(el);
    };
    const onBlur = () => {
      if (this.hovered === el) this.hovered = null;
      this.controller.hide();
    };

    el.addEventListener('pointerover', onOver);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerout', onOut);
    el.addEventListener('focus', onFocus);
    el.addEventListener('blur', onBlur);

    const registration: Registration = {
      el,
      provider,
      off: () => {
        el.removeEventListener('pointerover', onOver);
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerout', onOut);
        el.removeEventListener('focus', onFocus);
        el.removeEventListener('blur', onBlur);
        if (this.hovered === el) {
          this.hovered = null;
          this.controller.hide();
        }
      },
    };
    this.registrations.set(el, registration);
    return { dispose: () => this.unregister(el) };
  }

  /** Drop a registration (idempotent). */
  unregister(el: HTMLElement): void {
    const registration = this.registrations.get(el);
    if (!registration) return;
    registration.off();
    this.registrations.delete(el);
  }

  /** Hide immediately (e.g. on Escape). */
  hide(): void {
    this.controller.hide();
  }

  /** Forget every registration and remove the element. */
  dispose(): void {
    for (const registration of [...this.registrations.values()]) registration.off();
    this.registrations.clear();
    this.controller.dispose();
    TooltipManager.byDocument.delete(this.doc);
  }

  // ------------------------------------------------------------- internals

  private showFor(el: HTMLElement): void {
    const registration = this.registrations.get(el);
    if (!registration) return;
    const tooltip = registration.provider();
    this.controller.setScale(this.scale);
    if (!tooltip || (!tooltip.stack && !tooltip.description)) {
      this.controller.hide();
      return;
    }
    const description = this.describe(tooltip.description);
    if (tooltip.stack) {
      // Item first, then the widget's own line — so the destroy slot still
      // explains itself while the player carries something.
      this.controller.show(tooltip.stack, this.lastPointer);
      if (description) this.controller.appendLine({ text: description });
      return;
    }
    this.controller.showContent({ text: description ?? '' }, [], this.lastPointer);
  }

  /** Localise a description key, falling back to the built-in table. */
  private describe(key: string | undefined): string | undefined {
    if (!key) return undefined;
    if (this.locale?.has?.(key)) return this.locale.translate(key);
    return DEFAULT_DESCRIPTIONS[key] ?? key;
  }
}

/** Viewport position of a pointer-ish event, keeping the previous value as a fallback. */
function pointerOf(event: Event, fallback: { x: number; y: number }): { x: number; y: number } {
  const pointer = event as Partial<PointerEvent> & Partial<MouseEvent>;
  if (typeof pointer.clientX === 'number' && typeof pointer.clientY === 'number') {
    return { x: pointer.clientX, y: pointer.clientY };
  }
  const target = event.target as HTMLElement | null;
  const rect = target?.getBoundingClientRect?.();
  return rect ? { x: rect.left + rect.width / 2, y: rect.bottom } : fallback;
}

/** CSS class of the single tooltip element, for hosts that want to theme it. */
export const TOOLTIP_CLASS = cls('tooltip');
