/**
 * The recipe book's stylesheet.
 *
 * The preset used to paint itself with inline styles: the legacy page checked
 * pixels against the vanilla sheet, then wrote `style.left`, `style.width` and
 * `style.backgroundImage` from JavaScript. That made the book impossible to
 * restyle — a page could not move a tab, retheme the search field or swap a
 * station's button art without a `!important` fight with the inline declarations.
 *
 * This module is the fix, following the same split the shared `@itemframe/ui`
 * stylesheet adopted: **CSS owns every visual rule, JS only supplies the values
 * that vary**. Those values travel as custom properties:
 *
 * - geometry: `--if-x` / `--if-y` (position) and `--if-w` / `--if-h` (size);
 * - the single zoom: `--if-scale`, read by the root footprint *and* the authored
 *   147×166 layer inside it;
 * - sprites: `--if-texture` / `--if-texture-highlighted` (the URL of a slot,
 *   pager or search-border sprite) and `--if-texture-size` (the size of the
 *   uncropped sheet a background is cut from);
 * - the tab strip's per-tab offset: `--if-tab-index`.
 *
 * Boolean state is expressed as `data-*` attributes instead (`data-craftable`,
 * `data-selected`, `data-page`, `data-hovered`, ...), so `:hover`-style rules
 * still live in CSS while the state that is not a pseudo-class is inspectable
 * from a stylesheet (and from a test).
 *
 * ## Station-themed filter button
 *
 * The vanilla site let a page replace the craftable-filter button art: the
 * crafting table shows a green check, the furnace shows a flame. The preset keeps
 * that as two custom properties, set from the 26.4 sprite table in JS:
 *
 * - `--if-filter-texture` — the normal pressed/unpressed sprite;
 * - `--if-filter-texture-highlighted` — the hover sprite.
 *
 * A host page can override either one on its own book, e.g. to show another
 * station's flame:
 *
 * ```css
 * .if-preset-recipe-book__filter {
 *   --if-filter-texture: url("/packs/my-flame.png");
 *   --if-filter-texture-highlighted: url("/packs/my-flame-hovered.png");
 * }
 * ```
 *
 * (分别覆盖过滤器按钮图片: the preset writes its defaults as inline custom
 * properties on the root, so a declaration on the button itself — which is where
 * a host stylesheet would put it — wins over the inherited default.)
 *
 * The stylesheet is injected once per document under {@link RECIPE_BOOK_STYLES_KEY}
 * so two books on one page share a single `<style>` element and cannot clobber
 * each other.
 */

import { cls } from '@itemframe/ui';

import { injectPresetStyles } from './preset-styles.ts';

/** Key for the injected `<style data-itemframe-preset="...">` element. */
export const RECIPE_BOOK_STYLES_KEY = 'recipe-book';

/**
 * Inject the recipe-book stylesheet once per document. Safe to call repeatedly.
 *
 * The rule text is rebuilt per call (rather than cached) so the class prefix from
 * `cls()` is respected: a host that calls `setClassPrefix` before creating a book
 * gets a stylesheet whose selectors match the classes the preset emits.
 */
export function ensureRecipeBookStyles(doc: Document): void {
  injectPresetStyles(doc, RECIPE_BOOK_STYLES_KEY, buildCss());
}

/** The `if-preset-recipe-book` block prefix. */
function block(): string {
  return cls('preset-recipe-book');
}

/** Build the rule text for the current class prefix. */
function buildCss(): string {
  const book = block();
  return `
@layer itemframe {
  /*
   * Two boxes, on purpose.
   *
   * The root is only the *scaled footprint*: its size is what normal document
   * flow sees, so a book dropped next to a crafting table takes the space it
   * actually paints instead of keeping its unscaled 147×166 box and letting the
   * neighbouring screen overlap it. The authored 147×166 pixels live in
   * __book, which owns the single scale() transform.
   */
  .${book} {
    position: relative;
    width: calc(147px * var(--if-scale, 1));
    height: calc(166px * var(--if-scale, 1));
    overflow: visible;
    image-rendering: pixelated;
  }

  .${book}__book {
    position: absolute;
    left: 0;
    top: 0;
    width: 147px;
    height: 166px;
    transform: scale(var(--if-scale, 1));
    transform-origin: 0 0;
    overflow: visible;
    image-rendering: pixelated;
    user-select: none;
    -webkit-user-select: none;
    color: #ffffff;
    font: 9px/9px Minecraft, Unifont, monospace;
    background-color: #3f3f3f;
  }

  /*
   * The background is its own child, like the shared .if-background, so the
   * texture variables are scoped to the element that paints them instead of
   * being inherited by every tab, slot and pager button.
   *
   * The 26.4 sheet is 256×256 with the 147×166 panel in its top-left corner, so
   * the box crops rather than stretches: --if-texture-size is the sheet size,
   * --if-texture the resolved URL. A host can replace either (a cropped sheet is
   * just a different size), which is why both are variables.
   */
  .${book}__background {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    background-image: var(--if-texture, none);
    background-size: var(--if-texture-size, 256px 256px);
    background-repeat: no-repeat;
    background-position: 0 0;
    image-rendering: pixelated;
    pointer-events: none;
  }

  /*
   * Fallback icon for a host without an IconFactory: a div showing the item id's
   * initials. Its size arrives as --if-icon-size, so the preset writes no inline
   * width/height and a page can resize the placeholder like any other chrome.
   */
  .${book}__icon-fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--if-icon-size, 16px);
    height: var(--if-icon-size, 16px);
    overflow: hidden;
    font-size: calc(var(--if-icon-size, 16px) * 0.45);
    line-height: var(--if-icon-size, 16px);
    text-align: center;
  }

  /* ---------------------------------------------------------------- tabs */

  .${book}__tabs {
    position: absolute;
    left: 0;
    top: 0;
    /* A zero-size anchor: the tabs hang off the book's left edge from here. */
    width: 0;
    height: 0;
  }

  .${book}__tab {
    position: absolute;
    left: var(--if-x, -30px);
    /* 3 + 27 * index, from the original recipe-book-view.js:89. */
    top: calc(3px + var(--if-tab-index, 0) * 27px);
    width: var(--if-w, 35px);
    height: var(--if-h, 27px);
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    border: 0;
    background-color: transparent;
    background-image: var(--if-texture, none);
    background-position: 0 0;
    background-repeat: no-repeat;
    background-size: var(--if-w, 35px) var(--if-h, 27px);
    image-rendering: pixelated;
    cursor: pointer;
    z-index: 1;
  }

  /*
   * The selected tab uses the wider sprite, whose border sticks out 2px further;
   * the preset supplies that second x-position through --if-x like any other
   * dynamic coordinate.
   */
  .${book}__tab[aria-selected="true"] {
    background-image: var(--if-texture-selected, var(--if-texture, none));
  }

  /* 26.4 has no tab_highlighted sprite, so hover brightens the selected art too. */
  .${book}__tab:hover {
    filter: brightness(1.08);
  }

  .${book}__tab-icon {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    pointer-events: none;
  }

  /* -------------------------------------------------------------- search */

  .${book}__search {
    position: absolute;
    left: var(--if-x, 25px);
    top: var(--if-y, 13px);
    width: var(--if-w, 81px);
    height: var(--if-h, 14px);
    box-sizing: border-box;
    margin: 0;
    /* The original .recipe-search rule: a 1px border and 1px 3px inner padding. */
    padding: 1px 3px;
    border: 1px solid #555555;
    background: transparent;
    color: #ffffff;
    outline: none;
    font: 8px/12px Minecraft, Unifont, monospace;
    image-rendering: pixelated;
    z-index: 1;
  }

  /* The vanilla placeholder grey; the old inline version had to leave this out. */
  .${book}__search::placeholder {
    color: #7f7f7f;
  }

  /*
   * 26.4's text_field is a 200×20 nine-slice with a 1px border; when the pack
   * provides it, the border-image variables paint it. Without the sprite the
   * plain #555555 border above stays, so the field is never invisible.
   */
  .${book}__search[data-border="image"] {
    border-color: transparent;
    border-image-source: var(--if-texture, none);
    border-image-slice: 1 fill;
    border-image-repeat: stretch;
    border-image-width: 1px;
  }

  .${book}__search[data-border="image"][data-focused="true"] {
    border-image-source: var(--if-texture-highlighted, var(--if-texture, none));
  }

  /* -------------------------------------------------------------- filter */

  .${book}__filter {
    position: absolute;
    left: var(--if-x, 110px);
    top: var(--if-y, 12px);
    width: var(--if-w, 26px);
    height: var(--if-h, 16px);
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    border: 0;
    background-color: transparent;
    /*
     * The station art hook: JS fills these two variables from the 26.4 sprite
     * table (crafting check by default, furnace flame for cooking stations).
     * A host page overrides them on this class to paint its own page's button.
     */
    background-image: var(--if-filter-texture, none);
    background-position: 0 0;
    background-repeat: no-repeat;
    background-size: var(--if-w, 26px) var(--if-h, 16px);
    image-rendering: pixelated;
    cursor: pointer;
    z-index: 1;
  }

  .${book}__filter[data-hovered="true"] {
    background-image: var(--if-filter-texture-highlighted, var(--if-filter-texture, none));
  }

  /* Packs without the *_highlighted sprite keep the original brightness hover. */
  .${book}__filter[data-hovered="true"][data-highlight="brightness"] {
    filter: brightness(1.12);
  }

  .${book}__filter[disabled] {
    cursor: default;
    opacity: 0.5;
  }

  /* ---------------------------------------------------------------- grid */

  .${book}__grid {
    position: absolute;
    left: var(--if-x, 11px);
    top: var(--if-y, 31px);
    /* The authored cell size, inherited by every __recipe; the pitch is JS-side. */
    width: 0;
    height: 0;
  }

  .${book}__recipe {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    width: var(--if-w, 25px);
    height: var(--if-h, 25px);
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    border: 0;
    background-color: transparent;
    background-image: var(--if-texture, none);
    background-position: 0 0;
    background-repeat: no-repeat;
    background-size: var(--if-w, 25px) var(--if-h, 25px);
    image-rendering: pixelated;
    cursor: pointer;
  }

  /* No slot sprite for this station: keep the click target visible. */
  .${book}__recipe[data-sprite="none"] {
    background-image: none;
    background-color: #8b8b8b;
    border: 1px solid #373737;
  }

  /* 26.4 has no slot*_highlighted sprite; hover is the legacy brightness treatment. */
  .${book}__recipe:hover {
    filter: brightness(1.12);
  }

  .${book}__recipe-icon {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    pointer-events: none;
  }

  .${book}__recipe-count {
    position: absolute;
    right: 1px;
    bottom: 0;
    color: #ffffff;
    font-size: 8px;
    line-height: 8px;
    text-shadow: 1px 1px 0 var(--if-shadow, #3f3f3f);
    pointer-events: none;
  }

  /* --------------------------------------------------------------- pager */

  .${book}__pager {
    position: absolute;
    left: 0;
    top: var(--if-y, 137px);
    width: 100%;
    height: 17px;
    z-index: 1;
  }

  .${book}__page-button {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    width: var(--if-w, 12px);
    height: var(--if-h, 17px);
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    border: 0;
    background-color: transparent;
    background-image: var(--if-texture, none);
    background-position: 0 0;
    background-repeat: no-repeat;
    background-size: var(--if-w, 12px) var(--if-h, 17px);
    image-rendering: pixelated;
    cursor: pointer;
    z-index: 1;
  }

  /* The 26.4 pack ships page_*_highlighted, so hover is a real sprite swap. */
  .${book}__page-button[data-hovered="true"] {
    background-image: var(--if-texture-highlighted, var(--if-texture, none));
  }

  .${book}__page-button[data-hovered="true"][data-highlight="brightness"] {
    filter: brightness(1.12);
  }

  .${book}__page-button[disabled] {
    cursor: default;
    opacity: 0.35;
  }

  .${book}__page-label {
    position: absolute;
    left: 0;
    top: var(--if-y, 4px);
    width: var(--if-w, 147px);
    color: #ffffff;
    font-size: 9px;
    line-height: 9px;
    text-align: center;
    text-shadow: 1px 1px 0 var(--if-shadow, #3f3f3f);
    pointer-events: none;
  }

  /* -------------------------------------------------------- alternatives */

  .${book}__alternatives {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    width: var(--if-w, 0px);
    height: var(--if-h, 0px);
    box-sizing: border-box;
    z-index: 4;
  }

  /* With the overlay_recipe sprite the 4px border becomes a nine-slice (the
   * 26.4 .mcmeta declares a 4px border on a 32×32 source). */
  .${book}__alternatives[data-frame="texture"] {
    border: 4px solid transparent;
    border-image-source: var(--if-texture, none);
    border-image-slice: 4 fill;
    border-image-repeat: stretch;
    border-image-width: 4px;
    background-color: transparent;
  }

  /* Without it, fall back to the documented 4px frame look. */
  .${book}__alternatives[data-frame="plain"] {
    border: 4px solid #c6c6c6;
    background-color: rgba(0, 0, 0, 0.4);
  }

  .${book}__alternatives-option {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    width: var(--if-w, 24px);
    height: var(--if-h, 24px);
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    border: 0;
    background-color: transparent;
    background-image: var(--if-texture, none);
    background-position: 0 0;
    background-repeat: no-repeat;
    background-size: var(--if-w, 24px) var(--if-h, 24px);
    image-rendering: pixelated;
    cursor: pointer;
  }

  /* No crafting/furnace overlay sprite: a plain grey button still reads as one. */
  .${book}__alternatives-option[data-fallback="plain"] {
    background-image: none;
    background-color: #8b8b8b;
  }

  /*
   * Each option is a 3×3 crafting-grid preview, not one output item: the grid is
   * a transparent hit-box and the cells are 16px icons scaled to the original
   * 0.375 around their centre (see placeMiniIcon in the preset).
   */
  .${book}__alternatives-grid {
    position: absolute;
    left: 0;
    top: 0;
    width: var(--if-w, 16px);
    height: var(--if-h, 16px);
    pointer-events: none;
  }

  .${book}__alternatives-cell {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    width: var(--if-w, 16px);
    height: var(--if-h, 16px);
    transform: scale(var(--if-mini-scale, 0.375));
    transform-origin: 50% 50%;
    image-rendering: pixelated;
    pointer-events: none;
  }
}
`;
}
