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
  }

  .${cls('gui')} {
    position: absolute;
    left: 0;
    top: 0;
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
     * Container textures are 256×256 sheets whose GUI occupies the top-left
     * 176×166. Scaling the whole sheet into the box shrinks the artwork and
     * desynchronises it from the slot overlay; object-fit: none draws at the
     * sheet's natural size and lets the box crop it, which is what the game does.
     */
    object-fit: none;
    object-position: top left;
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
    width: 16px;
    height: 16px;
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
    width: 16px;
    height: 16px;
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
    /* Scaled by the binding to match the screen, so the held item is the same
       size as the slot icons it was taken from. */
    transform-origin: top left;
    image-rendering: pixelated;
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
    overflow: hidden;
    background-repeat: no-repeat;
    image-rendering: pixelated;
    pointer-events: none;
  }

  .${cls('tooltip')} {
    position: fixed;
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
