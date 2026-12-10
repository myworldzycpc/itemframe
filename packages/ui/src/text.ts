/**
 * Text rendering for DOM based UI.
 *
 * The renderer draws to canvases, but titles, tooltips and the recipe book are
 * DOM, so text components need a DOM projection too. Two details matter for the
 * "Minecraft look":
 *
 * - the drop shadow is a hard 1px offset with no blur (`text-shadow: 1px 1px 0`),
 *   not a soft CSS shadow;
 * - obfuscated text (`§k`) must be re-randomised on an interval, because that is
 *   what the game does and ignoring it makes enchanted book names look wrong.
 */

import {
  resolveColor,
  resolveText,
  type Locale,
  type TextComponent,
  type TextRun,
  type TextStyle,
} from '@itemframe/core';
import { cls } from './dom.ts';

/** Options for {@link textToFragment}. */
export interface TextRenderOptions {
  readonly locale?: Locale;
  /**
   * Show the 1px drop shadow. Vanilla always does for in-world/GUI text; plain
   * mode is for dark-on-light surfaces such as modal bodies.
   */
  readonly shadow?: boolean;
  /** Extra class applied to every span. */
  readonly className?: string;
  /** Re-randomise obfuscated runs. Defaults to `true`. */
  readonly obfuscate?: boolean;
  readonly document?: Document;
}

const OBFUSCATION_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&*+-=?@^_';

/** Live obfuscated spans, so a single interval can repaint them all. */
const obfuscatedSpans = new Set<HTMLElement>();
let obfuscationTimer: ReturnType<typeof setInterval> | null = null;

function scramble(el: HTMLElement): void {
  const length = el.textContent?.length ?? 0;
  if (!length) return;
  let out = '';
  for (let i = 0; i < length; i++) {
    out += OBFUSCATION_CHARS[Math.floor(Math.random() * OBFUSCATION_CHARS.length)];
  }
  el.textContent = out;
}

function trackObfuscated(el: HTMLElement): void {
  obfuscatedSpans.add(el);
  if (obfuscationTimer) return;
  obfuscationTimer = setInterval(() => {
    for (const span of obfuscatedSpans) {
      if (!span.isConnected) {
        obfuscatedSpans.delete(span);
        continue;
      }
      scramble(span);
    }
    if (obfuscatedSpans.size === 0 && obfuscationTimer) {
      clearInterval(obfuscationTimer);
      obfuscationTimer = null;
    }
  }, 50);
}

/** Stop all obfuscation timers; used by tests and full teardown. */
export function stopObfuscation(): void {
  if (obfuscationTimer) clearInterval(obfuscationTimer);
  obfuscationTimer = null;
  obfuscatedSpans.clear();
}

/** Apply a run's style to a span, matching MC's rendering rules. */
function styleSpan(el: HTMLElement, style: TextStyle): void {
  const color = resolveColor(style.color);
  if (color) el.style.color = color;
  if (style.bold) el.style.fontWeight = 'bold';
  if (style.italic) el.style.fontStyle = 'italic';
  const decorations: string[] = [];
  if (style.underlined) decorations.push('underline');
  if (style.strikethrough) decorations.push('line-through');
  if (decorations.length) el.style.textDecoration = decorations.join(' ');
}

/** Convert resolved runs into spans. */
export function runsToFragment(
  runs: readonly TextRun[],
  options: TextRenderOptions = {},
): DocumentFragment {
  const doc = options.document ?? document;
  const fragment = doc.createDocumentFragment();
  for (const run of runs) {
    if (!run.text) continue;
    const span = doc.createElement('span');
    span.className = options.className ?? cls(options.shadow === false ? 'text-plain' : 'text');
    styleSpan(span, run);
    span.textContent = run.text;
    if (run.obfuscated && options.obfuscate !== false) trackObfuscated(span);
    fragment.append(span);
  }
  return fragment;
}

/** Render a text component into a fragment. */
export function textToFragment(
  component: TextComponent,
  options: TextRenderOptions = {},
): DocumentFragment {
  const runs = resolveText(component, {
    locale: options.locale,
    keybind: (key) => `<${key}>`,
    selector: (value) => value,
  });
  return runsToFragment(runs, options);
}

/** Render a text component into a fresh element. */
export function textElement(
  component: TextComponent,
  options: TextRenderOptions & { tag?: keyof HTMLElementTagNameMap } = {},
): HTMLElement {
  const doc = options.document ?? document;
  const el = doc.createElement(options.tag ?? 'span');
  el.append(textToFragment(component, options));
  return el;
}

/** Plain text projection, for `title` attributes and tests. */
export function plainTextOf(component: TextComponent, locale?: Locale): string {
  return resolveText(component, { locale })
    .map((run) => run.text)
    .join('');
}
