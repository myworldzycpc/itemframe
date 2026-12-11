# @itemframe/entity-models

[简体中文](README.zh-Hans.md)

Optional 3D icons for the Minecraft items that are rendered as **entities**, not
models: chests, beds, banners, shulker boxes, skulls, conduits, decorated pots.

```bash
npm install @itemframe/entity-models
```

Vanilla draws these items with a `builtin/entity` placeholder, so a web renderer
shows a blank or flat slot. This package supplies hand-authored cube geometry —
and nothing else.

## Usage

Mount it at the **bottom** of the pack stack:

```ts
import { createItemFrame } from 'itemframe';
import { createEntityModelOverlay } from '@itemframe/entity-models';

const app = await createItemFrame({
  packs: [
    createEntityModelOverlay(),          // lowest priority: a fallback
    { type: 'dir', baseUrl: '/packs/vanilla' },
  ],
});
```

Order matters. `ModelResolver` skips definitions that cannot produce drawable
output, so:

- your pack has real geometry → **your pack wins**, untouched;
- your pack only has the vanilla placeholder → **the overlay fills the gap**.

That means a resource pack which ships its own chest model keeps working, and the
same application still renders chests when the pack does not.

## What it covers

| Family | Count | Notes |
|---|---:|---|
| Banners | 16 | one geometry; names `entity/banner/<colour>`, aliased to the single white `entity/banner_base` + dye tint by `@itemframe/render` |
| Beds | 16 | one geometry, `block/<colour>_bed_*` |
| Chests | 7 | normal, trapped, ender, copper ×4 weathering states |
| Misc | 5 | `conduit`, `decorated_pot`, `shield`, `straw_bed`, `template_shulker_box_3d` |

The sixteen coloured **shulker boxes** render too, indirectly: each
`<colour>_shulker_box` model in your pack already parents to
`item/template_shulker_box_3d`, and that template is what this package supplies.

```ts
import { describeEntityModels } from '@itemframe/entity-models';
console.log(describeEntityModels());
// { families: [{ family: 'banner', count: 16 }, { family: 'bed', count: 16 }],
//   singles: ['chest', 'conduit', ...], total: 44 }
```

## Textures are yours

This package ships **no textures**. The models reference ids such as
`entity/chest/normal` and `block/red_bed_head_up`; those must come from the pack
you load. A client jar has them; a block-only resource pack may not, in which case
that icon shows the missing-texture placeholder. Banners are the exception: the
geometry names per-colour paths, but vanilla ships the single white
`entity/banner_base`, so the renderer aliases the id and applies the dye tint — you
only need the base texture.

## Filtering

```ts
// Only the items you care about.
createEntityModelOverlay({ include: ['chest', 'trapped_chest', 'ender_chest'] });

// Everything except beds.
createEntityModelOverlay({ exclude: ['red_bed', 'blue_bed'] });
```

`entityModelFiles()` returns the raw `path → JSON` map if you would rather write a
real pack directory, and `materializeEntityModels()` gives you the parsed objects.

## Licence and provenance

MIT, geometry only. Every file passed an automated audit against a vanilla client
jar: included only when vanilla has **no geometry** for the item, excluded when a
file would be byte-identical to, or re-model, a Mojang asset. See
[PROVENANCE.md](PROVENANCE.md).

Not an official Minecraft product. Not approved by or associated with Mojang
Studios or Microsoft.
