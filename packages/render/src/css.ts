/**
 * Icon class names.
 *
 * The renderer builds plain DOM, and its (small) stylesheet is a static file now:
 * `@itemframe/render/style.css`, published next to the compiled output. Hosts import
 * it once:
 *
 * ```ts
 * import '@itemframe/render/style.css';
 * ```
 *
 * The prefix is part of the package contract (`if-`) because the static selectors
 * are written against it; it is no longer a runtime setting. A host that needs a
 * different prefix can post-process the CSS at build time.
 */

/** The class prefix the shipped stylesheet is written with. */
export const STYLE_PREFIX = 'if-';

/** The class prefix the renderer uses. */
export function getStylePrefix(): string {
  return STYLE_PREFIX;
}

/** Build a prefixed class name: `cls('icon')` → `if-icon`. */
export function cls(name: string): string {
  return `${STYLE_PREFIX}${name}`;
}
