/**
 * Stylesheet attachment.
 *
 * The library's visual rules live in a real CSS file, `@itemframe/ui/style.css`.
 * Keeping them out of the JavaScript bundle means the browser caches them, a page
 * can override them with ordinary cascade rules, and nothing has to be rebuilt from
 * a template string at runtime.
 *
 * Hosts with a bundler just import the file:
 *
 * ```ts
 * import '@itemframe/ui/style.css';
 * ```
 *
 * Hosts that serve the CSS themselves (or inject it from a string they fetched) can
 * use the helpers below. They attach a single `<style>` element per document and are
 * idempotent, so a hot reload can detach and re-attach.
 */

/** Attribute marking the element this module manages. */
const STYLE_KEY_ATTRIBUTE = 'data-itemframe-styles';

/** Inject a stylesheet into `doc` once per key. Repeated calls are no-ops. */
export function injectStylesheet(doc: Document, cssText: string, key = 'itemframe'): void {
  if (doc.querySelector(`style[${STYLE_KEY_ATTRIBUTE}="${key}"]`)) return;
  const style = doc.createElement('style');
  style.setAttribute(STYLE_KEY_ATTRIBUTE, key);
  style.textContent = cssText;
  (doc.head ?? doc.documentElement).append(style);
}

/** Remove an injected stylesheet (tests, hot reload, tear-down). */
export function removeStylesheet(doc: Document, key = 'itemframe'): void {
  doc.querySelector(`style[${STYLE_KEY_ATTRIBUTE}="${key}"]`)?.remove();
}
