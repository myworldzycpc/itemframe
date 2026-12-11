/**
 * DOM helpers.
 *
 * The library must be embeddable in arbitrary pages, so every element it creates
 * is namespaced and every style is scoped. The original implementations used
 * bare `.slot`, `.count` and `.held` class names plus `body.mode-css3d` global
 * state, which inevitably collided with host pages; this module makes that
 * impossible by construction.
 */

/** Prefix for every class the library emits. */
export const DEFAULT_CLASS_PREFIX = 'if-';

/*
 * The prefix is fixed at build time.
 *
 * It used to be mutable so a host could avoid collisions, but that forced the
 * stylesheet to be assembled from JavaScript. The CSS now ships as a static file
 * (@itemframe/ui/style.css) whose selectors are written with this prefix, so the
 * prefix is part of the package contract rather than a runtime setting.
 */

/** Current class prefix. */
export function getClassPrefix(): string {
  return DEFAULT_CLASS_PREFIX;
}

/** Build a prefixed class name: `cls('slot')` → `if-slot`. */
export function cls(name: string): string {
  return `${DEFAULT_CLASS_PREFIX}${name}`;
}

/** Join prefixed class names, skipping falsy entries. */
export function clsx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).map((name) => cls(name as string)).join(' ');
}

/** Attributes accepted by {@link h}. */
export interface ElementProps {
  className?: string;
  /** Inline styles as an object; camelCase keys are accepted. */
  style?: Partial<Record<keyof CSSStyleDeclaration | string, string | number>>;
  /** Plain attributes (`data-*`, `aria-*`, `title`, ...). */
  attrs?: Record<string, string | number | boolean | null | undefined>;
  /** `dataset` entries become `data-*` attributes. */
  dataset?: Record<string, string>;
  /** Event handlers, keyed by event name without the `on` prefix. */
  on?: Record<string, EventListenerOrEventListenerObject>;
  /** Text content (escaped). */
  text?: string;
  /** Raw HTML; only use with trusted input. */
  html?: string;
}

/**
 * Create an element.
 *
 * Deliberately tiny: the UI builds a few hundred elements per screen, and a
 * virtual DOM would cost more than it saves. Fine-grained updates go through
 * explicit setters instead of diffing.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps = {},
  children: (Node | string | null | undefined)[] = [],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.className) el.className = props.className;
  if (props.style) {
    for (const [key, value] of Object.entries(props.style)) {
      if (value === undefined || value === null) continue;
      const property = key.startsWith('--') ? key : key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
      el.style.setProperty(property, String(value));
    }
  }
  if (props.attrs) {
    for (const [key, value] of Object.entries(props.attrs)) {
      if (value === undefined || value === null || value === false) continue;
      el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  if (props.dataset) {
    for (const [key, value] of Object.entries(props.dataset)) el.dataset[key] = value;
  }
  if (props.on) {
    for (const [event, handler] of Object.entries(props.on)) el.addEventListener(event, handler);
  }
  if (props.text !== undefined) el.textContent = props.text;
  if (props.html !== undefined) el.innerHTML = props.html;
  for (const child of children) {
    if (child === null || child === undefined) continue;
    el.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

/** Replace an element's children in one operation. */
export function replaceChildren(el: Element, children: (Node | string)[]): void {
  el.replaceChildren(...children);
}

/** Remove an element from the DOM if attached. */
export function removeElement(el: Element | null | undefined): void {
  el?.parentNode?.removeChild(el);
}

/** True when the document prefers reduced motion. */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Current device pixel ratio, clamped to a sane range. */
export function devicePixelRatio(): number {
  if (typeof window === 'undefined') return 1;
  return Math.min(4, Math.max(1, window.devicePixelRatio || 1));
}

/**
 * Track pointer movement with automatic cleanup.
 * Used by tooltips and the held-item ghost.
 */
export function trackPointer(
  target: EventTarget,
  handler: (event: PointerEvent) => void,
): () => void {
  const listener = handler as EventListener;
  target.addEventListener('pointermove', listener, { passive: true });
  return () => target.removeEventListener('pointermove', listener);
}

/** Create an object URL and revoke it when no longer needed. */
export function objectUrlFromBytes(bytes: Uint8Array, mime = 'image/png'): string {
  const blob = new Blob([bytes.slice().buffer], { type: mime });
  return URL.createObjectURL(blob);
}

/**
 * Measure the rendered scale of a GUI container.
 * The vanilla GUI is authored in 176×166 pixels and must scale as a unit.
 */
export function measureScale(container: Element, worldWidth: number): number {
  const rect = container.getBoundingClientRect();
  if (!rect.width || !worldWidth) return 1;
  return rect.width / worldWidth;
}
