/**
 * The creative-inventory preset's stylesheet.
 *
 * The preset used to paint itself with inline styles (`el.style.left = '27px'`,
 * `el.style.backgroundImage = …`, `el.style.display = …`), which made every part of
 * the reconstructed vanilla menu impossible to restyle: inline declarations beat
 * any selector short of `!important`. The library's rule is the opposite — *CSS
 * owns every visual decision, JS owns only the values CSS cannot know* (a sprite
 * URL resolved by the host, a tab's page position, the scrollbar thumb's travel,
 * the GUI scale). Those values travel through custom properties that the preset
 * writes with `style.setProperty`; the rules below read them with `var()`. The
 * result is that a page can move, resize, hide or reskin any part of the menu by
 * loading one stylesheet after this one, no `!important`, no runtime hooks.
 *
 * Two kinds of "dynamic" value exist, and they are deliberately different:
 *
 * - **state** is a class or data attribute (`data-visible`, `[aria-selected]`,
 *   `data-locked`, `data-enabled`, `.is-hover`), so the browser can also express
 *   states CSS knows better than JS — `:hover`, `:focus-visible`, `:disabled`;
 * - **geometry/content** is a custom property (`--if-x`, `--if-y`, `--if-scale`,
 *   `--if-texture`, `--if-texture-selected`…), because only the JS knows the tab
 *   page, the resolved sprite URL or the current zoom.
 *
 * What a page can override (all selectors and variables are public):
 *
 * - layout: the authored `195px` / `216px` boxes and every part's `left`/`top`
 *   are plain CSS; the runtime positions are `--if-x` / `--if-y` (tab strip,
 *   authored slot grid) and `--if-scroller-top` (thumb travel);
 * - scale: `--if-scale` (the preset writes it; setting it from CSS pins the menu);
 * - artwork: `--if-texture` (every sprite: panel sheet, tabs, slots, scrollbar,
 *   pager buttons), `--if-texture-size` (the cropped 256×256 panel sheet),
 *   `--if-texture-selected`, `--if-texture-hover` and `--if-texture-disabled`;
 * - state hooks: `[data-visible="true"]`, `[data-enabled="false"]`,
 *   `[data-locked="true"]`, `[aria-selected="true"]`, `.is-hover`;
 * - palette: text/shadows use `var(--if-shadow, #3f3f3f)` from the shared palette,
 *   so a theme that recolours `@itemframe/ui` recolours the menu too.
 *
 * The rules live in `@layer itemframe` like the shared stylesheet: unlayered host
 * CSS (the usual way a page themes a library) wins without specificity games.
 * Every selector is scoped under `.if-preset-creative`, so two creative menus, or
 * a creative menu next to a recipe book, cannot affect each other.
 *
 * Textures are per-element variables rather than one shared variable because the
 * sprite id depends on the element: the panel sheet follows the active tab, a tab
 * has a selected and an unselected variant, a highlight has a back/front variant.
 * Resolving both variants of a tab-button or pager sprite and letting CSS pick by
 * `[aria-selected]` / `:hover` / `:disabled` is what removes the old JS hover
 * bookkeeping (`previousHovered`, `nextHovered`) entirely.
 */

import { cls } from '@itemframe/ui';

import { injectPresetStyles } from './preset-styles.ts';

/**
 * Key of the creative stylesheet in `style[data-itemframe-preset]`.
 *
 * Exported so tests (and a host that wants to remove hot-reloaded chrome) can
 * find exactly this stylesheet without guessing at `removePresetStyles`' contract.
 */
export const CREATIVE_STYLES_KEY = 'creative-inventory';

/**
 * Build the creative-inventory CSS.
 *
 * Built lazily (and on every call) so the class prefix from `cls()` is respected:
 * a host that calls `setClassPrefix` before creating the preset gets a stylesheet
 * whose selectors match the classes the preset emits.
 */
export function creativeCss(): string {
  const root = `.${cls('preset-creative')}`;
  /** A scoped child selector: two classes, so it outranks the single-class rules of the shared UI sheet. */
  const part = (name: string): string => `${root} .${cls(`preset-creative__${name}`)}`;
  /** An unscoped child selector, for a part nested inside another part. */
  const child = (name: string): string => `.${cls(`preset-creative__${name}`)}`;

  return `
@layer itemframe {
  /*
   * The outer box reserves the scaled footprint.
   *
   * The menu is authored in GUI pixels and scaled with a transform. A transformed
   * child does not contribute its *scaled* size to normal document flow, so the
   * root has to reserve width × scale itself — the same contract as the shared
   * .if-screen. Without it a static page that stacks the menu under other content
   * overlaps it as soon as the scale is not 1.
   */
  ${root} {
    position: relative;
    width: calc(195px * var(--if-scale, 1));
    height: calc(216px * var(--if-scale, 1));
    image-rendering: pixelated;
    user-select: none;
    -webkit-user-select: none;
    font-family: "Minecraft", "Unifont", monospace;
    line-height: 1;
    color: #404040;
  }

  /*
   * The authored-size layer. Everything inside it is positioned in GUI pixels;
   * the layer is the only element that scales. Keeping the transform here (and
   * the authored geometry inside) is what lets --if-scale be a plain number:
   * no rule has to multiply coordinates by the scale.
   */
  ${part('layer')} {
    position: absolute;
    left: 0;
    top: 0;
    width: 195px;
    height: 216px;
    transform: scale(var(--if-scale, 1));
    transform-origin: 0 0;
    image-rendering: pixelated;
  }

  /* .creative-shell { width: 195px; height: 216px } */
  ${part('shell')} {
    position: relative;
    width: 195px;
    height: 216px;
  }

  /* .creative-pager { width: 195px; height: 24px } — above the stage. */
  ${part('pager')} {
    position: absolute;
    left: 0;
    top: 0;
    width: 195px;
    height: 24px;
  }

  /* .creative-page-label { top: 6px } */
  ${part('page-label')} {
    position: absolute;
    left: 0;
    right: 0;
    top: 6px;
    text-align: center;
    color: #ffffff;
    font-family: "Minecraft", "Unifont", monospace;
    font-size: 9px;
    line-height: 12px;
    letter-spacing: 1px;
    text-shadow: 1px 1px 0 var(--if-shadow, #3f3f3f);
    pointer-events: none;
  }

  /*
   * .creative-page-button { top: 3px; width: 18px; height: 18px }
   *
   * The button is a 9-slice "widget button" sprite: a 3 px border image whose
   * *source* is the resolved texture. Three variants exist as variables and the
   * pseudo-classes below choose between them, which is why the preset no longer
   * tracks hover in JS.
   */
  ${part('page-button')} {
    position: absolute;
    top: 3px;
    width: 18px;
    height: 18px;
    box-sizing: border-box;
    padding: 0;
    border: 3px solid transparent;
    border-image-source: var(--if-texture, none);
    border-image-slice: 3 fill;
    border-image-repeat: stretch;
    border-image-width: 3;
    background: transparent;
    color: #ffffff;
    font-family: "Minecraft", "Unifont", monospace;
    font-size: 10px;
    line-height: 10px;
    text-align: center;
    text-shadow: 1px 1px 0 var(--if-shadow, #3f3f3f);
    image-rendering: pixelated;
    cursor: pointer;
  }

  ${part('page-button')}[data-creative-page="previous"] {
    left: 0;
  }

  ${part('page-button')}[data-creative-page="next"] {
    right: 0;
  }

  ${part('page-button')}:hover:not(:disabled) {
    border-image-source: var(--if-texture-hover, var(--if-texture, none));
  }

  ${part('page-button')}:disabled {
    border-image-source: var(--if-texture-disabled, none);
    color: #a0a0a0;
    cursor: default;
  }

  ${part('page-button')}:focus-visible {
    outline: 2px solid #ffffff;
    outline-offset: 1px;
  }

  /* .creative-stage { width: 195px; height: 192px } — tabs attach to the stage. */
  ${part('stage')} {
    position: absolute;
    left: 0;
    top: 24px;
    width: 195px;
    height: 192px;
  }

  /*
   * .creative-panel { left: 0; top: 28px; width: 195px; height: 136px }
   *
   * The sheet is 256×256 with the artwork in the top-left corner, so the box
   * crops it via --if-texture-size instead of stretching it (stretching would
   * desynchronise the artwork from the slot overlay). The sheet changes per tab:
   * the preset writes the resolved URL to --if-texture.
   *
   * Unselected tabs poke out from behind the panel; the selected one is above it.
   */
  ${part('panel')} {
    position: absolute;
    left: 0;
    top: 28px;
    width: 195px;
    height: 136px;
    background-image: var(--if-texture, none);
    background-size: var(--if-texture-size, 256px 256px);
    background-repeat: no-repeat;
    background-position: 0 0;
    image-rendering: pixelated;
    z-index: 1;
  }

  /* .creative-title { left: 8px; top: 6px } */
  ${part('title')} {
    position: absolute;
    left: 8px;
    top: 6px;
    font-family: "Minecraft", "Unifont", monospace;
    font-size: 8px;
    line-height: 8px;
    letter-spacing: 1px;
    color: #404040;
    pointer-events: none;
    z-index: 2;
  }

  /* .creative-search { left: 82px; top: 6px; width: 80px; height: 9px } */
  ${part('search')} {
    position: absolute;
    left: 82px;
    top: 6px;
    width: 80px;
    height: 9px;
    padding: 0;
    border: 0;
    outline: 0;
    background: transparent;
    color: #ffffff;
    caret-color: #ffffff;
    font-family: "Minecraft", "Unifont", monospace;
    font-size: 8px;
    line-height: 9px;
    text-shadow: 1px 1px 0 var(--if-shadow, #3f3f3f);
    z-index: 5;
    display: none;
  }

  ${part('search')}[data-visible="true"] {
    display: block;
  }

  ${part('search')}:focus {
    outline: none;
  }

  /*
   * Slot layers.
   *
   * Authored-size boxes that only contain their slots. 'display: contents' is
   * load-bearing, not cosmetic: a full-panel overlay box would sit on top of the
   * grid and swallow every pointer event (the original page's bug). With
   * 'contents' the layer generates no box at all, so the only hit targets are the
   * slot widgets — and no ancestor opts out of hit testing.
   */
  ${part('grid')},
  ${part('main')} {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: none;
  }

  ${part('grid')}[data-visible="true"],
  ${part('main')}[data-visible="true"] {
    display: contents;
  }

  /* The hotbar row is painted on every creative panel sheet, so it is always on. */
  ${part('hotbar')} {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: contents;
  }

  /*
   * Tab buttons: .creative-tab { width: 26px; height: 32px }
   *
   * Position is authored by the layout pass through --if-x/--if-y (the strip is
   * paged, so x depends on the tab page). The sprite has a selected and an
   * unselected variant; [aria-selected] picks between the two variables, which
   * keeps selection styling in CSS.
   */
  ${part('tab')} {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    width: 26px;
    height: 32px;
    padding: 0;
    border: 0;
    background-color: transparent;
    background-image: var(--if-texture, none);
    background-repeat: no-repeat;
    background-size: 26px 32px;
    image-rendering: pixelated;
    cursor: pointer;
    display: none;
    z-index: 2;
  }

  ${part('tab')}[data-visible="true"] {
    display: block;
  }

  ${part('tab')}[aria-selected="true"] {
    background-image: var(--if-texture-selected, var(--if-texture, none));
    z-index: 3;
  }

  ${part('tab')}:hover:not([aria-selected="true"]) {
    filter: brightness(1.08);
  }

  ${part('tab')}:focus-visible {
    outline: 2px solid #ffffff;
    outline-offset: -2px;
  }

  /* .creative-tab-icon { left: 5px; top: 9px } / .bottom { top: 7px } */
  ${part('tab-icon')} {
    position: absolute;
    left: 5px;
    top: 9px;
    width: 16px;
    height: 16px;
    pointer-events: none;
  }

  ${part('tab')}[data-sprite-row="bottom"] ${child('tab-icon')} {
    top: 7px;
  }

  /*
   * .creative-scroller { left: 175px; top: 18px; width: 12px; height: 112px }
   *
   * The visible thumb is the *child*; the track is the drag surface. Only the
   * thumb's 'top' is dynamic (--if-scroller-top, set by renderScroller).
   */
  ${part('scroller')} {
    position: absolute;
    left: 175px;
    top: 18px;
    width: 12px;
    height: 112px;
    z-index: 6;
    cursor: pointer;
    display: none;
  }

  ${part('scroller')}[data-visible="true"] {
    display: block;
  }

  ${part('scroller')}[data-enabled="false"] {
    cursor: default;
  }

  /*
   * The 12×15 thumb sprite never stretches: vanilla *moves* it along the 112 px
   * track. The authored size lives here and only --if-scroller-top changes, so
   * the "travel without stretching" property is enforced by the stylesheet.
   */
  ${part('scroller-handle')} {
    position: absolute;
    left: 0;
    top: var(--if-scroller-top, 0px);
    width: 12px;
    height: 15px;
    background-image: var(--if-texture, none);
    background-repeat: no-repeat;
    background-size: 12px 15px;
    image-rendering: pixelated;
    pointer-events: none;
  }

  ${part('scroller')}[data-enabled="false"] ${child('scroller-handle')} {
    background-image: var(--if-texture-disabled, none);
  }

  /*
   * Slot chrome: vanilla draws the 18×18 'slot' sprite one pixel outside the
   * 16×16 item box and the two 24×24 highlight sprites four pixels outside it.
   * The item widget itself is positioned by the shared .if-slot rules from
   * --if-x/--if-y; this rule only adds the sprite background.
   */
  ${part('slot')} {
    background-image: var(--if-texture, none);
    background-repeat: no-repeat;
    background-size: 18px 18px;
    background-position: -1px -1px;
    cursor: pointer;
  }

  ${part('slot-highlight')} {
    position: absolute;
    left: -4px;
    top: -4px;
    width: 24px;
    height: 24px;
    background-image: var(--if-texture, none);
    background-repeat: no-repeat;
    background-size: 24px 24px;
    image-rendering: pixelated;
    pointer-events: none;
    display: none;
  }

  /*
   * Hover/focus shows the overlay. Both ':hover' and the '.is-hover' class are
   * honoured: the pseudo-class does the work in a browser, while the class is the
   * explicit state hook the preset also toggles for hosts that need to drive it
   * (this is why the old JS 'style.display' bookkeeping is gone: the visual state
   * is a class/selector now, not an inline style).
   */
  ${part('slot')}:hover > ${child('slot-highlight')},
  ${part('slot')}:focus-visible > ${child('slot-highlight')},
  ${part('slot')}.is-hover > ${child('slot-highlight')} {
    display: block;
  }

  /* Lock overlay for mode: 'unlocked' pickers. */
  ${part('lock')} {
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    pointer-events: none;
    z-index: 5;
    display: none;
  }

  ${part('slot')}[data-locked="true"] > ${child('lock')} {
    display: block;
  }

  /* .creative-destroy { left: 173px; top: 112px; width: 16px; height: 16px } */
  ${part('destroy')} {
    display: none;
  }

  ${part('destroy')}[data-visible="true"] {
    display: block;
  }
}
`;
}

/**
 * Inject the creative stylesheet once per document.
 *
 * Safe to call repeatedly and from several presets: `injectPresetStyles` keeps a
 * per-document key set, so the second creative menu on a page reuses the rules.
 * Pass the same document the rest of the preset uses (`environment.document`),
 * not necessarily the global one.
 */
export function ensureCreativeStyles(doc: Document): void {
  injectPresetStyles(doc, CREATIVE_STYLES_KEY, creativeCss());
}
