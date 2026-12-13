# Rendering

`@itemframe/render` turns a camera-independent `ModelIR` into pixels or DOM. It
owns projection, rasterisation and the CSS 3D scene; everything above it
(`@itemframe/ui`, `@itemframe/presets`, `itemframe`) consumes icons and surfaces.

## ModelIR

`ModelIR` is the model as the game describes it, baked by `@itemframe/model`
(`packages/model/src/types.ts`):

```ts
type ModelIR = {
  kind: 'model' | 'flat';        // element geometry, or a generated sprite
  quads: Quad[];                 // model-space corners, UVs in 0..16, normal, tint, shade
  layers: TextureRef[];          // sprites for kind === 'flat', bottom first
  display: RawDisplay;           // per-context transform, unapplied
  guiLight: 'front' | 'side';
  bounds: { min: Vec3; max: Vec3 } | null;
};
```

It has **no camera, no projection, no sorting and no culling**. Those depend on
the camera, so they happen per frame, and the same IR can be drawn as a GUI icon,
a rotating preview or an isometric image without re-parsing. A `Quad` carries
model-space `positions`, `uvs` in `0..16` units, `normal`, `texture`, `tintIndex`,
`shade`, `cullface`, `element` and `face`, corners ordered `[top-left,
bottom-left, bottom-right, top-right]` as seen from outside.

`display` maps the eight vanilla contexts. `resolveDisplay(ir.display)` fills in
vanilla defaults and `displayMatrix(display, context)` returns rotation plus
translation/scale (`gui` is `rotation [30,225,0]`, `scale 0.625`).

## Projection

`projectQuads(ir, options)` is the only projection function:

```ts
import { resolveDisplay } from '@itemframe/model';
import { projectQuads, cameraForContext } from '@itemframe/render';

const display = resolveDisplay(ir.display);
const drawList = projectQuads(ir, {
  display,
  context: 'gui',
  camera: cameraForContext(display, 'gui', { width: 64, height: 64 }), // optional override
  tints: [0x79c05a],                   // resolved tint colours, or (tintIndex) => colour
});
```

The projection is **orthographic**: `projection = min(viewport) * zoom`; a point
becomes `view = matrix * scale * (point - 8) + translation`, mapped around the
viewport centre. No perspective divide means planar quads map affinely, so
neither backend needs a depth buffer. `Camera` is `{ matrix, scale, translation,
viewport, zoom? }`; a host wanting a turntable supplies its own matrix.
`projectQuads` then flat-fills the viewport for `kind: 'flat'` (ignoring the
camera, keeping layer order from `depth` = layer index, applying `flatTint`),
culls backfaces, projects corners, shades, and painter-sorts. Culling happens in
view space: keep a quad when `applyMat3(camera.matrix, quad.normal)[2] > 1e-9`.

Shading is evaluated in **view space**, from the rotation-moved normal: the light
is fixed relative to the camera, so the face on the left of the icon is always the
bright one and the one on the right is always dark, no matter how the model (or a
blockstate variant) is rotated. Shade factors are `0.4 + 0.6 * clamp(dot(viewNormal,
L), 0, 1)` with `L = (-0.354, 0.689, 0.806)`, normalised by the top face's dot
product so `up` is exactly `1`. That light is the vector which reproduces the GUI
item values (`up = 1`, `east = 0.7`, `north = 0.4`) for the default camera, i.e. the
GUI-light values from vanilla item rendering, not world lighting. `flatShaded` quad
and models with `shade: false` get `1`; `gui_light: "front"` uses the view-space
normal's z component (`0.4 + 0.6 * clamp(z, 0, 1)`), so a face that turns towards
the viewer brightens. The painter sort is ascending `depth` (far first), ties broken
by element index, so repeated calls deep-equal and snapshot tests are stable.

Item-model `transformation` fields are applied at bake time, before display and
camera: a modern item definition may attach one to any `minecraft:model` node (and
therefore to a `composite` child). The bed item is the motivating case — its head and
foot halves are two block models and the foot carries `translation: [0, 0, 1]`;
ignoring it draws both halves on top of one another. Both spellings from the wiki are
parsed: a 16-float row-major matrix (its translation row has no effect and the 16th
value divides the first twelve), or the decomposed form
`T · R_left · S · R_right` with quaternion / axis-angle rotations; a non-unit
quaternion scales the model by `|q|²`. Decomposed translations are authored in
blocks, so they are multiplied by 16 to reach model units. Normals go through the
cofactor matrix so mirrored transformations keep their faces culled correctly. The
`transformation` of a `minecraft:special` node is deliberately left alone: it is
written against vanilla's entity-model space, while the entity-model overlay replaces
that entity with a model already authored in item space.

A static texture is one frame of its own size, so a non-square sheet keeps its
real aspect: `frameWidth`/`frameHeight` come from the decoded image, not from a
square assumption. This matters for entity textures such as the 64×32 skeleton
and creeper skins, whose UVs would otherwise sample the wrong vertical region.

Per-colour banner faces are aliased during projection: the entity-model overlay
references `entity/banner/<colour>`, but vanilla ships one white
`entity/banner/banner_base` sheet that is tinted with the dye colour. The draw-list entry
therefore points at `BANNER_BASE_TEXTURE` and carries the `BANNER_DYE_COLORS`
value as its `tint`, which every backend applies to the same texels. The exported
helpers are `BANNER_BASE_TEXTURE`, `BANNER_DYE_COLORS` and
`bannerTextureAlias(id)` (`{ texture, tint } | null`).

The result is a `DrawList`: `kind` (`'model' | 'flat'`), `viewport`, `projection`
(device pixels per block unit), `transform` (`matrix`, `scale`, `translation`)
and `entries`. Each `DrawListEntry` has `key`, `screen` (four projected `Vec2`),
`uv`, `corners` (model-space, used by CSS 3D), `texture`, `shade`, `tint`
(`0xRRGGBB` or `null`) and `depth`; `drawListTextureIds` lists the distinct
textures in first-use order for preloading.

## Backends and surfaces

The rasterisation boundary is one primitive, `PixelSurface.drawImage(options)`:
draw a cropped texture region through an affine transform, clipped to a convex
polygon, with multiplicative shade/tint/opacity. `renderToSurface(surface,
drawList, textures, timeMs, options)` executes a `DrawList` through that
primitive (including animation frame selection and cross-fade); the surface
decides how pixels are written. `textures` is `(id) => RenderableTexture | null`
or a `ReadonlyMap`; entries whose texture is not loaded are skipped and reported,
and the icon layer repaints when the promise settles. `options` is
`{ clear = true, onMissingTexture }`.

| | Canvas | CSS 3D | Software |
|---|---|---|---|
| Entry point | `Canvas2DSurface` | `buildCss3dScene` | `SoftwareSurface` |
| Needs DOM | yes | yes | no |
| Output | canvas pixels | DOM `div` faces | RGBA buffer |
| Depth ordering | painter sort from `DrawList` | browser compositor | painter sort |
| Animation | repaint per rAF | `background-position` per frame | repaint per rAF |

### CSS 3D scene

`buildCss3dScene` creates a `div.if-css3d` root holding a `div.if-css3d-model`
scene and one `div.if-css3d-face` per quad; flat sprites use `.if-css3d-flat` /
`.if-css3d-flat-layer`. The rules that are the same for every icon (absolute
centring, `transform-style: preserve-3d`, pixelated backgrounds) live in
`@itemframe/render/style.css`; the per-icon geometry — `width`/`height`, margins,
`transform: matrix3d(...)` and the tinted `background-*` — is computed by the
projection and written inline on every paint. That geometry is renderer output,
not chrome a host restyles; the icon box itself is CSS-sized (see
[Icon DOM and the stylesheet](#icon-dom-and-the-stylesheet)).

### Canvas you already own

```ts
import { Canvas2DSurface, projectQuads, renderToSurface, TextureProvider } from '@itemframe/render';

const canvas = document.querySelector('canvas')!;
canvas.width = canvas.height = 64;
const surface = new Canvas2DSurface({ context: canvas.getContext('2d')!, width: 64, height: 64 });

const textures = new TextureProvider(reader);   // PackReader satisfies TextureSource
const drawList = projectQuads(ir, {
  display: resolveDisplay(ir.display),
  context: 'gui',
  viewport: { width: surface.width, height: surface.height },
});
await Promise.all(drawListTextureIds(drawList).map((id) => textures.load(id)));
renderToSurface(surface, drawList, (id) => textures.peek(id), 0);
```

`Canvas2DSurface` pre-rasterises `texture × shade × tint` frames into an LRU of
offscreen canvases (option `cacheSize`, default 64), then issues one `clip()` +
`setTransform()` + `drawImage()` per quad.

## TextureProvider

`TextureProvider(source, options)` talks to a structural source with two async
methods, `texture(id)` and `textureMeta(id)`; `PackReader` satisfies it without
importing `@itemframe/assets`.

| Option | Default | Effect |
|---|---|---|
| `cacheSize` | `256` | LRU size in decoded textures |
| `createNative` | true with `createImageBitmap` | keep an `ImageBitmap` for the Canvas backend |
| `createObjectUrl` | true in a DOM | object URL for the PNG sheet, used by CSS 3D |
| `onDiagnostic` | none | receive a `TextureDiagnostic`; `decode` overrides the PNG decoder |

Methods: `load(id)` (promise-cached, `null` on failure), `loadAll(ids)`,
`peek(id)` (never loads), `invalidate(id)`, `size`, `isDisposed` and `dispose()`,
which revokes every object URL and drops the cache; evictions do the same.
Diagnostic codes: `texture/not-found`, `texture/read-error`, `texture/decode-error`, `texture/meta-error`.

`.png.mcmeta` is requested **only for strip-shaped textures** (`height > width`
after decoding), because an animated sheet is a vertical strip of square frames; a
square texture is static by definition and has nothing for the metadata to
describe. This removes the one-404-per-static-texture cost older builds paid, but
it also means a static texture with an unusual non-square shape is treated as
frames — that is the same rule vanilla's animation loader uses. `texture/meta-error`
still fires if a strip's `.mcmeta` is unreadable; a missing `.mcmeta` simply
leaves the texture non-animated.

### Animation

A `<texture>.png.mcmeta` with an `animation` block is parsed by
`parseAnimationMeta(meta, imageWidth, imageHeight)`; the sheet is a vertical strip
of square frames and durations count **game ticks** (`TICK_MS = 50` ms).

| `.png.mcmeta` field | Behaviour |
|---|---|
| `animation.width` / `height` | frame size; defaults to image width and declared height, else width |
| `animation.frametime` | ticks per frame, floored, `>= 1` |
| `animation.frames` | entries are an index, or `{ index, time }`; indices clamped to the strip |
| `animation.interpolate` | `true` enables cross-fade between neighbouring frames |

A strip with one frame is static (`null` metadata). A decoded texture exposes
`frameWidth`, `frameHeight`, `frameCount`, `frames`, `animated` and `interpolate`.
`frameAt(texture, timeMs)` returns the visible strip index, flooring time to a
tick first so animation never outruns 20 fps. `frameBlendAt(texture, timeMs)`
returns `{ from, to, weight }`; weight is measured inside the **current** frame's
display window and is only non-zero for `interpolate: true`, otherwise
`from === to, weight: 0`. `anyAnimated(textures)` is a convenience predicate; the
Canvas/software executor cross-fades at `opacity: weight` and the CSS scene
rewrites `background-position-y` per frame.

## BitmapFont

`BitmapFont` draws Minecraft's `minecraft:font/ascii`: a 16 × 16 grid of 8 × 8
cells where printable ASCII starts at **row 2** (`charCode - 32` indexes from
there). Every glyph advances **6 px**; `measure('123') === 18`.

```ts
import { BitmapFont } from '@itemframe/render';

const font = await BitmapFont.load(textures);   // defaults to 'minecraft:font/ascii'
font?.drawText(ctx, '64', 2, 2, 2);             // canvas context, GUI px, 2x scale
font?.drawText(surface, '64', 2, 2, 2);         // PixelSurface (Node path)
```

Constants: `FONT_COLUMNS = 16`, `FONT_ASCII_START_ROW = 2`, `FONT_CELL_SIZE = 8`,
`FONT_ADVANCE = 6`, `FONT_SHADOW_COLOR = 0x3f3f3f`, `FONT_WHITE = 0xffffff`,
`DEFAULT_FONT_ID = 'minecraft:font/ascii'`. `new BitmapFont(image)` throws
`render/font-error` when the image is empty or its width is not divisible by 16.

Drawing needs decoded RGBA data (the tinted shadow/white atlases are built from
it); the shadow is drawn at `+1` px first. Unmapped characters and control codes
are skipped but still advance the pen. No listeners or timers are created.

## ItemRenderer and the shared scheduler

`ItemRenderer` creates icons that share one `TextureProvider` and one
`requestAnimationFrame` loop. Options: `textures` (source or provider you own),
`models`, `backend` (`'canvas' | 'css3d'`, default `'canvas'`), `dpr`,
`reducedMotion`, `onDiagnostic`.

```ts
import { ItemRenderer } from '@itemframe/render';

const renderer = new ItemRenderer({ textures: reader, models: resolver, backend: 'canvas' });
const icon = renderer.createElement(
  { id: 'minecraft:diamond_sword', count: 1 },
  { size: 32, context: 'gui' },          // size defaults to 16 CSS px
);
document.body.append(icon.el);
icon.setBackend('css3d');
icon.dispose();
```

`IconElement` is `{ el, backend, size, animated, setStack, setSize, setBackend,
dispose }`; `el` is stable because setters mutate its contents rather than
replacing it. Its classes are `if-icon` plus the backend's own (`if-icon-canvas`
for Canvas, the `if-css3d*` scene for CSS 3D), and the box size travels as
`--if-icon-size` (see [Icon DOM and the stylesheet](#icon-dom-and-the-stylesheet)).
The canvas backing store is `round(size * dpr)`; a
`ResizeObserver` and the renderer's `resize` listener keep it correct when CSS
or the DPR changes.

- **One rAF loop.** Animated icons subscribe to a module-level scheduler that
  reference-counts subscribers. Two animated icons cost one callback; disposing
  the last one cancels the pending frame.
- **Async safety.** Every paint carries a token; a stale bake or texture decode
  is dropped if the stack changed in flight. With `prefers-reduced-motion:
  reduce` (override with `reducedMotion`), time is frozen at 0 and `animated` is
  `false`.
- **No DOM at import.** `createElement` throws `render/no-surface` outside a DOM
  or after disposal; use `renderTo` in Node. `renderTo(surface, stack,
  { context?, time? })` bakes, projects and draws onto a `PixelSurface`,
  returning `false` when the model is missing or a texture could not load.
  Diagnostics: `render/no-model-source`, `render/model-missing`,
  `render/texture-missing`, `render/no-dom`.

## Icon DOM and the stylesheet

`IconElement.el` is a `div.if-icon` with `data-backend`; the Canvas backend
appends one `.if-icon-canvas`, the CSS 3D backend the scene above. The icon's box
size is published as `--if-icon-size` on that element (the `size` option, default
16 CSS px, and `setSize()` write it), so the stylesheet owns the box. The runtime
writes the property inline, so a CSS override targets the computed `width` /
`height` — the same rule as the other inline custom properties — while
`setSize()` is the JS path; a `ResizeObserver` re-sizes the canvas backing store
to whatever box CSS produces.

The rules ship as a static stylesheet, `@itemframe/render/style.css` (built from
`src/icons.css` to `dist/icons.css`), in `@layer itemframe` with the fixed `if-`
prefix:

| Class | Owns |
|---|---|
| `.if-icon` | the box: `width`/`height: var(--if-icon-size, 16px)`, relative positioning, `image-rendering: pixelated` |
| `.if-icon-canvas` | the canvas fills the box (`100%`) |
| `.if-css3d`, `.if-css3d-model`, `.if-css3d-face`, `.if-css3d-flat`, `.if-css3d-flat-layer` | the CSS 3D scene layout; per-face geometry stays inline |

Load it the same way as the other packages' sheets. With a bundler:

```ts
import '@itemframe/render/style.css';
```

A native-ESM page links `dist/icons.css` with `<link rel="stylesheet">` (a module
script cannot import CSS) — `examples/playground/index.html` links the source
sheet directly. This sheet is separate from the UI's: a page that renders screens
needs all three files — `@itemframe/render/style.css`, `@itemframe/ui/style.css`
and, for the creative inventory or recipe book, `@itemframe/presets/style.css`.

The CSS is authored once and never assembled in JavaScript. The old
`buildIconStyles`, `ensureIconStyles`, `removeIconStyles`, `setStylePrefix` and
`DEFAULT_STYLE_PREFIX` exports, and the injected `<style>` element, are gone. The
prefix is the constant `if-` (`STYLE_PREFIX`, `getStylePrefix()`), and
`styleClass(name)` — the `cls()` helper, exported from the package root — builds a
prefixed class name; a host that needs a different selector namespace must
post-process the CSS at build time.

## Rendering in Node

```ts
import { ItemRenderer, SoftwareSurface, encodePng } from '@itemframe/render';
import { writeFile } from 'node:fs/promises';

const surface = new SoftwareSurface(64, 64);
const renderer = new ItemRenderer({ textures: reader, models: resolver });
if (await renderer.renderTo(surface, { id: 'minecraft:grass_block', count: 1 })) {
  const png = await encodePng({ width: surface.width, height: surface.height, data: surface.data });
  await writeFile('grass_block.png', png);
}
renderer.dispose();
```

`SoftwareSurface(width, height)` keeps a plain RGBA `Uint8ClampedArray`; it also
offers `toRgba()` (a detached copy), `getPixel(x, y)` and `clear()`. The
rasteriser is inverse-affine, nearest-neighbour and clip-polygon based —
deliberately unfiltered, because Minecraft textures are pixel art.
`decodePng(bytes)` and `encodePng(image)` are also exported from
`@itemframe/render/png`. Scope: bit depths 1, 2, 4 and 8, non-interlaced, colour
types 0, 2, 3, 4 and 6, including `tRNS`. Sub-byte depths are not an edge case:
vanilla GUI sheets are 4-bit palette PNGs, so a decoder that only handles 8-bit
silently blanks every container background. Interlaced and 16-bit images are
rejected with a descriptive error. Both directions use
`DecompressionStream`/`CompressionStream` with the **zlib** (`deflate`) framing
PNG requires in `IDAT`, in Node 18+ and current browsers; CSS 3D throws
`render/no-surface` in Node.

## Custom backend recipe

A backend only has to implement `PixelSurface`:

```ts
import type { DrawImageOptions, PixelSurface } from '@itemframe/render/surface';

class RecordingSurface implements PixelSurface {
  readonly ops: DrawImageOptions[] = [];

  constructor(readonly width: number, readonly height: number) {}
  clear(): void {
    this.ops.length = 0;
  }

  drawImage(options: DrawImageOptions): void {
    // options.image -> SurfaceImage with RGBA `data` (and/or `native`)
    // options.matrix -> affine mapping source-rect-local px to surface px
    // options.clip -> convex polygon in surface px, or undefined
    // options.shade / tint / blend / opacity multiply the sampled colour
    this.ops.push(options);
  }
}

const surface = new RecordingSurface(16, 16);
renderToSurface(surface, drawList, texturesById, 0);
```

Contract details that are easy to get wrong:

- `matrix` maps **source-rect-local** coordinates: the top-left of `sourceRect`
  is `(0, 0)`; add `sourceRect.x/y` when sampling the sheet.
- `clip` is in surface pixels, may be wound either way, and is always convex with
  at least three points.
- `shade` scales RGB; `tint` multiplies RGB per channel from `0xRRGGBB`; both
  compose. `blend: 'copy'` replaces rather than source-over; `opacity` is extra
  source alpha in `0..1`.
- `affineForQuad`, `applyAffine`, `invertAffine` and `surfaceFromRgba` are
  exported from `@itemframe/render` and `@itemframe/render/surface`.

## Disposal

| Object | `dispose()` effect |
|---|---|
| `IconElement` | removes `el`, cancels its rAF subscription and `ResizeObserver`, drops backend caches |
| `ItemRenderer` | disposes every tracked icon, removes its `resize` listener, disposes a provider it created, clears CSS tint caches |
| `TextureProvider` | clears the LRU and revokes every object URL it created |
| `Canvas2DSurface` | clears the shaded-frame and sheet caches |
| `Css3dScene` | removes the scene root |

`ItemRenderer.dispose()` does not dispose a `TextureProvider` you passed in —
ownership stays with the caller; no listener, timer or rAF survives disposal.
See [packs.md](packs.md) for where the bytes come from.
