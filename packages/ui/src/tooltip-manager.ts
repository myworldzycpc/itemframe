/**
 * One tooltip at a time.
 *
 * Vanilla renders tooltips from a single top-level renderer: widgets expose
 * `getTooltip()`, the screen asks the hovered widget, and exactly one box is drawn.
 * Doing it per widget in the DOM is how overlapping tooltips appear, so this manager
 * owns the single {@link TooltipController} and the registration of elements that
 * have something to say.
 *
 * It also owns the two bits of state a tooltip has beyond the item: whether a slot
 * is **ponderable** (adds the "hold W" line) and whether something is **carried**
 * (item tooltips hide, but a slot's own description stays — you still need to know
 * that the destroy slot destroys while you carry a stack).
 */

import type { Locale, TextComponent } from '@itemframe/core';
import { cls } from './dom.ts';
import { UI_TEXT, uiText } from './i18n.ts';
import type { HoldPonderSegment } from './hold.ts';
import { TooltipController } from './tooltip.ts';
import type { SlotTooltip, UiEnvironment } from './types.ts';

/**
 * True when an element is focused by the keyboard (`:focus-visible`).
 *
 * Any error counts as "not visible": an unsupported selector must not move the
 * tooltip away from the pointer.
 */
function matchesFocusVisible(el: HTMLElement): boolean {
  const matches = (el as { matches?: (selector: string) => boolean }).matches;
  if (typeof matches !== 'function') return false;
  try {
    return matches.call(el, ':focus-visible');
  } catch {
    return false;
  }
}

/** A hover/focus registration, disposable to unregister. */
interface Registration {
  readonly el: HTMLElement;
  readonly provider: () => SlotTooltip | null;
  /** Current GUI scale; read on every show so a hover after closing an overlay is not
   * left at the overlay's scale. */
  readonly scale?: () => number;
  readonly off: () => void;
}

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
  private carrying = false;
  /** Line for the ponder prompt of the hovered slot, when it can be pondered. */
  private prompt: TextComponent | null = null;
  /** Extra lines the current provider contributes, rebuilt on every show. */
  private extraLines: readonly TextComponent[] = [];

  private constructor(doc: Document, locale: Locale | undefined, environment: UiEnvironment | undefined) {
    this.doc = doc;
    this.locale = locale;
    this.controller = new TooltipController({
      doc,
      ...(locale ? { locale } : {}),
      ...(environment?.fonts ? { fonts: environment.fonts } : {}),
    });
  }

  /** Shared instance for a document. */
  static for(doc: Document, locale?: Locale, environment?: UiEnvironment): TooltipManager {
    const existing = TooltipManager.byDocument.get(doc);
    if (existing) return existing;
    const created = new TooltipManager(doc, locale, environment);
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
   * Tell the manager whether the cursor carries a stack.
   *
   * Carrying hides *item* tooltips (the player is looking at the slot they are about
   * to place into, and an item tooltip under the cursor is noise), but keeps a slot's
   * descriptive line.
   */
  setCarrying(carrying: boolean): void {
    if (this.carrying === carrying) return;
    this.carrying = carrying;
    if (carrying) this.controller.hide();
    else if (this.hovered) this.showFor(this.hovered);
  }

  /** Set the ponder prompt line for the hovered slot (or clear it). */
  setPrompt(line: TextComponent | null): void {
    this.prompt = line;
    this.extraLines = this.buildExtraLines(this.providerFor(this.hovered));
    if (this.hovered) this.controller.setExtraLines(this.extraLines);
  }

  /** Draw the ponder bar, or clear it. `color` drives `--if-ponder-accent`. */
  setHold(
    segments: readonly HoldPonderSegment[] | null,
    accent = segments !== null,
    color?: string,
  ): void {
    this.controller.setHold(segments);
    this.controller.setAccent(accent, color);
  }

  /**
   * Register an element that can show a tooltip.
   *
   * Returns a disposable: widgets are created and destroyed as tabs change, and a
   * stale registration would keep showing tooltips for elements that are gone.
   */
  register(
    el: HTMLElement,
    provider: () => SlotTooltip | null,
    options: { readonly scale?: () => number } = {},
  ): { dispose(): void } {
    // A widget explains itself while the pointer rests on it, whatever the focus
    // happens to be; a *keyboard* focus is the only thing that moves the tooltip to
    // the element box (and the only thing that keeps it there once the pointer
    // leaves). `pointerInside`/`keyboardFocused` are per registration so that two
    // widgets never fight over one tooltip.
    let pointerInside = false;
    let keyboardFocused = false;
    const onOver = (event: Event) => {
      pointerInside = true;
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
      pointerInside = false;
      // A keyboard focus keeps its tooltip while the mouse wanders away.
      if (keyboardFocused) return;
      if (this.hovered === el) this.hovered = null;
      this.controller.hide();
    };
    const onFocus = () => {
      // Clicking a button focuses it too, and that must not teleport the tooltip
      // from the pointer to the element's box. `:focus-visible` distinguishes a
      // keyboard focus (show at the element) from a pointer-driven one (keep the
      // pointer anchor); browsers without the pseudo-class fall back to "pointer is
      // still over it", which is the same call.
      keyboardFocused = matchesFocusVisible(el);
      if (this.hovered === el && !keyboardFocused) {
        // Keep the pointer anchor, but repaint: the tooltip may have been hidden by
        // an earlier focus move while the pointer never left this element.
        this.showFor(el);
        return;
      }
      this.hovered = el;
      const rect = el.getBoundingClientRect();
      this.lastPointer = { x: rect.left + rect.width / 2, y: rect.bottom };
      this.showFor(el);
    };
    const onBlur = () => {
      const wasKeyboard = keyboardFocused;
      keyboardFocused = false;
      if (this.hovered !== el) return;
      // A click can move focus somewhere else (the search tab focuses its input);
      // the pointer is still on this widget, so its tooltip must stay. Only a
      // keyboard-driven blur, or a pointer that already left, hides it.
      if (pointerInside && !wasKeyboard) return;
      this.hovered = null;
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
      ...(options.scale ? { scale: options.scale } : {}),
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

  /**
   * Re-read the hovered element's tooltip.
   *
   * A hovered widget can change what it describes without the pointer moving — the
   * craftable-only button flips to "show all", a rotating recipe slot swaps in
   * another recipe — so hosts call this after the change instead of forcing the
   * player to leave and re-enter the element.
   */
  refresh(): void {
    if (this.hovered) this.showFor(this.hovered);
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

  private providerFor(el: HTMLElement | null): Registration | undefined {
    return el ? this.registrations.get(el) : undefined;
  }

  /** The widget lines for an item tooltip: description first, then the prompt. */
  private buildExtraLines(registration: Registration | undefined): readonly TextComponent[] {
    const lines: TextComponent[] = [];
    const tooltip = registration?.provider();
    const description = this.describe(tooltip?.description);
    if (description) lines.push({ text: description, color: 'dark_gray' });
    if (this.prompt) lines.push(this.prompt);
    return lines;
  }

  /** Widget lines for a standalone tooltip: the prompt, if any. */
  private promptLines(): readonly TextComponent[] {
    return this.prompt ? [this.prompt] : [];
  }

  private showFor(el: HTMLElement): void {
    const registration = this.registrations.get(el);
    if (!registration) return;
    const tooltip = registration.provider();
    const description = this.describe(tooltip?.description);
    const hasDescription = Boolean(description);

    // The scale belongs to the screen that owns the element, not to the manager: two
    // screens at different scales share one tooltip.
    const scale = registration.scale?.() ?? this.scale;
    this.scale = Number.isFinite(scale) && scale > 0 ? scale : this.scale;
    this.controller.setScale(this.scale);
    this.extraLines = this.buildExtraLines(registration);

    if (!tooltip || (!tooltip.stack && !hasDescription)) {
      this.controller.hide();
      return;
    }
    // While carrying, item tooltips are noise; a slot that describes itself still
    // explains itself (the destroy slot must stay discoverable).
    if (tooltip.stack && !this.carrying) {
      this.controller.show(tooltip.stack, this.lastPointer, { lines: this.extraLines });
      return;
    }
    // A standalone tooltip (a tab, a button, the destroy slot) has no item, so its
    // description is the tooltip's *title* — white like any other title — not a gray
    // hint line below an item name.
    const lines = this.promptLines();
    this.extraLines = lines;
    if (!hasDescription && lines.length === 0) {
      this.controller.hide();
      return;
    }
    this.controller.showContent({ text: description ?? '' }, lines, this.lastPointer);
  }

  /** Localise a description key, falling back to the built-in table. */
  private describe(key: string | undefined): string | undefined {
    if (!key) return undefined;
    if (key === 'destroy') return plainText(uiText(this.locale, UI_TEXT.destroyItem));
    if (this.locale?.has?.(key)) return this.locale.translate(key);
    return key;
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

/** Flatten a resolved library string back to text for the description line. */
function plainText(component: TextComponent): string {
  if (typeof component === 'string') return component;
  if (Array.isArray(component)) return component.map(plainText).join('');
  const object = component as { text?: string; fallback?: string; translate?: string };
  return object.text ?? object.fallback ?? object.translate ?? '';
}

/** CSS class of the single tooltip element, for hosts that want to theme it. */
export const TOOLTIP_CLASS = cls('tooltip');
