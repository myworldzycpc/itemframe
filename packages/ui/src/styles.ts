/**
 * The stylesheet.
 *
 * Everything lives in `@layer itemframe` so a host page can override any rule
 * without `!important`, and every selector is prefixed. Sizes are authored in
 * "GUI pixels" (the 176×166 coordinate system) and scaled by `--if-scale`, which
 * is what keeps the GUI crisp at any zoom: the icons are canvases sized to
 * device pixels by the renderer, and only their CSS box scales.
 *
 * The palette is the vanilla GUI palette; keeping the numbers here rather than in
 * component code lets a theme override them in one place.
 */

import { cls, getClassPrefix } from './dom.ts';

/**
 * The palette.
 *
 * Declared both on `.if-root` (so a host can theme one screen) and on `:root`
 * (because floating layers — tooltip, held item, modal backdrop — are appended to
 * `document.body` and are *not* descendants of any screen root; without the
 * `:root` copy their `var(--if-*)` references resolve to nothing, the whole
 * declaration is dropped, and the tooltip renders with no background at all).
 */
const PALETTE = `
    --if-scale: 1;
    /*
     * Base font family for the root. Font-stack segment spans carry an inline
     * font-family that wins over this rule, but --if-font stays the inherited
     * fallback (and the host's theming hook) for every font spec that points at
     * it, which is what the default ASCII face does.
     */
    --if-font: ui-monospace, "Minecraft", "SFMono-Regular", Menlo, Consolas, monospace;
    --if-shadow: #3f3f3f;
    --if-gui-bg: #c6c6c6;
    --if-gui-border-top: #ffffff;
    --if-gui-border-bottom: #555555;
    --if-slot: #8b8b8b;
    --if-text: #ffffff;
    --if-text-dim: #a0a0a0;
    --if-tooltip-bg-1: rgba(16, 0, 16, 0.94);
    --if-tooltip-bg-2: rgba(80, 0, 255, 0.31);
    --if-tooltip-border: #2d0a63;
    --if-highlight: rgba(255, 255, 255, 0.4);
`;

/** Injected stylesheet content. Built once, lazily, so the prefix is respected. */
function buildCss(): string {
  return `
@layer itemframe {
  :root {${PALETTE}  }

  .${cls('root')} {${PALETTE}    color: var(--if-text);
    font-family: var(--if-font);
    -webkit-font-smoothing: none;
    font-smooth: never;
    user-select: none;
    -webkit-user-select: none;
  }

  .${cls('screen')} {
    position: relative;
    image-rendering: pixelated;
    box-sizing: border-box;
    /*
     * The outer box must reserve the *scaled* footprint, or a screen in normal
     * document flow overlaps whatever follows it. The transform on .if-gui paints
     * the content; this sizes the box the flow sees.
     */
    width: calc(var(--if-screen-w, 176px) * var(--if-scale, 1));
    height: calc(var(--if-screen-h, 166px) * var(--if-scale, 1));
  }

  .${cls('gui')} {
    position: absolute;
    left: 0;
    top: 0;
    width: var(--if-screen-w, 176px);
    height: var(--if-screen-h, 166px);
    transform: scale(var(--if-scale, 1));
    transform-origin: 0 0;
    image-rendering: pixelated;
  }

  .${cls('background')} {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    /*
     * Painted from variables rather than by an <img>: the URL arrives as
     * --if-texture and the sheet size as --if-texture-size, so a theme or a station
     * preset can swap the artwork without runtime changes. The box crops the sheet
     * at its authored size — stretching a 256×256 sheet into 176×166 would
     * desynchronise the artwork from the slot overlay.
     */
    background-image: var(--if-texture, none);
    background-size: var(--if-texture-size, 256px 256px);
    background-repeat: no-repeat;
    background-position: 0 0;
    image-rendering: pixelated;
    pointer-events: none;
  }

  .${cls('title')} {
    position: absolute;
    color: #404040;
    font-size: 8px;
    line-height: 8px;
    text-shadow: none;
    white-space: nowrap;
    pointer-events: none;
  }

  .${cls('slot')} {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    width: var(--if-w, 16px);
    height: var(--if-h, 16px);
    box-sizing: border-box;
    cursor: default;
  }

  .${cls('slot')}:focus-visible {
    outline: 2px solid #ffffff;
    outline-offset: -1px;
  }

  .${cls('slot-hover')}::after {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--if-highlight);
    opacity: 0.55;
    pointer-events: none;
  }

  .${cls('slot-icon')} {
    position: absolute;
    left: 0;
    top: 0;
    width: var(--if-icon-size, 16px);
    height: var(--if-icon-size, 16px);
    pointer-events: none;
    image-rendering: pixelated;
  }

  .${cls('count')} {
    position: absolute;
    left: 0;
    top: 0;
    width: 18px;
    height: 18px;
    pointer-events: none;
  }

  .${cls('count-text')} {
    position: absolute;
    right: 0;
    bottom: 0;
    color: #ffffff;
    font-size: 8px;
    line-height: 8px;
    text-shadow: 1px 1px 0 var(--if-shadow);
    pointer-events: none;
  }

  .${cls('held-layer')} {
    position: fixed;
    left: 0;
    top: 0;
    z-index: 1000;
    pointer-events: none;
    /* Pointer position and scale are variables, so a host can add its own offset. */
    transform: translate(var(--if-held-x, 0px), var(--if-held-y, 0px)) scale(var(--if-held-scale, 1));
    transform-origin: top left;
    image-rendering: pixelated;
  }

  .${cls('held-layer')}[data-visible="false"] {
    display: none;
  }

  .${cls('held-count')} {
    position: absolute;
    right: 0;
    bottom: 0;
    color: #ffffff;
    font-size: 8px;
    line-height: 8px;
    text-shadow: 1px 1px 0 var(--if-shadow);
    pointer-events: none;
  }

  .${cls('progress')} {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
    overflow: hidden;
    background-image: var(--if-texture, none);
    background-size: var(--if-w, 16px) var(--if-h, 16px);
    background-repeat: no-repeat;
    image-rendering: pixelated;
    pointer-events: none;
    /* Horizontal fill: the visible slice shrinks from the right. */
    width: calc(var(--if-progress, 0) * var(--if-w, 16px));
    height: var(--if-h, 16px);
  }

  .${cls('progress')}[data-direction="up"] {
    width: var(--if-w, 16px);
    height: calc(var(--if-progress, 0) * var(--if-h, 16px));
    /* The flame burns upwards, so the bottom slice of the sprite is the lit part. */
    background-position: 0 100%;
  }

  .${cls('tooltip')} {
    position: fixed;
    left: var(--if-tooltip-x, 0px);
    top: var(--if-tooltip-y, 0px);
    transform: scale(var(--if-tooltip-scale, 1));
    z-index: 2000;
    pointer-events: none;
    padding: 3px 4px;
    border: 1px solid var(--if-tooltip-border);
    border-radius: 1px;
    background:
      linear-gradient(var(--if-tooltip-bg-2), var(--if-tooltip-bg-2)),
      var(--if-tooltip-bg-1);
    color: #ffffff;
    font-size: 10px;
    line-height: 12px;
    max-width: 240px;
    box-shadow: 2px 2px 0 rgba(0, 0, 0, 0.35);
    /* Grown from the anchor corner when the GUI is scaled up. */
    transform-origin: top left;
  }

  .${cls('tooltip')}[data-visible="false"] {
    display: none;
  }

  .${cls('tooltip-hold')} {
    display: flex;
    gap: 1px;
    width: 80px;
    height: 8px;
    margin-top: 3px;
    margin-bottom: 1px;
  }

  .${cls('tooltip-hold-cell')} {
    flex: 1 1 0;
    min-width: 0;
    background: #343434;
  }

  .${cls('tooltip-hold-cell')}.filled {
    background: #e4f0ff;
  }

  .${cls('tooltip-title')} {
    font-weight: bold;
    white-space: nowrap;
  }

  .${cls('tooltip-line')} {
    color: var(--if-text-dim);
    white-space: pre-wrap;
  }

  .${cls('text')} {
    text-shadow: 1px 1px 0 var(--if-shadow);
  }

  .${cls('text-plain')} {
    text-shadow: none;
  }

  .${cls('tab-bar')} {
    display: flex;
    gap: 0;
    position: absolute;
    background: #c6c6c6;
    border: 1px solid #000;
    border-radius: 2px 2px 0 0;
  }

  .${cls('tab')} {
    width: 28px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: #c6c6c6;
    padding: 0;
    cursor: pointer;
    image-rendering: pixelated;
  }

  .${cls('tab')}[aria-selected="true"] {
    background: #ffffff;
    height: 34px;
    margin-bottom: -2px;
  }

  .${cls('tab')}:hover {
    background: #dcdcdc;
  }

  .${cls('search')} {
    position: absolute;
    height: 16px;
    border: 1px solid #000000;
    background: #000000;
    color: #ffffff;
    font-family: var(--if-font);
    font-size: 8px;
    line-height: 16px;
    padding: 0 2px;
    box-sizing: border-box;
    outline: none;
  }

  .${cls('search')}::placeholder {
    color: #7f7f7f;
  }

  .${cls('search')}:focus {
    border-color: #ffffff;
  }

  .${cls('pager')} {
    display: flex;
    align-items: center;
    gap: 2px;
    position: absolute;
  }

  .${cls('pager-button')} {
    width: 12px;
    height: 12px;
    padding: 0;
    border: 1px solid #000;
    background: #c6c6c6;
    color: #404040;
    font-size: 8px;
    line-height: 10px;
    cursor: pointer;
  }

  .${cls('pager-button')}:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .${cls('pager-label')} {
    color: #ffffff;
    font-size: 8px;
    text-shadow: 1px 1px 0 var(--if-shadow);
    min-width: 32px;
    text-align: center;
  }

  .${cls('modal-backdrop')} {
    position: fixed;
    inset: 0;
    z-index: 3000;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .${cls('modal')} {
    position: relative;
    background: #c6c6c6;
    border: 2px solid;
    border-color: var(--if-gui-border-top) var(--if-gui-border-bottom)
      var(--if-gui-border-bottom) var(--if-gui-border-top);
    color: #404040;
    padding: 8px;
    min-width: 160px;
    max-width: min(90vw, 520px);
    max-height: 86vh;
    overflow: auto;
    /* The host scales the panel so a dialog showing a GUI matches that GUI. */
    transform: scale(var(--if-modal-scale, 1));
    transform-origin: center center;
  }

  .${cls('modal-title')} {
    font-weight: bold;
    font-size: 10px;
    margin-bottom: 6px;
  }

  .${cls('button')} {
    border: 2px solid;
    border-color: var(--if-gui-border-top) var(--if-gui-border-bottom)
      var(--if-gui-border-bottom) var(--if-gui-border-top);
    background: #c6c6c6;
    color: #404040;
    padding: 2px 8px;
    font-family: var(--if-font);
    font-size: 8px;
    cursor: pointer;
  }

  .${cls('button')}:hover {
    background: #d0d0d0;
  }

  .${cls('button')}:active {
    border-color: var(--if-gui-border-bottom) var(--if-gui-border-top)
      var(--if-gui-border-top) var(--if-gui-border-bottom);
  }

  .${cls('button')}:disabled {
    color: #a0a0a0;
    cursor: default;
  }

  .${cls('ponder')} {
    display: flex;
    flex-direction: column;
    gap: 6px;
    color: #404040;
  }

  .${cls('ponder-scene')} {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-height: 64px;
    background: #1a1a1a;
    border: 1px solid #000;
    padding: 8px;
  }

  .${cls('ponder-step')} {
    font-size: 8px;
    line-height: 11px;
    color: #404040;
    min-height: 22px;
  }

  .${cls('ponder-controls')} {
    display: flex;
    gap: 4px;
    justify-content: flex-end;
  }

  /*
   * Composition and widget primitives.
   *
   * Everything positional is expressed as a custom property so the values can be
   * set from JS (style.setProperty('--if-x', '12px')) *and* overridden from a
   * stylesheet. Inline style.left would make the element impossible to restyle
   * without !important, which is the whole point of this split.
   */
  .${cls('layer')} {
    position: relative;
    image-rendering: pixelated;
    /* Scaled footprint, so a layer participates in normal flow correctly. */
    width: calc(var(--if-layer-w, 0px) * var(--if-scale, 1));
    height: calc(var(--if-layer-h, 0px) * var(--if-scale, 1));
  }

  .${cls('layer-inner')} {
    position: absolute;
    left: 0;
    top: 0;
    width: var(--if-layer-w, 0px);
    height: var(--if-layer-h, 0px);
    transform: scale(var(--if-scale, 1));
    transform-origin: 0 0;
    image-rendering: pixelated;
  }

  .${cls('layer-part')} {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
  }

  .${cls('widget')} {
    position: absolute;
    left: var(--if-x, 0px);
    top: var(--if-y, 0px);
  }

  .${cls('widget-image')} {
    width: var(--if-w, 16px);
    height: var(--if-h, 16px);
    background-image: var(--if-texture, none);
    background-size: var(--if-w, 16px) var(--if-h, 16px);
    background-repeat: no-repeat;
    image-rendering: pixelated;
    pointer-events: none;
  }

  .${cls('widget-button')} {
    width: var(--if-w, 16px);
    height: var(--if-h, 16px);
  }

  .${cls('picker-slot')} {
    cursor: pointer;
  }

  .${cls('destroy-slot')} {
    cursor: pointer;
  }

  /**
   * Preset hook.
   *
   * Every preset root carries this class plus a stable data-screen attribute, so a
   * page can restyle one station without touching the library, e.g.
   * .if-preset[data-screen="minecraft:furnace"] .if-slot { --if-w: 18px; }
   */
  .${cls('preset')} {
    /* Marker class only: positioning comes from .if-screen (standalone) or
       .if-layer-part (composed), so the two flows cannot fight over position. */
    image-rendering: pixelated;
  }

  .${cls('hidden')} {
    display: none !important;
  }

  @media (prefers-reduced-motion: reduce) {
    .${cls('screen')}, .${cls('tab')} { transition: none !important; }
  }
}
`;
}

/**
 * Inject the stylesheet once per document.
 * Safe to call repeatedly and safe when the library is loaded twice: the
 * existing `<style>` element is detected by its data attribute.
 */
export function ensureStyles(doc: Document = document): void {
  const existing = doc.querySelector('style[data-itemframe-styles]');
  if (existing) return;
  const style = doc.createElement('style');
  style.setAttribute('data-itemframe-styles', getClassPrefix());
  style.textContent = buildCss();
  (doc.head ?? doc.documentElement).append(style);
}

/** Remove the injected stylesheet (used by tests and hot reload). */
export function removeStyles(doc: Document = document): void {
  doc.querySelector('style[data-itemframe-styles]')?.remove();
}
