/**
 * A minimal DOM, just large enough to test the UI layer in Node.
 *
 * `@itemframe/ui` is DOM-bound by nature, and pulling in jsdom (plus its ~40
 * transitive packages) for a dozen structural assertions would dwarf the library.
 * This shim implements exactly the surface the UI uses:
 *
 * - element creation, appending, removal and `replaceChildren`;
 * - `className` / `classList` / `style` / `dataset` / attributes;
 * - a tiny selector engine for `.class`, `tag` and `[data-attr]`;
 * - event listeners with a synchronous `dispatchEvent` (no capture phase);
 * - `getBoundingClientRect` returning a fixed box.
 *
 * It is deliberately not a browser: no layout, no computed styles, no event
 * bubbling beyond a single level. Tests assert *structure*, which is what the
 * UI layer is responsible for; pixels are the renderer's job and are covered by
 * the software surface tests.
 */

type Listener = (event: unknown) => void;

/** Shared event target behaviour. */
class FakeEventTarget {
  private readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type);
    if (list) list.push(listener);
    else this.listeners.set(type, [listener]);
  }

  removeEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }

  hasListener(type: string): boolean {
    return (this.listeners.get(type)?.length ?? 0) > 0;
  }

  listenerCount(): number {
    let total = 0;
    for (const list of this.listeners.values()) total += list.length;
    return total;
  }

  dispatchEvent(event: Record<string, unknown>): boolean {
    const type = String(event.type);
    const payload = { target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...event };
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(payload);
    return true;
  }
}

/** A text node. */
export class FakeText {
  nodeType = 3;
  parentNode: FakeElement | null = null;
  textContent: string;

  constructor(text: string) {
    this.textContent = text;
  }

  get isConnected(): boolean {
    let node: FakeElement | null = this.parentNode;
    while (node) {
      if (node === FakeDocument.current?.body) return true;
      node = node.parentNode;
    }
    return false;
  }
  remove(): void {
    this.parentNode?.removeChild(this);
  }
}

/** A document fragment. */
export class FakeFragment extends FakeEventTarget {
  nodeType = 11;
  parentNode: FakeElement | null = null;
  childNodes: (FakeElement | FakeText)[] = [];
  get children(): any[] {
    return this.childNodes.filter((node): node is FakeElement => node instanceof FakeElement);
  }
  append(...nodes: (FakeElement | FakeText | string)[]): void {
    for (const node of nodes) {
      const child = typeof node === 'string' ? new FakeText(node) : node;
      child.parentNode = null;
      this.childNodes.push(child);
    }
  }
  replaceChildren(...nodes: (FakeElement | FakeText | string)[]): void {
    this.childNodes = [];
    this.append(...nodes);
  }
  get textContent(): string {
    return this.childNodes.map((node) => node.textContent).join('');
  }
}

/** An element. */
export class FakeElement extends FakeEventTarget {
  nodeType = 1;
  parentNode: FakeElement | null = null;
  childNodes: (FakeElement | FakeText)[] = [];
  style: Record<string, any> & {
    setProperty(name: string, value: string): void;
    getPropertyValue(name: string): string;
  };
  dataset: Record<string, string> = {};
  className = '';
  tabIndex = 0;
  title = '';
  src = '';
  disabled = false;
  hidden = false;
  value = '';
  id = '';

  private attributes = new Map<string, string>();
  private rect = { left: 0, top: 0, width: 176, height: 166, right: 176, bottom: 166 };
  readonly tagName: string;

  constructor(tagName: string) {
    super();
    this.tagName = tagName;
    const style = {} as FakeElement['style'];
    Object.defineProperty(style, 'setProperty', {
      enumerable: false,
      value: (name: string, value: string) => {
        (style as Record<string, string>)[name] = value;
      },
    });
    Object.defineProperty(style, 'getPropertyValue', {
      enumerable: false,
      value: (name: string) => (style as Record<string, string>)[name] ?? '',
    });
    this.style = style;
  }

  // ---- tree -------------------------------------------------------------
  get children(): any[] {
    return this.childNodes.filter((node): node is FakeElement => node instanceof FakeElement);
  }

  get firstChild(): FakeElement | FakeText | null {
    return this.childNodes[0] ?? null;
  }

  append(...nodes: (FakeElement | FakeText | FakeFragment | string)[]): void {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const text = new FakeText(node);
        text.parentNode = this;
        this.childNodes.push(text);
      } else if (node instanceof FakeFragment) {
        for (const child of [...node.childNodes]) {
          child.parentNode = this;
          this.childNodes.push(child);
        }
      } else {
        node.parentNode = this;
        this.childNodes.push(node);
      }
    }
  }

  prepend(...nodes: (FakeElement | string)[]): void {
    const moved: (FakeElement | FakeText)[] = [];
    for (const node of nodes) {
      const child = typeof node === 'string' ? new FakeText(node) : node;
      child.parentNode = this;
      moved.push(child);
    }
    this.childNodes = [...moved, ...this.childNodes];
  }

  removeChild(child: FakeElement | FakeText): void {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) this.childNodes.splice(index, 1);
    child.parentNode = null;
  }

  /** DOM classic: append one node and return it. */
  appendChild(child: FakeElement | FakeText): FakeElement | FakeText {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  replaceChildren(...nodes: (FakeElement | string)[]): void {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }

  get isConnected(): boolean {
    let node: FakeElement | null = this;
    while (node) {
      if (node === FakeDocument.current?.body) return true;
      node = node.parentNode;
    }
    return false;
  }

  // ---- text -------------------------------------------------------------
  get textContent(): string {
    return this.childNodes.map((node) => node.textContent).join('');
  }

  set textContent(value: string) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = value ? [new FakeText(value)] : [];
  }

  set innerHTML(value: string) {
    this.textContent = String(value).replace(/<[^>]*>/g, '');
  }

  // ---- attributes -------------------------------------------------------
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
    if (name === 'class') this.className = String(value);
    if (name === 'tabindex') this.tabIndex = Number(value);
    if (name.startsWith('data-')) {
      // Mirror the browser: `data-foo-bar` becomes `dataset.fooBar`.
      const key = name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      this.dataset[key] = String(value);
    }
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  get classList(): {
    add: (...names: string[]) => void;
    remove: (...names: string[]) => void;
    contains: (name: string) => boolean;
    toggle: (name: string, force?: boolean) => void;
  } {
    const set = new Set(this.className.split(/\s+/).filter(Boolean));
    return {
      add: (...names: string[]) => {
        for (const name of names) set.add(name);
        this.className = [...set].join(' ');
      },
      remove: (...names: string[]) => {
        for (const name of names) set.delete(name);
        this.className = [...set].join(' ');
      },
      contains: (name: string) => set.has(name),
      toggle: (name: string, force?: boolean) => {
        const next = force ?? !set.has(name);
        if (next) set.add(name);
        else set.delete(name);
        this.className = [...set].join(' ');
      },
    };
  }

  // ---- misc -------------------------------------------------------------
  focus(): void {
    if (FakeDocument.current) FakeDocument.current.activeElement = this;
  }

  blur(): void {}

  closest(selector: string): FakeElement | null {
    let node: FakeElement | null = this;
    while (node) {
      if (matches(node, selector)) return node;
      node = node.parentNode;
    }
    return null;
  }

  querySelector(selector: string): any {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): any[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeElement) => {
      for (const child of node.children) {
        if (matches(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number; right: number; bottom: number } {
    return { ...this.rect };
  }

  /** The document this element belongs to (the shim keeps one current document). */
  get ownerDocument(): FakeDocument | null {
    return FakeDocument.current;
  }

  /**
   * Keyboard-focused marker a test can set, so `:focus-visible` behaves like a
   * browser: mouse focus does not match it, Tab focus does.
   */
  focusVisible = false;

  matches(selector: string): boolean {
    return selector === ':focus-visible' ? this.focusVisible : false;
  }

  setBoundingRect(rect: Partial<{ left: number; top: number; width: number; height: number }>): void {
    this.rect = {
      ...this.rect,
      ...rect,
      right: (rect.left ?? this.rect.left) + (rect.width ?? this.rect.width),
      bottom: (rect.top ?? this.rect.top) + (rect.height ?? this.rect.height),
    };
  }

  /** Number of direct children, for structural assertions. */
  get childCount(): number {
    return this.childNodes.length;
  }
}

/** Match the small selector subset the UI and tests use. */
function matches(element: FakeElement, selector: string): boolean {
  if (selector.startsWith('.')) {
    return element.className.split(/\s+/).includes(selector.slice(1));
  }

  // `tag[attr]`, `tag[attr="value"]`, `[attr]`, `[attr="value"]`
  const compound = /^(?:([a-z]+))?\[([\w-]+)(?:="([^"]*)")?\]$/i.exec(selector);
  if (compound) {
    const [, tag, name, value] = compound;
    if (tag && element.tagName.toLowerCase() !== tag.toLowerCase()) return false;
    const actual = name.startsWith('data-')
      ? element.dataset[name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())]
      : element.getAttribute(name);
    return value === undefined ? actual !== undefined : actual === value;
  }

  return element.tagName.toLowerCase() === selector.toLowerCase();
}

/** The fake document. */
export class FakeDocument extends FakeEventTarget {
  /** The most recently constructed document; lets nodes resolve body without a global. */
  static current: FakeDocument | null = null;
  readonly head: FakeElement;
  readonly body: FakeElement;
  readonly documentElement: FakeElement;
  activeElement: FakeElement | null = null;
  defaultView: {
    innerWidth: number;
    innerHeight: number;
    devicePixelRatio: number;
    addEventListener: FakeEventTarget['addEventListener'];
    removeEventListener: FakeEventTarget['removeEventListener'];
    dispatchEvent: FakeEventTarget['dispatchEvent'];
    matchMedia: (query: string) => { matches: boolean };
  } | null;

  constructor() {
    super();
    FakeDocument.current = this;
    this.documentElement = new FakeElement('html');
    this.head = new FakeElement('head');
    this.body = new FakeElement('body');
    this.documentElement.append(this.head, this.body);

    const view = new FakeEventTarget();
    this.defaultView = {
      innerWidth: 1024,
      innerHeight: 768,
      devicePixelRatio: 1,
      addEventListener: view.addEventListener.bind(view),
      removeEventListener: view.removeEventListener.bind(view),
      dispatchEvent: view.dispatchEvent.bind(view),
      matchMedia: () => ({ matches: false }),
    };
  }

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName);
  }

  createTextNode(text: string): FakeText {
    return new FakeText(text);
  }

  createDocumentFragment(): FakeFragment {
    return new FakeFragment();
  }

  /** Look up an element by its `id` attribute (used by style injection). */
  getElementById(id: string): FakeElement | null {
    const walk = (node: FakeElement): FakeElement | null => {
      for (const child of node.children) {
        if (child.id === id || child.getAttribute('id') === id) return child;
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(this.documentElement);
  }

  querySelector(selector: string): any {
    if (matches(this.head, selector)) return this.head;
    if (matches(this.body, selector)) return this.body;
    return this.body.querySelector(selector) ?? this.head.querySelector(selector);
  }

  querySelectorAll(selector: string): any[] {
    return [...this.head.querySelectorAll(selector), ...this.body.querySelectorAll(selector)];
  }
}

/** Install a fake `document`/`window` on the global object; returns a restore fn. */
export function installDom(): { document: FakeDocument; restore: () => void } {
  const doc = new FakeDocument();
  const globals = globalThis as Record<string, unknown>;
  const previousDocument = globals.document;
  const previousWindow = globals.window;
  const previousGetComputedStyle = globals.getComputedStyle;

  globals.document = doc;
  globals.window = {
    ...(doc.defaultView as object),
    document: doc,
    matchMedia: doc.defaultView?.matchMedia,
    addEventListener: doc.defaultView?.addEventListener,
    removeEventListener: doc.defaultView?.removeEventListener,
  };
  globals.getComputedStyle = () => ({ getPropertyValue: () => '' });

  return {
    document: doc,
    restore: () => {
      globals.document = previousDocument;
      globals.window = previousWindow;
      globals.getComputedStyle = previousGetComputedStyle;
    },
  };
}
