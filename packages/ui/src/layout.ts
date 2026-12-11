/**
 * GUI composition.
 *
 * A vanilla page is rarely one screen: the crafting page is the recipe book next
 * to the crafting table, and both have to share one scale so the textures line up
 * and one "GUI scale" setting moves everything. {@link GuiLayer} is that shared
 * coordinate system — several elements positioned in authored GUI pixels, scaled
 * as a unit.
 *
 * The parts are plain elements, not screens, so a recipe book, a screen and an
 * overlay button can all be laid out together. Screens placed inside a layer must
 * be created at scale 1; pass `getScale: () => layer.scale` to their `SlotBinding`
 * so the held item and tooltips match.
 */

import { cls, h } from './dom.ts';
import type { Disposable } from '@itemframe/core';
import { removeElement } from './dom.ts';

/** One element in the layer, positioned in authored GUI pixels. */
export interface GuiPart {
  readonly el: HTMLElement;
  readonly x: number;
  readonly y: number;
}

/** Options for {@link GuiLayer}. */
export interface GuiLayerOptions {
  /** Authored width in GUI pixels. */
  readonly width: number;
  /** Authored height in GUI pixels. */
  readonly height: number;
  /** Initial scale. Defaults to 1. */
  readonly scale?: number;
  readonly parts?: readonly GuiPart[];
  /** Document to create elements in; defaults to the global one. */
  readonly document?: Document;
}

/**
 * A scaled, positioned group of GUI elements.
 *
 * The outer element is what the page sizes and centres; the inner layer keeps the
 * authored coordinate system, so adding a part never means recomputing anything.
 */
export class GuiLayer implements Disposable {
  /** Outer element: sized `width × scale` by `height × scale`. */
  readonly el: HTMLElement;
  /** Inner element: the authored `width × height` box, transformed by the scale. */
  readonly layer: HTMLElement;
  readonly width: number;
  readonly height: number;

  private readonly doc: Document;
  private readonly parts: GuiPart[] = [];
  private currentScale: number;
  private currentWidth: number;
  private currentHeight: number;
  private disposed = false;

  constructor(options: GuiLayerOptions) {
    this.doc = options.document ?? document;
    this.width = Math.max(1, options.width);
    this.height = Math.max(1, options.height);
    this.currentScale = Number.isFinite(options.scale) && options.scale! > 0 ? options.scale! : 1;
    this.currentWidth = this.width;
    this.currentHeight = this.height;

    this.el = h('div', { className: cls('layer') });
    this.el.style.setProperty('--if-layer-w', `${this.width}px`);
    this.el.style.setProperty('--if-layer-h', `${this.height}px`);
    this.el.style.setProperty('--if-scale', String(this.currentScale));
    this.layer = h('div', { className: cls('layer-inner') });
    this.el.append(this.layer);

    for (const part of options.parts ?? []) this.add(part);
  }

  /** Current unified scale. */
  get scale(): number {
    return this.currentScale;
  }

  /**
   * Resize the authored area.
   *
   * A composition can lose a part (the recipe book toggles off), and the remaining
   * screens must still be centred as a group; the host calls this before `fitTo`.
   */
  setSize(width: number, height: number): void {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    this.setAuthoredSize(width, height);
  }

  private setAuthoredSize(width: number, height: number): void {
    this.currentWidth = width;
    this.currentHeight = height;
    this.el.style.setProperty('--if-layer-w', `${width}px`);
    this.el.style.setProperty('--if-layer-h', `${height}px`);
  }

  /** Add (or re-place) a part. Its element is positioned absolutely. */
  add(part: GuiPart): void {
    const el = part.el;
    el.classList.add(cls('layer-part'));
    el.style.setProperty('--if-x', `${part.x}px`);
    el.style.setProperty('--if-y', `${part.y}px`);
    if (!this.parts.some((existing) => existing.el === el)) this.parts.push(part);
    else {
      const existing = this.parts.find((candidate) => candidate.el === el)!;
      (existing as { x: number; y: number }).x = part.x;
      (existing as { x: number; y: number }).y = part.y;
    }
    if (el.parentElement !== this.layer) this.layer.append(el);
  }

  /** Remove a part's element, leaving the layer intact. */
  remove(el: HTMLElement): void {
    const index = this.parts.findIndex((part) => part.el === el);
    if (index >= 0) this.parts.splice(index, 1);
    removeElement(el);
  }

  /** Scale every part as one unit. */
  setScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) return;
    this.currentScale = scale;
    // The stylesheet multiplies the authored layer size by this variable.
    this.el.style.setProperty('--if-scale', String(scale));
  }

  /** Fit the layer into a container, the same way `ScreenView.fitTo` does. */
  fitTo(container: HTMLElement, maxScale = 4): number {
    const rect = container.getBoundingClientRect();
    if (!rect.width) return this.currentScale;
    const byWidth = rect.width / this.currentWidth;
    const byHeight = rect.height ? rect.height / this.currentHeight : byWidth;
    const next = Math.max(0.25, Math.min(maxScale, Math.min(byWidth, byHeight)));
    this.setScale(next);
    return next;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.parts.length = 0;
    removeElement(this.el);
  }
}

/** Create a {@link GuiLayer}. */
export function createGuiLayer(options: GuiLayerOptions): GuiLayer {
  return new GuiLayer(options);
}
