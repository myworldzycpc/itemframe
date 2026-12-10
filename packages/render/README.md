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
  front/side gui lighting, tint resolution. Pure and deterministic.
- `src/surface/` — the only rasterisation primitive: `drawImage({ image, sourceRect,
  matrix, clip, shade, tint })`. `SoftwareSurface` samples RGBA directly (node/CLI/tests);
  `Canvas2DSurface` caches shaded+tinted frame sprites and uses `clip`/`setTransform`.
- `src/texture.ts` — `TextureProvider` over a structural
  `{ texture(id), textureMeta(id) }` source (satisfied by `PackReader`), `.png.mcmeta`
  animation, tick-based frame selection and `interpolate` blending.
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
- `src/css.ts` — one idempotent stylesheet in `@layer itemframe`, prefixed (`if-`),
  safe when the library is loaded twice.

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

Sub-path exports keep bundles small: `@itemframe/render/surface`, `/font`, `/png`.
