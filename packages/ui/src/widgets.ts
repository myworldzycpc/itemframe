/**
 * Reusable widgets.
 *
 * The three original sites each grew their own search box, page indicator and tab
 * strip — three implementations of the same thing, with three slightly different
 * behaviours. These are the shared versions. They are plain classes with an
 * `el` property and an `onChange` callback rather than a framework, because the
 * rest of the library is imperative and a screen must be constructible from
 * data without a render pass.
 */

import type { ItemStack, TextComponent } from '@itemframe/core';
import type { Disposable } from '@itemframe/core';
import { cls, h, removeElement } from './dom.ts';
import { ensureStyles } from './styles.ts';
import { textElement } from './text.ts';
import type { IconFactory, IconHandle, UiEnvironment } from './types.ts';

// ---------------------------------------------------------------- button

/** Options for {@link createButton}. */
export interface ButtonOptions {
  readonly label: TextComponent;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly environment?: UiEnvironment;
}

/** A vanilla-looking button. */
export function createButton(options: ButtonOptions): HTMLButtonElement {
  const doc = options.environment?.document ?? document;
  ensureStyles(doc);
  const el = h('button', {
    className: cls('button'),
    attrs: { type: 'button', disabled: options.disabled ?? false, title: options.title ?? null },
    on: { click: () => options.onClick() },
  });
  el.append(
    textElement(options.label, {
      locale: options.environment?.locale,
      shadow: false,
      document: doc,
    }),
  );
  return el;
}

// ----------------------------------------------------------------- search

/** Options for {@link SearchBox}. */
export interface SearchBoxOptions {
  /** Called with the trimmed query after debounce. */
  readonly onChange?: (query: string) => void;
  readonly placeholder?: string;
  readonly width?: number;
  readonly value?: string;
  readonly debounceMs?: number;
  readonly environment?: UiEnvironment;
}

/**
 * The GUI search field.
 *
 * Debounced because every keystroke filters a 1,600-item creative tab; the
 * original site polled the value on an interval instead, which both lagged and
 * kept a timer alive after the screen closed.
 */
export class SearchBox implements Disposable {
  readonly el: HTMLInputElement;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private onChange: (query: string) => void;

  constructor(options: SearchBoxOptions = {}) {
    const doc = options.environment?.document ?? document;
    ensureStyles(doc);
    this.onChange = options.onChange ?? (() => {});
    this.el = h('input', {
      className: cls('search'),
      attrs: {
        type: 'text',
        placeholder: options.placeholder ?? '',
        spellcheck: 'false',
        autocomplete: 'off',
        'aria-label': options.placeholder ?? 'Search',
      },
      style: { width: `${options.width ?? 80}px` },
      on: {
        input: () => this.schedule(),
        keydown: (event) => {
          const key = (event as KeyboardEvent).key;
          if (key === 'Enter') {
            this.flush();
          } else if (key === 'Escape') {
            this.el.value = '';
            this.flush();
          }
        },
      },
    });
    if (options.value) this.el.value = options.value;
  }

  /** Current query, trimmed. */
  get value(): string {
    return this.el.value.trim();
  }

  set value(next: string) {
    this.el.value = next;
    this.flush();
  }

  /** The underlying element, for positioning in a screen. */
  get element(): HTMLElement {
    return this.el;
  }

  focus(): void {
    this.el.focus();
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onChange(this.value);
    }, 80);
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.onChange(this.value);
  }
}

// ------------------------------------------------------------ pagination

/** Options for {@link Pagination}. */
export interface PaginationOptions {
  readonly onPageChange: (page: number) => void;
  readonly maxPage?: number;
  readonly page?: number;
  readonly environment?: UiEnvironment;
}

/**
 * Page indicator with previous/next buttons.
 *
 * Clamps instead of wrapping: jumping from the last page to the first when the
 * user clicks "next" once is disorienting, and vanilla does not do it.
 */
export class Pagination implements Disposable {
  readonly el: HTMLElement;
  private readonly prev: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private readonly label: HTMLElement;
  private currentPage: number;
  private maxPageValue: number;
  private readonly onChange: (page: number) => void;

  constructor(options: PaginationOptions) {
    const doc = options.environment?.document ?? document;
    ensureStyles(doc);
    this.onChange = options.onPageChange;
    this.currentPage = Math.max(0, options.page ?? 0);
    this.maxPageValue = Math.max(0, options.maxPage ?? 0);

    this.prev = h('button', {
      className: cls('pager-button'),
      attrs: { type: 'button', 'aria-label': 'Previous page' },
      text: '<',
      on: { click: () => this.setPage(this.currentPage - 1) },
    });
    this.next = h('button', {
      className: cls('pager-button'),
      attrs: { type: 'button', 'aria-label': 'Next page' },
      text: '>',
      on: { click: () => this.setPage(this.currentPage + 1) },
    });
    this.label = h('span', { className: cls('pager-label') });
    this.el = h('div', { className: cls('pager') }, [this.prev, this.label, this.next]);
    this.render();
  }

  get page(): number {
    return this.currentPage;
  }

  get maxPage(): number {
    return this.maxPageValue;
  }

  /** Set the page, clamping into range and notifying. */
  setPage(page: number, notify = true): void {
    const next = Math.max(0, Math.min(this.maxPageValue, Math.floor(page)));
    if (next === this.currentPage) return;
    this.currentPage = next;
    this.render();
    if (notify) this.onChange(next);
  }

  /** Update the page count; clamps the current page if it fell out of range. */
  setMaxPage(maxPage: number, notify = true): void {
    this.maxPageValue = Math.max(0, Math.floor(maxPage));
    if (this.currentPage > this.maxPageValue) {
      this.currentPage = this.maxPageValue;
      if (notify) this.onChange(this.currentPage);
    }
    this.render();
  }

  dispose(): void {
    removeElement(this.el);
  }

  private render(): void {
    this.label.textContent = `${this.currentPage + 1}/${this.maxPageValue + 1}`;
    this.prev.disabled = this.currentPage <= 0;
    this.next.disabled = this.currentPage >= this.maxPageValue;
  }
}

// ------------------------------------------------------------------ tabs

/** One tab in a {@link TabBar}. */
export interface TabDefinition {
  readonly id: string;
  readonly label?: TextComponent;
  /** Icon shown in the tab (creative tabs use a representative item). */
  readonly icon?: ItemStack;
  readonly tooltip?: TextComponent;
}

/** Options for {@link TabBar}. */
export interface TabBarOptions {
  readonly tabs: readonly TabDefinition[];
  readonly onChange: (id: string) => void;
  readonly active?: string;
  /** Tabs per row; vanilla uses 10 for creative tabs and wraps to a second row. */
  readonly perRow?: number;
  readonly environment?: UiEnvironment;
}

/**
 * A row of tabs.
 *
 * Two rows are supported because the creative inventory really does have one:
 * ten tabs on top, then five beneath, and vanilla rotates which row is "up"
 * depending on the selected tab. Presets decide the rotation; this widget just
 * renders what it is given.
 */
export class TabBar implements Disposable {
  readonly el: HTMLElement;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly icons = new Map<string, IconHandle>();
  private activeId: string | null;
  private readonly onChange: (id: string) => void;

  constructor(options: TabBarOptions) {
    const doc = options.environment?.document ?? document;
    ensureStyles(doc);
    this.onChange = options.onChange;
    this.activeId = options.active ?? options.tabs[0]?.id ?? null;
    this.el = h('div', { className: cls('tab-bar'), attrs: { role: 'tablist' } });
    const perRow = options.perRow ?? options.tabs.length;

    options.tabs.forEach((tab, index) => {
      const button = h('button', {
        className: cls('tab'),
        attrs: {
          type: 'button',
          role: 'tab',
          'data-tab': tab.id,
          'aria-selected': String(tab.id === this.activeId),
          title: tab.tooltip ? flatten(tab.tooltip) : null,
        },
        on: { click: () => this.setActive(tab.id) },
      });
      if (perRow > 0 && index % perRow === 0 && index > 0) {
        // Start a new row: the widget is a grid of buttons positioned by CSS flow.
        button.style.flexBasis = '100%';
        button.style.display = 'none';
      }
      if (tab.icon) {
        const factory: IconFactory | undefined = options.environment?.createIcon;
        if (factory) {
          const icon = factory(tab.icon, { size: 16 });
          this.icons.set(tab.id, icon);
          button.append(icon.el);
        }
      } else if (tab.label) {
        button.append(textElement(tab.label, { locale: options.environment?.locale, shadow: false, document: doc }));
      }
      this.el.append(button);
      this.buttons.set(tab.id, button);
    });
  }

  /** Currently selected tab id. */
  get active(): string | null {
    return this.activeId;
  }

  /** Select a tab programmatically; does not fire `onChange`. */
  setActive(id: string): void {
    if (this.activeId === id) return;
    this.activeId = id;
    for (const [tabId, button] of this.buttons) {
      button.setAttribute('aria-selected', String(tabId === id));
    }
    this.onChange(id);
  }

  /** Replace the icon for a tab (used when the icon list loads asynchronously). */
  setIcon(id: string, stack: ItemStack): void {
    this.icons.get(id)?.setStack(stack);
  }

  dispose(): void {
    for (const icon of this.icons.values()) icon.dispose();
    this.icons.clear();
    this.buttons.clear();
    removeElement(this.el);
  }
}

// ----------------------------------------------------------------- modal

/** Options for {@link Modal}. */
export interface ModalOptions {
  readonly title: TextComponent;
  readonly content: HTMLElement | (() => HTMLElement);
  readonly onClose?: () => void;
  /** Close when the backdrop is clicked. Defaults to `true`. */
  readonly dismissable?: boolean;
  /**
   * Scale the panel, so a dialog that shows a GUI matches that GUI's scale.
   * The backdrop always covers the viewport regardless.
   */
  readonly scale?: number;
  readonly environment?: UiEnvironment;
}

/**
 * A centred dialog with a backdrop.
 *
 * Used by ponder scenes, the calculator's recipe detail and any error the host
 * wants to surface without `alert()`. Only one modal is tracked per document, so
 * opening a second one closes the first rather than stacking backdrops.
 */
export class Modal implements Disposable {
  private static activeByDocument = new WeakMap<Document, Modal>();

  readonly el: HTMLElement;
  private readonly doc: Document;
  private readonly onClose?: () => void;
  private readonly previousFocus: Element | null;
  private closed = false;

  constructor(options: ModalOptions) {
    this.doc = options.environment?.document ?? document;
    ensureStyles(this.doc);

    const previous = Modal.activeByDocument.get(this.doc);
    if (previous && previous !== this) previous.close();

    this.onClose = options.onClose;
    this.previousFocus = this.doc.activeElement;

    const panel = h('div', {
      className: cls('modal'),
      attrs: { role: 'dialog', 'aria-modal': 'true' },
    });
    const scale = options.scale ?? 1;
    if (Number.isFinite(scale) && scale > 0 && scale !== 1) {
      panel.style.setProperty('--if-modal-scale', String(scale));
    }
    const title = h('div', { className: cls('modal-title') });
    title.append(
      textElement(options.title, { locale: options.environment?.locale, shadow: false, document: this.doc }),
    );
    panel.append(title);
    panel.append(typeof options.content === 'function' ? options.content() : options.content);

    panel.addEventListener('click', (event) => event.stopPropagation());

    this.el = h('div', {
      className: `${cls('root')} ${cls('modal-backdrop')}`,
      on: {
        click: () => {
          if (options.dismissable !== false) this.close();
        },
        keydown: (event) => {
          if ((event as KeyboardEvent).key === 'Escape') this.close();
        },
      },
    }, [panel]);

    this.doc.body.append(this.el);
    Modal.activeByDocument.set(this.doc, this);
    panel.setAttribute('tabindex', '-1');
    (panel as HTMLElement).focus();
  }

  /** Close and dispose. Idempotent. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (Modal.activeByDocument.get(this.doc) === this) Modal.activeByDocument.delete(this.doc);
    removeElement(this.el);
    // `HTMLElement` does not exist in a bare DOM shim (SSR-ish hosts, node:test);
    // duck-typing the one method needed keeps the modal usable there.
    const focusable = this.previousFocus as { focus?: (options?: { preventScroll?: boolean }) => void } | null;
    if (focusable && typeof focusable.focus === 'function') focusable.focus({ preventScroll: true });
    this.onClose?.();
  }

  dispose(): void {
    this.close();
  }

  /** Open a modal and return it. */
  static open(options: ModalOptions): Modal {
    return new Modal(options);
  }
}

function flatten(component: TextComponent): string {
  if (typeof component === 'string') return component;
  if (Array.isArray(component)) return component.map(flatten).join('');
  const object = component as { text?: string; translate?: string; extra?: TextComponent[] };
  return `${object.text ?? object.translate ?? ''}${(object.extra ?? []).map(flatten).join('')}`;
}
