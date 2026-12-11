/**
 * Preset stylesheets.
 *
 * The `@itemframe/ui` stylesheet covers the generic widgets. Presets add their own
 * chrome (a recipe book's tab strip, a creative menu's scrollbar) and that chrome
 * belongs in CSS too: a page must be able to restyle a preset by targeting a class,
 * not by fighting inline styles.
 *
 * Each preset ships its CSS as a string and injects it once per document. The
 * stylesheet is keyed so two presets cannot clobber each other, and dynamic values
 * (coordinates, the scrollbar position) travel through custom properties that the
 * preset sets with `style.setProperty`.
 */

const injected = new WeakMap<Document, Set<string>>();

/** Inject `css` once per document under `key`. Safe to call repeatedly. */
export function injectPresetStyles(doc: Document, key: string, css: string): void {
  const keys = injected.get(doc) ?? new Set<string>();
  if (keys.has(key)) return;
  keys.add(key);
  injected.set(doc, keys);
  const style = doc.createElement('style');
  style.setAttribute('data-itemframe-preset', key);
  style.textContent = css;
  (doc.head ?? doc.documentElement).append(style);
}

/** Remove one preset's stylesheet (tests and hot reload). */
export function removePresetStyles(doc: Document, key: string): void {
  doc.querySelector(`style[data-itemframe-preset="${key}"]`)?.remove();
  injected.get(doc)?.delete(key);
}
