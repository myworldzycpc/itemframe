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
 *
 * Text is also split by font. Vanilla draws ASCII with its bitmap sheet (one GUI
 * pixel per glyph pixel, a 1px shadow) and everything else with Unifont (half a
 * GUI pixel per glyph pixel, a 0.5px shadow), so "TNT矿车" needs two different
 * shadow offsets in one string. `./font.ts` models that stack; this module
 * segments each run and emits one span per segment carrying only
 * `data-font="ascii"|"unicode"`. The face and its shadow offset are CSS rules
 * (`.if-text[data-font=...]`), so hosts can retheme them without patching JS.
 * Custom stacks (ids other than the built-ins) still write their own inline
 * declarations, because their families are runtime values.
 */

import {
  resolveColor,
  resolveText,
  type Locale,
  type TextComponent,
  type TextRun,
  type TextStyle,
} from '@itemframe/core';
import { VANILLA_FONT_STACK, segmentByFont, type FontSpec, type FontStack } from './font.ts';
import { cls, clsx } from './dom.ts';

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
  /**
   * Font stack used to segment text, giving each font its own shadow offset.
   * Defaults to {@link VANILLA_FONT_STACK}: 1px shadow for ASCII, 0.5px for
   * everything else.
   */
  readonly fonts?: FontStack;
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

/** Font ids whose face/shadow/scale are defined by the stylesheet. */
const CSS_FONTS: ReadonlySet<string> = new Set(['ascii', 'unicode']);

/**
 * Style one font segment.
 *
 * The built-in faces are pure CSS: the span only carries `data-font`, and
 * `.if-text[data-font="ascii"]` / `["unicode"]` own the family and the 1px /
 * 0.5px shadow offsets. A custom {@link FontStack} entry still writes inline
 * declarations, because its family and shadow are runtime values the sheet
 * cannot know about.
 */
function styleFont(el: HTMLElement, font: FontSpec, options: TextRenderOptions): void {
  if (CSS_FONTS.has(font.id)) return;
  el.style.fontFamily = font.family;
  const scale = font.scale ?? 1;
  if (scale !== 1) el.style.fontSize = `calc(${scale} * 1em)`;
  // Plain mode (`shadow: false`) must not write an inline shadow at all: the
  // `text-plain` class already says `text-shadow: none`, and any inline value
  // would win over it.
  if (font.shadow !== undefined && options.shadow !== false) {
    el.style.textShadow = `${font.shadow}px ${font.shadow}px var(--if-shadow)`;
  }
}

/** Convert resolved runs into spans. */
export function runsToFragment(
  runs: readonly TextRun[],
  options: TextRenderOptions = {},
): DocumentFragment {
  const doc = options.document ?? document;
  const fonts = options.fonts ?? VANILLA_FONT_STACK;
  // The base `if-text` class is always present so the `[data-font]` stylesheet
  // rules match; plain mode adds its no-shadow variant on top. A caller class is
  // appended verbatim (preset BEM names already carry their own prefix).
  const base = options.shadow === false ? clsx('text', 'text-plain') : cls('text');
  const className = options.className ? `${base} ${options.className}` : base;
  const fragment = doc.createDocumentFragment();
  for (const run of runs) {
    if (!run.text) continue;
    // One span per font segment, because the shadow offset belongs to the font
    // and not to the run. A single-script run still produces exactly one span,
    // so the DOM stays as small as it was before font stacks existed.
    for (const segment of segmentByFont(fonts, run.text)) {
      const span = doc.createElement('span');
      span.className = className;
      styleSpan(span, run);
      styleFont(span, segment.font, options);
      // Stable hook for tests and hosts that want to target one face; the text
      // itself stays untouched.
      span.dataset.font = segment.font.id;
      span.textContent = segment.text;
      if (run.obfuscated && options.obfuscate !== false) trackObfuscated(span);
      fragment.append(span);
    }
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
