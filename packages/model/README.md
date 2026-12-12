# @itemframe/model

[简体中文](README.zh-Hans.md)

Minecraft model data in, a camera-independent intermediate representation out.

This package is pure logic: it reads model JSON, item definitions and blockstates
through a `PackReader`, follows `parent` chains, resolves texture variables, and
bakes everything into a [`ModelIR`](../core/README.md) that any renderer can draw.
It never touches the DOM, never loads an image, and never projects a point.

```bash
npm install @itemframe/model @itemframe/assets
```

## Why an IR

The renderers this library grew out of performed display transforms, backface
culling and painter sorting *at load time*. The consequences were concrete: a
model could only be drawn from the angle it was baked for, the Canvas and CSS 3D
backends could not be compared, and hover-rotation was impossible.

Here the split is strict:

```
JSON ──resolve──> ResolvedModel ──bake──> ModelIR ──project──> DrawList (in @itemframe/render)
```

`ModelIR` contains model-space quads, UVs in `0..16` texture units, normals, tint
indices and the `display` metadata — and nothing about the camera.

## Quick start

```ts
import { createPackReader, createResourcePack } from '@itemframe/assets';
import { createDirectorySource } from '@itemframe/assets/node';
import { ModelResolver } from '@itemframe/model';

const source = createDirectorySource('./packs/vanilla-1.21.5');
const reader = createPackReader({ packs: [await createResourcePack(source)] });

const resolver = new ModelResolver({ reader });
const ir = await resolver.bakeItem({ id: 'minecraft:diamond_sword', count: 1 });
```

Pass `knownModels` when the pack publishes a model index (the CLI writes
`index/models.json`) to skip fallback candidates the pack does not contain
instead of issuing a request/404 for each:

```ts
const knownModels = await reader.readJSON<string[]>('index/models.json');
const resolver = new ModelResolver({
  reader,
  ...(Array.isArray(knownModels) && knownModels.length > 0 ? { knownModels } : {}),
});
```

`createItemFrame()` does this automatically; packs without an index keep the old
probing behaviour.

## Resolution order

`resolveItem()` follows the same priority the vanilla client uses:

1. `assets/<ns>/items/<id>.json` — the modern (1.21.4+) item model definition;
2. `assets/<ns>/models/item/<id>.json` — the legacy model, including `overrides`;
3. the block's default blockstate variant, for block items;
4. `block/<id>_inventory` / `_bottom` / `_top`, for buttons and trapdoors;
5. a bare `item/<id>` or `block/<id>` sprite as a last resort.

Every failure is a diagnostic, not an exception: a wiki with one broken pack
should show one wrong icon, not a blank page.

Resolution *probes* several candidate ids per item (`items/`, `models/item/`,
blockstates, `block/*_inventory`, bare sprites) and most of them miss by design,
so those misses are quiet — and with `knownModels` a candidate the index does not
list is not probed at all. `model/not-found` is emitted **once**, only when the
whole fallback chain has run out and the item has neither a model nor a sprite
(the message names the item, not a candidate). A resolver used directly,
`resolver.resolve()`, still reports a missing model id it was asked for.

`minecraft:display_context` resolves to `'gui'` for icons, so an item definition
that branches on hand-held vs slot rendering picks the GUI variant (a spear held
in the hand is a different model). Hosts can override any dispatch property,
including `display_context`, through `ItemModelContext.properties`.

## What is modelled

| Feature | Status |
|---|---|
| `parent` inheritance (textures, elements, display, `gui_light`, `shade`) | yes |
| `elements` / `faces` / `uv` / `rotation` / `cullface` / `tintindex` | yes |
| Texture variables (`#all` → `#base` → `minecraft:block/stone`) | yes |
| `display` per-context defaults and per-field merge | yes |
| 1.21.4 item definitions: `model`, `range_dispatch`, `select`, `condition`, `composite`, `empty` | yes |
| `select`/`range_dispatch` properties: `custom_model_data`, `damage`, `count`, `time`, `display_context` (→ `gui`), host overrides | yes |
| Legacy `overrides` predicates (last match wins, like vanilla) | yes |
| Blockstate `variants` and `multipart` | representative variant |
| Tint sources (`grass`, `foliage`, `water`, `dyed`, `custom_model_data`, `constant`) | yes |
| `gui_light: front` | carried on the IR; applied by the renderer |
| `element.rotation.rescale` | parsed and carried; **not** applied yet (see [docs/](../../docs/en/README.md)) |
| `builtin/entity` | approximated with a flat sprite |

## Public API

| Export | Purpose |
|---|---|
| `ModelResolver` | resolve models and stacks, cache results, report diagnostics |
| `bakeModel` | `ResolvedModel` → `ModelIR` |
| `resolveDisplay`, `displayMatrix` | apply vanilla's per-context transforms |
| `resolveTint`, `parseTintSource` | resolve tint colours from components and biome |
| `evaluateModelDefinition`, `evaluateOverrides` | choose a model for a stack |
| `parseTransformation`, `ItemModelTransform` | parse an item-model `transformation` (matrix or decomposed) |
| `blockstateModels` | pick a representative model for a blockstate |
| `FACE_NORMALS`, `FACE_SHADE`, `FACES` | the geometry constants both backends share |

## Licence

MIT. No Minecraft assets are included; it reads whatever pack you point it at.
