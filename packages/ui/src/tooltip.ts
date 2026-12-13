/**
 * Item tooltips.
 *
 * One controller per document: a single element that is moved and refilled, because
 * creating a tooltip per slot costs DOM churn during fast pointer moves and leaves
 * orphans behind when screens unmount.
 *
 * Content mirrors what vanilla shows, in order: custom name (italic) or item name,
 * the id/count line, component-derived lines (durability, lore), then the lines the
 * *widget* contributes (a slot description, a ponder prompt). Those extra lines are
 * part of the render key: previously they were appended after the fact and a hover
 * that crossed two cells holding the same item appended them again, which is how
 * "click a recipe for more" ended up repeated six times.
 */

import {
  getComponent,
  getDamage,
  getMaxDamage,
  type ItemStack,
  type Locale,
  type TextComponent,
} from '@itemframe/core';
import { cls, clsx, h, removeElement } from './dom.ts';
import { textElement } from './text.ts';
import type { TooltipOptions } from './types.ts';
import type { HoldPonderSegment } from './hold.ts';

/** Border colour used when no hold is running; mirrors the stylesheet fallback. */
const PONDER_ACCENT_DEFAULT = '#b06cff';

/** Where to place a tooltip, in viewport pixels. */
export interface TooltipAnchor {
  readonly x: number;
  readonly y: number;
}

/** Lines a widget adds on top of the item's own tooltip. */
export interface TooltipExtras {
  /** Extra lines below the item's own lines (slot description, ponder prompt). */
  readonly lines?: readonly TextComponent[];
}

/**
 * Renders and positions tooltips.
 *
 * `show()` is idempotent for the same content, which keeps `pointermove` cheap; the
 * content key includes the extras, so a changed prompt re-renders exactly once.
 */
export class TooltipController {
  private readonly doc: Document;
  private readonly options: TooltipOptions;
  private el: HTMLElement | null = null;
  private contentKey: string | null = null;
  private visible = false;
  private scale = 1;
  /** Lines contributed by the widget on top of the stack tooltip. */
  private extraLines: readonly TextComponent[] = [];
  /** The stack currently described, so extras can re-render without it. */
  private stack: ItemStack | null = null;
  /** Standalone content (search results, descriptions) when there is no stack. */
  private standalone: { title: TextComponent; lines: readonly TextComponent[] } | null = null;
  /** Hold bar, drawn under the content. */
  private holdEl: HTMLElement | null = null;
  private holdSegments: readonly HoldPonderSegment[] | null = null;
  private accent = false;
  /** Border colour for the current hold; `undefined` keeps the theme default. */
  private accentColor: string | undefined;

  constructor(options: TooltipOptions & { doc?: Document } = {}) {
    this.doc = options.doc ?? document;
    this.options = options;
  }

  /** True while a tooltip is on screen. */
  get isVisible(): boolean {
    return this.visible;
  }

  /** Show the tooltip for a stack at a viewport position. */
  show(stack: ItemStack, anchor: TooltipAnchor, extras: TooltipExtras = {}): void {
    this.stack = stack;
    this.standalone = null;
    this.extraLines = extras.lines ?? [];
    const key = `${stackKey(stack)}|${linesKey(this.extraLines)}`;
    if (key !== this.contentKey) {
      this.contentKey = key;
      this.render();
    }
    this.move(anchor);
    this.setVisible(true);
  }

  /** Show an arbitrary component (search results, a slot that explains itself). */
  showContent(title: TextComponent, lines: readonly TextComponent[], anchor: TooltipAnchor): void {
    this.stack = null;
    this.standalone = { title, lines };
    this.extraLines = [];
    this.contentKey = null;
    this.render();
    this.move(anchor);
    this.setVisible(true);
  }

  /**
   * Replace the widget-contributed lines and repaint.
   *
   * This is how a ponder prompt appears and later becomes a bar: the item tooltip
   * stays put, one line changes.
   */
  setExtraLines(lines: readonly TextComponent[]): void {
    this.extraLines = lines;
    if (this.stack) {
      this.contentKey = `${stackKey(this.stack)}|${linesKey(lines)}`;
      this.render();
    }
  }

  /**
   * Match the tooltip to the GUI's scale.
   *
   * Vanilla draws tooltips in GUI space, so at 4× the text really is four times
   * bigger. A fixed 10px label next to 64px slot icons reads as a bug.
   */
  setScale(scale: number): void {
    const next = Number.isFinite(scale) && scale > 0 ? scale : 1;
    if (next === this.scale) return;
    this.scale = next;
    if (this.el) this.el.style.setProperty('--if-tooltip-scale', String(next));
  }

  /** Reposition without re-rendering. */
  move(anchor: TooltipAnchor): void {
    const el = this.el;
    if (!el) return;
    const margin = 12;
    const viewportWidth = this.doc.defaultView?.innerWidth ?? 1024;
    const viewportHeight = this.doc.defaultView?.innerHeight ?? 768;
    const rect = el.getBoundingClientRect();
    const maxWidth = this.options.maxWidth ?? 240;
    el.style.maxWidth = `${maxWidth}px`;

    let x = anchor.x + margin;
    let y = anchor.y + margin;
    if (x + rect.width > viewportWidth - 4) x = Math.max(4, anchor.x - rect.width - margin);
    if (y + rect.height > viewportHeight - 4) y = Math.max(4, anchor.y - rect.height - margin);
    el.style.setProperty('--if-tooltip-x', `${x}px`);
    el.style.setProperty('--if-tooltip-y', `${y}px`);
  }

  /**
   * Draw (or clear) the hold bar under the tooltip content.
   *
   * Kept on the tooltip rather than a separate element because it has to follow the
   * same anchor as the text; the host feeds it from {@link PonderPrompt}.
   */
  setHold(segments: readonly HoldPonderSegment[] | null): void {
    this.holdSegments = segments;
    this.paintHold();
  }

  /**
   * Tint the tooltip while a hold is in progress.
   *
   * The accent colour is a CSS variable (`--if-ponder-accent`) so a theme can change
   * it, and the ponder prompt updates it every frame to run the original page's
   * dark-purple → blue → white ramp.
   */
  setAccent(on: boolean, color?: string): void {
    if (color !== undefined) this.accentColor = color;
    if (this.accent === on) {
      this.applyAccentColor();
      return;
    }
    this.accent = on;
    if (this.el) this.el.dataset.accent = on ? 'true' : 'false';
    this.applyAccentColor();
  }

  private applyAccentColor(): void {
    if (!this.el) return;
    // The default matches the stylesheet fallback, so clearing never leaves an empty
    // custom property (which would make the border ‘invalid at computed-value time’).
    this.el.style.setProperty('--if-ponder-accent', this.accentColor ?? PONDER_ACCENT_DEFAULT);
  }

  /** Hide the tooltip. */
  hide(): void {
    this.setVisible(false);
    this.contentKey = null;
    this.stack = null;
    this.standalone = null;
    this.extraLines = [];
    this.setHold(null);
    this.setAccent(false);
  }

  /** Remove the tooltip element entirely. */
  dispose(): void {
    removeElement(this.el);
    this.el = null;
    this.visible = false;
    this.contentKey = null;
    this.stack = null;
    this.standalone = null;
  }

  // ------------------------------------------------------------- internals

  private setVisible(visible: boolean): void {
    this.visible = visible;
    if (this.el) this.el.dataset.visible = visible ? 'true' : 'false';
  }

  private ensureElement(): HTMLElement {
    if (!this.el) {
      // `if-root` matters: the tooltip lives on `document.body`, outside every
      // screen root, and needs the palette variables to paint its background.
      this.el = h('div', {
        className: `${cls('root')} ${cls('tooltip')}`,
        dataset: { visible: 'false', accent: this.accent ? 'true' : 'false' },
      });
      this.el.style.setProperty('--if-tooltip-scale', String(this.scale));
      this.applyAccentColor();
      this.doc.body.append(this.el);
    }
    return this.el;
  }

  /** Paint the whole tooltip from the current content. Idempotent by construction. */
  private render(): void {
    const el = this.ensureElement();
    el.replaceChildren();
    const locale = this.options.locale;
    const fonts = this.options.fonts ? { fonts: this.options.fonts } : {};

    const title = this.standalone?.title ?? (this.stack ? itemTitle(this.stack, locale) : null);
    if (title !== null) {
      const titleEl = h('div', { className: cls('tooltip-title') });
      titleEl.append(textElement(title, { locale, ...fonts, document: this.doc }));
      // A standalone tooltip with only lines (a hold prompt, a hint) has an empty
      // title; do not leave an empty row behind.
      if ((titleEl.textContent ?? '').trim().length > 0) el.append(titleEl);
    }

    const lines = this.standalone?.lines ?? (this.stack ? this.linesFor(this.stack) : []);
    for (const line of lines) {
      const lineEl = h('div', { className: cls('tooltip-line') });
      lineEl.append(textElement(line, { locale, ...fonts, document: this.doc }));
      el.append(lineEl);
    }
    for (const line of this.extraLines) {
      const lineEl = h('div', { className: cls('tooltip-line') });
      lineEl.append(textElement(line, { locale, ...fonts, document: this.doc }));
      el.append(lineEl);
    }
    this.paintHold();
  }

  /** The item's own lines, before widget extras. */
  private linesFor(stack: ItemStack): TextComponent[] {
    const lines: TextComponent[] = [];
    if (this.options.showItemId) {
      lines.push({ text: `${stack.id}${stack.count > 1 ? ` × ${stack.count}` : ''}`, color: 'dark_gray' });
    }
    const max = getMaxDamage(stack);
    if (max > 0) {
      lines.push({ text: `Durability: ${max - getDamage(stack)} / ${max}`, color: 'gray' });
    }
    const lore = getComponent<readonly TextComponent[]>(stack, 'minecraft:lore');
    if (Array.isArray(lore)) lines.push(...lore);
    for (const extra of this.options.extraLines?.(stack) ?? []) lines.push(extra);
    return lines;
  }

  /** Rebuild the hold bar; no-op while there is none. */
  private paintHold(): void {
    const el = this.el;
    const segments = this.holdSegments;
    if (!el) return;
    if (!segments || segments.length === 0) {
      this.holdEl?.remove();
      this.holdEl = null;
      return;
    }
    if (!this.holdEl) this.holdEl = h('div', { className: cls('tooltip-hold') });
    // `parentNode` (not `parentElement`) is the portable check: a detached or
    // already-appended row must be re-attached exactly once.
    if (this.holdEl.parentNode !== el) el.append(this.holdEl);
    this.holdEl.replaceChildren(
      ...segments.map((segment) =>
        h('span', { className: clsx('tooltip-hold-cell', segment.filled && 'tooltip-hold-cell-filled') }),
      ),
    );
  }
}

/** Item name, or the id when the pack has no translation. */
function itemTitle(stack: ItemStack, locale?: Locale): TextComponent {
  // A custom name wins, matching the item tooltip order.
  const custom = getComponent<TextComponent>(stack, 'minecraft:custom_name');
  if (custom) return custom;
  if (!locale) return { text: stack.id };
  return { text: locale.itemName(stack.id) };
}

/** Identity of a stack's tooltip content, to avoid re-rendering on every move. */
function stackKey(stack: ItemStack): string {
  return `${stack.id}#${stack.count}#${stack.components ? JSON.stringify(stack.components) : ''}`;
}

/** Identity of the widget-contributed lines, so a prompt change re-renders once. */
function linesKey(lines: readonly TextComponent[]): string {
  if (lines.length === 0) return '';
  return JSON.stringify(lines);
}
