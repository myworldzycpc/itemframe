# Entity models

Some Minecraft items are not drawn from block geometry. A chest, bed, banner,
shulker box, skull, conduit or decorated pot is an **entity**: the item model is a
`builtin/entity` placeholder (or, on 1.21.4+, a `type: "special"` item definition)
and the client runs a dedicated renderer.

A web page has no entity renderer. Without help, those icons come out blank or
flat. `@itemframe/entity-models` fills that gap with hand-authored cube geometry —
and nothing else.

## Why it is a separate package

The core library promises to ship no Minecraft content: it renders whatever pack
you give it. Entity geometry is different in kind — it is *new* content that has
to come from somewhere. Keeping it in an opt-in package means:

- `itemframe`, `@itemframe/render`, `@itemframe/presets` stay content-free;
- hosts that only need normal items never download it;
- the provenance of every included file can be audited in one place
  ([PROVENANCE.md](../../packages/entity-models/PROVENANCE.md)).

## Usage

```ts
import { createItemFrame } from 'itemframe';
import { createEntityModelOverlay } from '@itemframe/entity-models';

const app = await createItemFrame({
  packs: [
    createEntityModelOverlay(),      // 1st = lowest priority: a fallback
    { type: 'dir', baseUrl: '/packs/vanilla-1.21.5' },
  ],
});
```

The overlay must be **first** in the array. `packs` is ordered lowest priority
first, and the overlay is a *fallback layer*, not an override.

## How the fallback works

`ModelResolver.resolveDrawable()` walks the pack stack for a model id and skips
definitions that cannot produce drawable output:

| Definition | Drawable? | Why |
|---|---|---|
| `{ "parent": "builtin/entity" }` | no | placeholder; vanilla renders an entity |
| display-only model (no `elements`, no `layer0`) | no | nothing to draw |
| `type: "special"` item definition | no | points at a hard-coded renderer |
| model with `elements` | yes | geometry |
| model with `layer0..N` | yes | flat sprite layers |

So the resolution is:

```
your pack has real geometry  →  your model wins, untouched
your pack only has a stub    →  the overlay supplies geometry
nobody has geometry          →  null + a `model/unsupported` diagnostic
```

A resource pack that ships its own chest model therefore keeps working, and the
same application still renders chests when the pack does not. This is also why the
overlay does not need to know about texture packs at all: it only replaces models
that render nothing.

## What is covered

| Family | Count | Textures it expects |
|---|---:|---|
| Banners | 16 | `entity/banner/<colour>`, aliased by the renderer to the single `entity/banner/banner_base` sheet plus the dye tint |
| Beds | 16 | `block/<colour>_bed_*` plus shared `block/bed_*` |
| Chests | 7 | `entity/chest/{normal,trapped,ender,copper*}` |
| Misc | 5 | `conduit`, `decorated_pot`, `shield`, `straw_bed`, `template_shulker_box_3d` |

The sixteen coloured **shulker boxes** render as a side effect: each
`<colour>_shulker_box` model in your pack already parents to
`item/template_shulker_box_3d`, so the overlay only has to provide that template.

The banner models name a per-colour texture path, but vanilla has no such files:
it ships one white `entity/banner/banner_base` and colourises it with the dye colour.
`projectQuads` resolves that (`bannerTextureAlias` → `BANNER_BASE_TEXTURE` +
`BANNER_DYE_COLORS`) and every backend tints the same texels, so a banner icon
needs only the base texture from your pack.

### Missing textures

This package ships no textures. If your pack has the model but not the texture,
the icon degrades to the missing-texture placeholder and a `model/missing-texture`
diagnostic is emitted. A client jar has them; a block-only resource pack may not.

## Filtering

```ts
createEntityModelOverlay({ include: ['chest', 'trapped_chest'] });
createEntityModelOverlay({ exclude: ['red_bed'] });
createEntityModelOverlay({ pretty: true });       // indented JSON in the pack
```

Lower-level helpers, for building a real pack directory or inspecting the data:

```ts
import { describeEntityModels, entityModelFiles, materializeEntityModels } from '@itemframe/entity-models';

describeEntityModels();
// { families: [{ family: 'banner', count: 16 }, { family: 'bed', count: 16 }],
//   singles: ['chest', 'conduit', 'copper_chest', ...], total: 44 }

entityModelFiles();          // { 'assets/minecraft/models/item/chest.json': '{...}', ... }
materializeEntityModels();   // Map<item, model>
```

## Regenerating and auditing

The data is generated, not hand-maintained:

```bash
node scripts/generate-entity-models.mjs \
  --source <repo>/assets/minecraft/models/item \
  --jar ~/.minecraft/versions/<ver>/<ver>.jar \
  --out packages/entity-models/src/models.generated.ts
```

The script applies the inclusion rule (vanilla must have **no geometry** for the
item, and the file must not be byte-identical to the client's) and proves that the
family fold is lossless by expanding each template back and comparing it to the
original. Exclusions are recorded in the generated file's header.

## Limitations

- Geometry only. Variants that depend on entity state — an open chest lid, a
  banner's pattern layers, a bed's occupied state — are not modelled; the icon is
  the closed/default shape.
- `straw_bed` and `template_shulker_box_3d` are the only provided files that are
  not tied to an entity placeholder in vanilla; they are original geometry for
  items that vanilla also renders as entities.
- The overlay is a pack, so it participates in normal override rules: a pack can
  shadow any of its files by providing the same path.
