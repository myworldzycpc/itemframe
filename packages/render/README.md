# `@itemframe/render`

[简体中文](README.zh-Hans.md)

Turn a camera-independent `ModelIR` from `@itemframe/model` into pixels (Canvas 2D or a
pure-TypeScript software rasteriser) or DOM (CSS 3D), plus animated textures, a bitmap
font and disposable icon elements.

Zero runtime dependencies, browser and Node. Nothing touches `document` at import time,
so a CLI can import the package root and rasterise icons with `SoftwareSurface`.

## Architecture

Rendering is split so both backends share one projection pipeline and everything below
the DOM boundary is testable in Node:

```
ModelIR --projectQuads()--> DrawList --renderToSurface()--> PixelSurface
                                     --buildCss3dScene()--> DOM matrix3d faces
```

- `src/pipeline.ts` — display transforms, view-space backface culling, painter sort,
  front/side gui lighting, tint resolution. Shading is evaluated in **view space**
  from the rotation-moved normal against a camera-relative light, so the left side of
  an icon is always the bright one and the right side always dark, whatever an
  element/blockstate rotation does; culling uses the same rotated normal.
- `src/banner.ts` — `BANNER_BASE_TEXTURE`, `BANNER_DYE_COLORS`,
  `bannerTextureAlias()`: per-colour banner faces alias to the single white
  `entity/banner/banner_base` sheet plus their dye tint during projection; a pack that
  predates the 1.21.4 move (`entity/banner_base`) is still found through
  `TextureProvider`'s fallback table.
- `src/surface/` — the only rasterisation primitive: `drawImage({ image, sourceRect,
  matrix, clip, shade, tint })`. `SoftwareSurface` samples RGBA directly (node/CLI/tests);
  `Canvas2DSurface` caches shaded+tinted frame sprites and uses `clip`/`setTransform`.
- `src/texture.ts` — `TextureProvider` over a structural
  `{ texture(id), textureMeta(id) }` source (satisfied by `PackReader`), `.png.mcmeta`
  animation, tick-based frame selection and `interpolate` blending. `.mcmeta` is
  requested only for strip-shaped textures (`height > width`); a square texture is
  static, so the old one-404-per-static-texture cost is gone.
- `src/image/png.ts` — dependency-free PNG decode/encode via `DecompressionStream` /
  `CompressionStream` (8-bit, colour types 0/2/3/4/6, `tRNS`).
- `src/backends/canvas.ts` — executes a `DrawList` on any `PixelSurface`.
- `src/backends/css3d.ts` — builds a `.if-css3d-model` scene with one `matrix3d` div per
  quad, tinted sprite data URLs and background-position animation.
- `src/font.ts` — `BitmapFont` for `minecraft:font/ascii` (16×16 grid, ASCII from row 2,
  6 px advance, +1 px shadow).
- `src/icons.ts` — `ItemRenderer` / `IconElement`: one shared rAF loop for all icons,
  paint tokens for stale async results, `ResizeObserver` for device pixels,
  `prefers-reduced-motion` freeze, full disposal.
- `src/icons.css` — the static icon stylesheet (published as
  `@itemframe/render/style.css`): the `.if-icon` box from `--if-icon-size` and the
  `.if-css3d*` scene rules, in `@layer itemframe` with the fixed `if-` prefix.
- `src/css.ts` — the class-name contract only: `STYLE_PREFIX = 'if-'`,
  `getStylePrefix()` and `cls()` (exported as `styleClass` from the package root).
  It no longer builds or injects a stylesheet.

## Backends

| | Canvas 2D | Software | CSS 3D |
|---|---|---|---|
| Runs in Node / SSR | no | **yes** | no |
| Output | `<canvas>` pixels | RGBA buffer / PNG | DOM divs + `matrix3d` |
| Depth handling | painter sort | painter sort | compositor `preserve-3d` |
| Filtering | nearest (pixelated) | nearest (pixelated) | background image + `brightness()` |
| Texture tinting | cached shaded frame canvas | per-pixel multiply | cached tinted data URL |
| Interpolated animation | cross-fade (`globalAlpha`) | cross-fade (`opacity`) | discrete frames (no cross-fade) |
| Best for | classic GUI, CLI screenshots | tests, CLI, workers | scalable/GPU-composited icons |

## Quick start

The icon rules are a static stylesheet, so import it once in the host (see
[Stylesheet](#stylesheet)):

```ts
import '@itemframe/render/style.css';
```

```ts
import { ModelResolver } from '@itemframe/model';
import { ItemRenderer, SoftwareSurface } from '@itemframe/render';

// Browser: one shared scheduler and texture cache for every icon.
const renderer = new ItemRenderer({ textures: reader, models: new ModelResolver({ reader }) });
const icon = renderer.createElement({ id: 'minecraft:diamond_sword', count: 1 });
document.body.append(icon.el);
// later: icon.dispose(); renderer.dispose();

// Node: render straight to RGBA (no DOM).
const surface = new SoftwareSurface(16, 16);
await renderer.renderTo(surface, { id: 'minecraft:diamond_sword', count: 1 });
```

Sub-path exports keep bundles small: `@itemframe/render/surface`, `/font`, `/png`,
and `/style.css`.

## Stylesheet

The icon box and the CSS 3D scene need a small stylesheet, which ships as
`@itemframe/render/style.css` (built from `src/icons.css` to `dist/icons.css`).
With a bundler, `import '@itemframe/render/style.css'` loads it once, as in the
quick start above.

- `.if-icon` sizes the wrapper from `--if-icon-size`. `IconElement` writes that
  custom property (the `size` option / `setSize()`), so it is not an inline
  `width`; a CSS resize targets `width`/`height` on `.if-icon`, and the
  `ResizeObserver` keeps the canvas backing store in step.
- `.if-icon-canvas` fills the box.
- `.if-css3d*` lays out the CSS 3D scene; per-face geometry is inline projection
  output, not restyleable chrome.
- every rule is in `@layer itemframe` with the fixed `if-` prefix.

A native-ESM host links `dist/icons.css` instead (a module script cannot import
CSS) — `examples/playground/index.html` links the source files directly. This
sheet is separate from the UI's: a page that renders screens needs
`@itemframe/render/style.css`, `@itemframe/ui/style.css` and — for the creative
inventory or recipe book — `@itemframe/presets/style.css`.

The CSS is authored once and never assembled in JavaScript. The
`buildIconStyles`, `ensureIconStyles`, `removeIconStyles`, `setStylePrefix` and
`DEFAULT_STYLE_PREFIX` exports, and the injected `<style>` element, are gone;
`STYLE_PREFIX`, `getStylePrefix()` and `styleClass()` are the class-name contract.
A host that needs a different prefix must post-process the CSS at build time.
