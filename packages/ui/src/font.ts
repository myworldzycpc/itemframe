/**
 * Font stacks and per-font shadow offsets.
 *
 * A Minecraft name is not drawn by a single font. ASCII goes through the bitmap
 * sheet (`assets/minecraft/font/ascii.py`), which is the game's pixel font;
 * anything the sheet lacks — CJK, most of Unicode — falls through to Unifont.
 * That matters for the drop shadow. The bitmap glyphs are rasterised at one GUI
 * pixel per font pixel, so vanilla's fixed one-font-pixel shadow offset lands
 * exactly one GUI pixel down-right. Unifont glyphs are rasterised at half a GUI
 * pixel per font pixel, so the same one-font-pixel offset is only 0.5 GUI
 * pixels. A single CSS `text-shadow` on a whole string cannot express that:
 * "TNT矿车" needs a crisp 1px shadow under "TNT" and a thinner 0.5px one under
 * "矿车", which is exactly how the vanilla client renders it.
 *
 * This module therefore models the font choice as a stack of {@link FontSpec}
 * entries. Each spec claims a set of code points and carries its own shadow
 * offset (and optional extra scale). Text is segmented into same-font runs and
 * every run is projected to its own element with an inline `text-shadow`, so
 * both shadow widths appear in one string without shipping any font files: a
 * spec's `family` is only a CSS list. The default ASCII spec points at the
 * `--if-font` palette property, so hosts that theme `--if-font` keep working.
 */

/** One font in a stack; claims code points and owns their shadow offset. */
export interface FontSpec {
  /** Stable id, e.g. 'minecraft' or 'unifont'. */
  readonly id: string;
  /** CSS font-family list used for the glyphs this spec claims. */
  readonly family: string;
  /** True for codepoints this font should render. Default: everything. */
  readonly matches?: (codePoint: number) => boolean;
  /** Shadow offset in GUI pixels; 1 for the bitmap font, 0.5 for unifont. */
  readonly shadow?: number;
  /** Extra scale applied to the glyph size (defaults to 1). */
  readonly scale?: number;
}

/** An ordered list of fonts; the first match wins. */
export interface FontStack {
  /** Fonts in priority order. */
  readonly fonts: readonly FontSpec[];
  /** Font used for codepoints no spec claims (defaults to the last spec). */
  readonly fallback?: FontSpec;
}

/** A run of text that resolves to a single font. */
export interface FontSegment {
  readonly font: FontSpec;
  /** The exact substring this font renders. */
  text: string;
}

/**
 * The default ASCII face.
 *
 * `family` is `var(--if-font)` rather than a literal list on purpose: the
 * palette already owns the "Minecraft-ish" family stack, and an inline
 * `font-family` normally wins over the inherited `.if-root` rule. Pointing at
 * the property keeps a host's existing `--if-font` theme in effect instead of
 * freezing the default here. Code points below 0x80 are what the bitmap sheet
 * covers for the purpose of shadow resolution; everything else is Unifont.
 */
const MINECRAFT_ASCII: FontSpec = Object.freeze({
  id: 'minecraft',
  family: 'var(--if-font)',
  matches: (codePoint: number) => codePoint < 0x80,
  shadow: 1,
});

/**
 * The default Unicode face.
 *
 * No `matches`: it claims every code point the ASCII sheet did not, which is
 * how vanilla's fallback provider behaves. "Unifont Upper" is the separate
 * plane-mapped face; `var(--if-font)` is a last-resort fallback for machines
 * without either installed.
 */
const UNIFONT: FontSpec = Object.freeze({
  id: 'unifont',
  family: '"Unifont", "Unifont Upper", var(--if-font)',
  shadow: 0.5,
});

/**
 * The vanilla font pair: bitmap ASCII at a 1 GUI pixel shadow, Unifont at 0.5.
 *
 * This is the default for every renderer that does not supply its own stack,
 * which means a host gets the split-shadow behaviour by upgrading without
 * configuring anything.
 */
export const VANILLA_FONT_STACK: FontStack = Object.freeze({
  fonts: Object.freeze([MINECRAFT_ASCII, UNIFONT]),
  fallback: UNIFONT,
});

/**
 * Pick the first font in `stack` that claims `codePoint`.
 *
 * Order is the contract: the first spec whose `matches` accepts the code point
 * wins, and a spec without `matches` accepts everything. When no spec claims the
 * code point the explicit `fallback` is used, otherwise the last spec — so a
 * stack stays total even when the author lists no fallback.
 *
 * @throws RangeError when the stack has neither fonts nor a fallback.
 */
export function resolveFont(stack: FontStack, codePoint: number): FontSpec {
  for (const font of stack.fonts) {
    if (font.matches === undefined || font.matches(codePoint)) return font;
  }
  const fallback = stack.fallback ?? stack.fonts[stack.fonts.length - 1];
  if (!fallback) throw new RangeError('resolveFont: FontStack has no fonts and no fallback');
  return fallback;
}

/**
 * Split `text` into runs of the same resolved font, preserving order.
 *
 * Iteration is by code point (`for…of`), not UTF-16 unit, so astral characters
 * reach `matches` as a single value and are never cut in half. Adjacent code
 * points that resolve to the same spec share a run; a single-script string is
 * therefore one run, which keeps the common case to one element per styled run.
 */
export function segmentByFont(stack: FontStack, text: string): FontSegment[] {
  const segments: FontSegment[] = [];
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    const font = resolveFont(stack, codePoint);
    const last = segments[segments.length - 1];
    if (last && last.font === font) last.text += character;
    else segments.push({ font, text: character });
  }
  return segments;
}
