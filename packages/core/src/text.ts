/**
 * Text components.
 *
 * Minecraft's JSON text format (`{"text": ...}`, `{"translate": ...}`,
 * `extra`, style flags, `§` legacy codes) is the single source of truth for
 * every label in ItemFrame: item names, tooltips, GUI titles, recipe book
 * categories. Rendering belongs to `@itemframe/render` / `@itemframe/ui`; this
 * module only *resolves* components into a flat list of styled runs, so the
 * same tree can be painted to a canvas, emitted as DOM, or asserted in tests.
 */

import type { Locale } from './locale.ts';

/** Colour accepted by text components: a vanilla name or `#rrggbb`. */
export type TextColor = string;

/** Style flags shared by every component. */
export interface TextStyle {
  color?: TextColor;
  bold?: boolean;
  italic?: boolean;
  underlined?: boolean;
  strikethrough?: boolean;
  obfuscated?: boolean;
  /** Font id; `minecraft:default` or a custom bitmap font. */
  font?: string;
}

/** A resolved, single-style piece of text. */
export interface TextRun extends TextStyle {
  text: string;
}

/** Click action attached to a component. */
export interface ClickEvent {
  action:
    | 'open_url'
    | 'open_file'
    | 'run_command'
    | 'suggest_command'
    | 'change_page'
    | 'copy_to_clipboard';
  value: string;
}

/** Hover content: either plain text or an item tooltip. */
export type HoverEvent =
  | { action: 'show_text'; contents: TextComponent }
  | { action: 'show_item'; contents: { id: string; count?: number; components?: string } }
  | { action: 'show_entity'; contents: { type: string; id?: string; name?: TextComponent } };

/** Object form of a JSON text component. */
export interface TextComponentObject extends TextStyle {
  text?: string;
  translate?: string;
  with?: TextComponent[];
  fallback?: string;
  keybind?: string;
  score?: { name: string; objective: string; value?: string };
  selector?: string;
  nbt?: string;
  extra?: TextComponent[];
  clickEvent?: ClickEvent;
  hoverEvent?: HoverEvent;
}

/** Any accepted component input. */
export type TextComponent = string | TextComponentObject | readonly TextComponent[];

/** Vanilla's 16-colour palette, keyed by component colour name. */
export const TEXT_COLORS: Readonly<Record<string, string>> = Object.freeze({
  black: '#000000',
  dark_blue: '#0000aa',
  dark_green: '#00aa00',
  dark_aqua: '#00aaaa',
  dark_red: '#aa0000',
  dark_purple: '#aa00aa',
  gold: '#ffaa00',
  gray: '#aaaaaa',
  dark_gray: '#555555',
  blue: '#5555ff',
  green: '#55ff55',
  aqua: '#55ffff',
  red: '#ff5555',
  light_purple: '#ff55ff',
  yellow: '#ffff55',
  white: '#ffffff',
});

/** Map from `§` code to component colour name (`§0` → `black`). */
const LEGACY_COLORS: Readonly<Record<string, string>> = Object.freeze({
  '0': 'black',
  '1': 'dark_blue',
  '2': 'dark_green',
  '3': 'dark_aqua',
  '4': 'dark_red',
  '5': 'dark_purple',
  '6': 'gold',
  '7': 'gray',
  '8': 'dark_gray',
  '9': 'blue',
  a: 'green',
  b: 'aqua',
  c: 'red',
  d: 'light_purple',
  e: 'yellow',
  f: 'white',
});

/** Names accepted by `color`, including `reset`. */
export const RESET_COLOR = 'reset';

/** Resolve a component colour to a CSS colour string. */
export function resolveColor(color: string | undefined): string | undefined {
  if (!color) return undefined;
  return TEXT_COLORS[color] ?? color;
}

/** Context needed to resolve translatable components. */
export interface TextResolveContext {
  readonly locale?: Locale;
  /** Custom keybind formatter; defaults to `<key>`. */
  readonly keybind?: (key: string) => string;
  /** Custom selector formatter; defaults to `<selector>`. */
  readonly selector?: (value: string) => string;
}

/**
 * Flatten any component tree into styled runs.
 *
 * Style inheritance follows vanilla: a child inherits its parent's style, and an
 * explicit `false` on a boolean flag *removes* the inherited decoration (that is
 * why `bold: false` is meaningful, not just noise).
 */
export function resolveText(component: TextComponent, context: TextResolveContext = {}): TextRun[] {
  const runs: TextRun[] = [];
  visit(component, {}, context, runs);
  return mergeRuns(runs);
}

function visit(
  component: TextComponent,
  inherited: TextStyle,
  context: TextResolveContext,
  out: TextRun[],
): void {
  if (component === null || component === undefined) return;

  if (typeof component === 'string') {
    appendLegacy(component, inherited, out);
    return;
  }

  if (isComponentArray(component)) {
    for (const child of component) visit(child, inherited, context, out);
    return;
  }

  const object = component as TextComponentObject;
  const style = mergeStyle(inherited, object);
  let content: string | undefined;

  if (object.text !== undefined) {
    content = object.text;
  } else if (object.translate !== undefined) {
    content = translateComponent(object, context);
  } else if (object.keybind !== undefined) {
    content = (context.keybind ?? ((key: string) => `<${key}>`))(object.keybind);
  } else if (object.selector !== undefined) {
    content = (context.selector ?? ((value: string) => `<${value}>`))(object.selector);
  } else if (object.score !== undefined) {
    content = object.score.value ?? `<${object.score.name}:${object.score.objective}>`;
  } else if (object.nbt !== undefined) {
    content = `<nbt:${object.nbt}>`;
  }

  if (content !== undefined) appendLegacy(content, style, out);

  if (object.extra) {
    for (const child of object.extra) visit(child, style, context, out);
  }
}

/**
 * `Array.isArray` does not narrow `readonly T[]`, so the component union needs
 * its own guard. Localised here so the public types stay immutable.
 */
function isComponentArray(value: unknown): value is readonly TextComponent[] {
  return Array.isArray(value);
}

function translateComponent(
  component: TextComponentObject & { translate?: string },
  context: TextResolveContext,
): string {
  const key = component.translate ?? '';
  const locale = context.locale;
  if (!locale) return component.fallback ?? key;

  const args = (component.with ?? []).map((child) => plainText(child, context));
  if (locale.has(key)) {
    return locale.translate(key, args);
  }
  if (component.fallback !== undefined) {
    return args.length ? formatFallback(component.fallback, args) : component.fallback;
  }
  return key;
}

function formatFallback(template: string, args: readonly string[]): string {
  let index = 0;
  return template.replace(/%s/g, (match) => {
    const value = args[index];
    index += 1;
    return value === undefined ? match : value;
  });
}

/** Resolve a component and strip all styling — handy for `title` attributes. */
export function plainText(component: TextComponent, context: TextResolveContext = {}): string {
  return resolveText(component, context)
    .map((run) => run.text)
    .join('');
}

/**
 * Parse vanilla `§` formatting codes into runs.
 * Colours reset the style; `§r` resets everything.
 */
export function appendLegacy(text: string, base: TextStyle, out: TextRun[]): void {
  if (!text.includes('\u00a7')) {
    if (text) out.push({ ...base, text });
    return;
  }
  let style: TextStyle = { ...base };
  let buffer = '';
  const flush = () => {
    if (buffer) out.push({ ...style, text: buffer });
    buffer = '';
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char !== '\u00a7' || i + 1 >= text.length) {
      buffer += char;
      continue;
    }
    const code = text[++i].toLowerCase();
    const color = LEGACY_COLORS[code];
    if (color) {
      flush();
      // A colour code clears decorations, exactly like the vanilla client.
      style = { ...base, color };
      continue;
    }
    switch (code) {
      case 'k':
        flush();
        style = { ...style, obfuscated: true };
        break;
      case 'l':
        flush();
        style = { ...style, bold: true };
        break;
      case 'm':
        flush();
        style = { ...style, strikethrough: true };
        break;
      case 'n':
        flush();
        style = { ...style, underlined: true };
        break;
      case 'o':
        flush();
        style = { ...style, italic: true };
        break;
      case 'r':
        flush();
        style = { ...base };
        break;
      default:
        // Unknown code: keep the literal text rather than swallowing it.
        buffer += `\u00a7${text[i]}`;
    }
  }
  flush();
}

function mergeStyle(parent: TextStyle, child: TextComponentObject): TextStyle {
  const style: TextStyle = { ...parent };
  const assign = <K extends keyof TextStyle>(key: K) => {
    const value = child[key as keyof TextComponentObject] as TextStyle[K] | undefined;
    if (value !== undefined) style[key] = value;
  };
  assign('color');
  assign('bold');
  assign('italic');
  assign('underlined');
  assign('strikethrough');
  assign('obfuscated');
  assign('font');
  return style;
}

/** Coalesce adjacent runs with identical styling. */
export function mergeRuns(runs: readonly TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = out[out.length - 1];
    if (last && sameStyle(last, run)) {
      last.text += run.text;
    } else {
      out.push({ ...run });
    }
  }
  return out;
}

function sameStyle(a: TextStyle, b: TextStyle): boolean {
  return (
    a.color === b.color &&
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underlined === b.underlined &&
    a.strikethrough === b.strikethrough &&
    a.obfuscated === b.obfuscated &&
    a.font === b.font
  );
}

/** Style flags rendered as CSS declarations (used by DOM based UI). */
export function styleToCss(style: TextStyle): Record<string, string> {
  const css: Record<string, string> = {};
  const color = resolveColor(style.color);
  if (color) css.color = color;
  if (style.bold) css.fontWeight = 'bold';
  if (style.italic) css.fontStyle = 'italic';
  const decorations: string[] = [];
  if (style.underlined) decorations.push('underline');
  if (style.strikethrough) decorations.push('line-through');
  if (decorations.length) css.textDecoration = decorations.join(' ');
  return css;
}
