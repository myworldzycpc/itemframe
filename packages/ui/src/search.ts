/**
 * Search input with a rendered text overlay ("mirror").
 *
 * An `<input>` can hold a value, a caret and the selection behaviour users expect, but
 * it cannot render Minecraft's split text shadow: ASCII glyphs take a 1px shadow from
 * the bitmap sheet and everything else a 0.5px Unifont shadow. The original site solved
 * this by keeping the real input's text transparent and painting a *mirror* layer over
 * it, with one run per font. This class is that widget, packaged once so every preset
 * gets the same behaviour instead of hand-rolling it:
 *
 * - the input stays the accessible, focusable element (caret, selection, IME);
 * - the mirror draws the value (or the placeholder) with per-font runs;
 * - a hidden measure element re-implements the input's horizontal scrolling so the
 *   mirror stays glued to the caret when the text is wider than the field.
 *
 * The wrapper (`.if-search-field`) owns position and size, so a preset only has to give
 * the authored box; the input and mirror fill it. That is also what lets the field draw
 * its own border/background without the text drifting.
 */

import type { Disposable } from '@itemframe/core';
import { cls, h, removeElement } from './dom.ts';
import { VANILLA_FONT_STACK, segmentByFont, type FontStack } from './font.ts';

/** Options for {@link SearchInput}. */
export interface SearchInputOptions {
  /** Document to build in; defaults to the global one. */
  readonly document?: Document;
  /** Font stack used for the mirror; defaults to the vanilla pair. */
  readonly fonts?: FontStack;
  /** Placeholder text (also the accessible name unless `ariaLabel` is given). */
  readonly placeholder?: string;
  /** Initial value. */
  readonly value?: string;
  readonly ariaLabel?: string;
  readonly maxLength?: number;
  /** Extra class on the *field* (the preset's BEM class for position/border). */
  readonly className?: string;
  /** Authored box in GUI pixels; written as `--if-x/y/w/h`. */
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  /** Extra `data-*` attributes on the field (e.g. `creativeSearch`). */
  readonly dataset?: Readonly<Record<string, string>>;
  /** Called on every keystroke with the raw value. */
  readonly onInput?: (value: string) => void;
  /** Called when Escape clears the field. */
  readonly onEscape?: () => void;
}

/**
 * A search field: wrapper + real input + text mirror.
 *
 * `field` is the element to position and append; `el` is the input (focus, value,
 * events). Both are exposed because presets position the wrapper while tests and hosts
 * keep driving the input.
 */
export class SearchInput implements Disposable {
  /** Positioned wrapper: borders, background and the authored box live here. */
  readonly field: HTMLElement;
  /** The real input element. */
  readonly el: HTMLInputElement;
  /** The mirror layer that paints the text. */
  readonly mirror: HTMLElement;
  private readonly mirrorText: HTMLElement;
  private measure: HTMLElement | null = null;
  private readonly fonts: FontStack;
  private readonly doc: Document;
  private readonly onInputCallback: ((value: string) => void) | undefined;
  private readonly onEscapeCallback: (() => void) | undefined;
  private disposed = false;

  constructor(options: SearchInputOptions = {}) {
    this.doc = options.document ?? document;
    this.fonts = options.fonts ?? VANILLA_FONT_STACK;
    this.onInputCallback = options.onInput;
    this.onEscapeCallback = options.onEscape;

    this.field = h('div', {
      // The caller's class is already prefixed (it is a preset BEM class), so it is
      // appended verbatim instead of going through `cls()` again.
      className: [cls('search-field'), options.className].filter(Boolean).join(' '),
      dataset: { visible: 'true', ...(options.dataset ?? {}) },
      ...(options.x !== undefined ? { style: { '--if-x': `${options.x}px` } } : {}),
    });
    if (options.y !== undefined) this.field.style.setProperty('--if-y', `${options.y}px`);
    if (options.width !== undefined) this.field.style.setProperty('--if-w', `${options.width}px`);
    if (options.height !== undefined) this.field.style.setProperty('--if-h', `${options.height}px`);

    this.el = h('input', {
      className: cls('search'),
      dataset: { searchInput: '' },
      attrs: {
        type: 'search',
        placeholder: options.placeholder ?? '',
        spellcheck: 'false',
        autocomplete: 'off',
        'aria-label': options.ariaLabel ?? options.placeholder ?? 'Search',
        ...(options.maxLength !== undefined ? { maxlength: String(options.maxLength) } : {}),
      },
      on: {
        input: () => {
          this.render();
          this.onInputCallback?.(this.el.value);
        },
        keydown: (event) => {
          const key = (event as KeyboardEvent).key;
          if (key !== 'Escape') return;
          this.el.value = '';
          this.render();
          this.onInputCallback?.('');
          this.onEscapeCallback?.();
          this.el.blur();
          event.stopPropagation();
        },
        keyup: () => this.syncScroll(),
        click: () => this.syncScroll(),
        select: () => this.syncScroll(),
        focus: () => this.syncScroll(),
      },
    });
    if (options.value) this.el.value = options.value;

    this.mirror = h('div', { className: cls('search-mirror'), attrs: { 'aria-hidden': 'true' } });
    this.mirrorText = h('div', { className: cls('search-mirror-text') });
    this.mirror.append(this.mirrorText);

    this.field.append(this.el, this.mirror);
    this.render();
  }

  /** The raw value (not trimmed: the user may be typing spaces). */
  get value(): string {
    return this.el.value;
  }

  set value(next: string) {
    this.el.value = next;
    this.render();
  }

  /** Show or hide the whole field (hidden fields do not take focus). */
  setVisible(visible: boolean): void {
    this.field.dataset.visible = visible ? 'true' : 'false';
    if (!visible) this.el.blur();
  }

  focus(): void {
    this.el.focus();
  }

  blur(): void {
    this.el.blur();
  }

  /** Repaint the mirror from the input's current value. */
  render(): void {
    if (this.disposed) return;
    const value = this.el.value;
    const text = value || this.el.placeholder || '';
    this.mirror.classList.toggle(cls('search-mirror-placeholder'), value.length === 0);
    this.mirrorText.replaceChildren(...this.runs(text));
    this.syncScroll();
  }

  /**
   * Align the mirror with the input's scroll position.
   *
   * Mirrors the original page's `syncSearchMirrorScroll`: the input is the source of
   * truth (a focused input scrolls to the caret), so the mirror follows whatever
   * `scrollLeft` the browser chose, with the caret position verified through the
   * measure element for engines that report 0 until the next frame.
   */
  syncScroll(): void {
    if (this.disposed) return;
    const value = this.el.value;
    if (value.length === 0) {
      this.el.scrollLeft = 0;
      this.mirrorText.style.transform = 'translateX(0px)';
      return;
    }
    const width = this.el.clientWidth || 80;
    const start = this.el.selectionStart ?? value.length;
    const end = this.el.selectionEnd ?? start;
    const caretIndex = this.el.selectionDirection === 'backward' ? start : end;
    const caretX = this.measureWidth(value.slice(0, caretIndex));
    const totalWidth = this.measureWidth(value);
    let scroll = Math.max(0, Math.min(totalWidth - width, this.el.scrollLeft || 0));
    if (totalWidth <= width) scroll = 0;
    else if (caretX < scroll + 1) scroll = Math.max(0, caretX - 1);
    else if (caretX > scroll + width - 1) scroll = Math.min(totalWidth - width, caretX - width + 1);
    this.el.scrollLeft = scroll;
    this.mirrorText.style.transform = `translateX(${-scroll}px)`;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    removeElement(this.field);
    removeElement(this.measure);
    this.measure = null;
  }

  // ------------------------------------------------------------- internals

  /** One span per font run, so each run gets its own shadow width. */
  private runs(text: string): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (const segment of segmentByFont(this.fonts, text)) {
      const ascii = segment.font.id === 'minecraft';
      out.push(
        h('span', {
          className: ascii ? cls('search-run-ascii') : cls('search-run-unicode'),
          text: segment.text,
        }),
      );
    }
    return out;
  }

  /** Width of `text` in the mirror's font, from the hidden measurer. */
  private measureWidth(text: string): number {
    // Created on demand: the measure has to live on `document.body` so its width is in
    // unscaled CSS pixels even when the field sits inside a transformed GUI layer.
    this.measure ??= this.doc.createElement('div');
    const measure = this.measure;
    if (!measure.className) {
      measure.className = cls('search-measure');
      measure.setAttribute('aria-hidden', 'true');
      this.doc.body.append(measure);
    }
    measure.replaceChildren(...this.runs(text));
    return measure.getBoundingClientRect().width;
  }
}


