/**
 * Item tooltips.
 *
 * One controller per document: a single element that is moved and refilled,
 * because creating a tooltip per slot costs DOM churn during fast pointer moves
 * and leaves orphans behind when screens unmount.
 *
 * Content mirrors what vanilla shows, in order: custom name (italic) or item
 * name, then id/count lines, then component-derived lines. It is deliberately
 * extensible through {@link TooltipOptions.extraLines} so a wiki can append
 * "used in 12 recipes" without forking the widget.
 */

import {
  getComponent,
  getDamage,
  getMaxDamage,
  type ItemStack,
  type Locale,
  type TextComponent,
} from '@itemframe/core';
import { cls, h, removeElement } from './dom.ts';
import { ensureStyles } from './styles.ts';
import { textElement } from './text.ts';
import type { TooltipOptions } from './types.ts';

/** Where to place a tooltip, in viewport pixels. */
export interface TooltipAnchor {
  readonly x: number;
  readonly y: number;
}

/**
 * Renders and positions tooltips.
 * `show()` is idempotent for the same stack, which keeps `pointermove` cheap.
 */
export class TooltipController {
  private readonly doc: Document;
  private readonly options: TooltipOptions;
  private el: HTMLElement | null = null;
  private currentKey: string | null = null;
  private visible = false;

  constructor(options: TooltipOptions & { doc?: Document } = {}) {
    this.doc = options.doc ?? document;
    this.options = options;
    ensureStyles(this.doc);
  }

  /** True while a tooltip is on screen. */
  get isVisible(): boolean {
    return this.visible;
  }

  /** Show the tooltip for a stack at a viewport position. */
  show(stack: ItemStack, anchor: TooltipAnchor): void {
    const key = stackKey(stack);
    if (key !== this.currentKey) {
      this.currentKey = key;
      this.render(stack);
    }
    this.move(anchor);
    this.setVisible(true);
  }

  /** Show an arbitrary component (used by search results and ponder text). */
  showContent(title: TextComponent, lines: readonly TextComponent[], anchor: TooltipAnchor): void {
    this.currentKey = null;
    const el = this.ensureElement();
    el.replaceChildren();
    const titleEl = h('div', { className: cls('tooltip-title') });
    titleEl.append(textElement(title, { locale: this.options.locale, document: this.doc }));
    el.append(titleEl);
    for (const line of lines) {
      const lineEl = h('div', { className: cls('tooltip-line') });
      lineEl.append(textElement(line, { locale: this.options.locale, document: this.doc }));
      el.append(lineEl);
    }
    this.move(anchor);
    this.setVisible(true);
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
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  /** Hide the tooltip. */
  hide(): void {
    this.setVisible(false);
    this.currentKey = null;
  }

  /** Remove the tooltip element entirely. */
  dispose(): void {
    removeElement(this.el);
    this.el = null;
    this.visible = false;
    this.currentKey = null;
  }

  // ------------------------------------------------------------- internals

  private setVisible(visible: boolean): void {
    this.visible = visible;
    if (this.el) this.el.style.display = visible ? '' : 'none';
  }

  private ensureElement(): HTMLElement {
    if (!this.el) {
      this.el = h('div', { className: cls('tooltip'), style: { display: 'none' } });
      this.doc.body.append(this.el);
    }
    return this.el;
  }

  private render(stack: ItemStack): void {
    const el = this.ensureElement();
    el.replaceChildren();
    const locale = this.options.locale;

    const customName = getComponent<TextComponent>(stack, 'minecraft:custom_name');
    const title: TextComponent = customName ?? itemTitle(stack, locale);

    const titleEl = h('div', { className: cls('tooltip-title') });
    titleEl.append(textElement(title, { locale, document: this.doc }));
    el.append(titleEl);

    const lines: TextComponent[] = [];
    lines.push({ text: `${stack.id}${stack.count > 1 ? ` × ${stack.count}` : ''}`, color: 'dark_gray' });

    const max = getMaxDamage(stack);
    if (max > 0) {
      lines.push({ text: `Durability: ${max - getDamage(stack)} / ${max}`, color: 'gray' });
    }
    const lore = getComponent<readonly TextComponent[]>(stack, 'minecraft:lore');
    if (Array.isArray(lore)) lines.push(...lore);
    for (const extra of this.options.extraLines?.(stack) ?? []) lines.push(extra);

    for (const line of lines) {
      const lineEl = h('div', { className: cls('tooltip-line') });
      lineEl.append(textElement(line, { locale, document: this.doc }));
      el.append(lineEl);
    }
  }
}

/** Item name, with a pointer to the id when the pack has no translation. */
function itemTitle(stack: ItemStack, locale?: Locale): TextComponent {
  if (!locale) return { text: stack.id };
  const name = locale.itemName(stack.id);
  return { text: name };
}

/** Identity of a stack's tooltip content, to avoid re-rendering on every move. */
function stackKey(stack: ItemStack): string {
  return `${stack.id}#${stack.count}#${stack.components ? JSON.stringify(stack.components) : ''}`;
}
