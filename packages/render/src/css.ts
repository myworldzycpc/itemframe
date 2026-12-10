/**
 * Injected stylesheet.
 *
 * The renderer builds plain DOM (no framework), so a tiny stylesheet is still
 * needed for the CSS 3D faces and for canvas smoothing. It is:
 *
 * - **prefixed** (`if-` by default) so it cannot collide with a host page;
 * - **inside `@layer itemframe`**, so unlayered host CSS always wins without
 *   specificity fights;
 * - **injected once**, keyed by a fixed element id, and tolerant of the library
 *   being loaded twice (the second copy sees the element and does nothing);
 * - **never injected at import time** — Node/SSR imports this module every test
 *   run and must not touch `document`.
 */

/** Default class-name prefix. */
export const DEFAULT_STYLE_PREFIX = 'if-';

/** Fixed id so multiple copies of the library share one `<style>` element. */
const STYLE_ELEMENT_ID = 'itemframe-styles';

let currentPrefix = DEFAULT_STYLE_PREFIX;
const injectedDocuments: Document[] = [];

/**
 * Normalise a prefix: accept `if` or `if-`, store `if-`.
 *
 * Rejects characters that would break out of a selector, because the prefix is
 * interpolated into CSS text unescaped.
 */
function normalizePrefix(prefix: string): string {
  const trimmed = prefix.trim().replace(/-+$/, '');
  if (!/^[a-zA-Z][a-zA-Z0-9]*(-[a-zA-Z0-9]+)*$/.test(trimmed)) {
    throw new Error(`Invalid style prefix "${prefix}": expected a CSS identifier such as "if"`);
  }
  return `${trimmed}-`;
}

/** The prefix new elements use. */
export function getStylePrefix(): string {
  return currentPrefix;
}

/**
 * Change the class prefix.
 *
 * Call this before creating any icons: already-built elements keep the prefix
 * they were created with. When a stylesheet is already injected its text is
 * regenerated in place, so new elements pick up the new prefix immediately.
 */
export function setStylePrefix(prefix: string): void {
  currentPrefix = normalizePrefix(prefix);
  for (const doc of injectedDocuments) {
    const element = doc.getElementById(STYLE_ELEMENT_ID);
    if (element) element.textContent = buildIconStyles(currentPrefix);
  }
}

/** Build the stylesheet text for a given prefix. */
export function buildIconStyles(prefix: string = currentPrefix): string {
  return `@layer itemframe {
  .${prefix}icon {
    position: relative;
    display: inline-block;
    width: 16px;
    height: 16px;
    line-height: 0;
    vertical-align: middle;
    image-rendering: pixelated;
  }
  .${prefix}icon-canvas {
    display: block;
    width: 100%;
    height: 100%;
    image-rendering: pixelated;
  }
  .${prefix}css3d {
    position: absolute;
    left: 50%;
    top: 50%;
    transform-origin: 50% 50%;
    pointer-events: none;
  }
  .${prefix}css3d-model {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 0;
    height: 0;
    transform-style: preserve-3d;
  }
  .${prefix}css3d-face {
    position: absolute;
    left: 0;
    top: 0;
    background-repeat: no-repeat;
    image-rendering: pixelated;
  }
  .${prefix}css3d-flat {
    position: absolute;
    inset: 0;
  }
  .${prefix}css3d-flat-layer {
    position: absolute;
    inset: 0;
    background-repeat: no-repeat;
    image-rendering: pixelated;
  }
}`;
}

/**
 * Inject the stylesheet into `doc` (defaults to the global document).
 *
 * No-op when already present, when there is no document, or once injected into
 * the same document. Safe to call on every `createElement`.
 */
export function ensureIconStyles(doc?: Document): void {
  const target = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!target || typeof target.createElement !== 'function') return;
  if (injectedDocuments.includes(target)) return;
  const existing = target.getElementById(STYLE_ELEMENT_ID);
  if (existing) {
    // Another copy of the library already injected the same stylesheet.
    injectedDocuments.push(target);
    return;
  }
  const style = target.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = buildIconStyles(currentPrefix);
  (target.head ?? target.documentElement).appendChild(style);
  injectedDocuments.push(target);
}

/** Remove the injected stylesheet (tests and teardown in embedded hosts). */
export function removeIconStyles(doc?: Document): void {
  const target = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!target) return;
  const existing = target.getElementById(STYLE_ELEMENT_ID);
  existing?.remove();
  const index = injectedDocuments.indexOf(target);
  if (index >= 0) injectedDocuments.splice(index, 1);
}
