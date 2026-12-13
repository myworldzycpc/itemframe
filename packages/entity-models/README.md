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

One **base model per special renderer kind**. The item definition supplies the
parameters, so a handful of models cover every item variant:

| Base | Covers | Parameter |
|---|---|---|
| `special/banner` | 16 banners | `color` → dye tint over `entity/banner/banner_base` |
| `special/chest` | chest, trapped, ender, 7 copper chests (incl. waxed) | `texture` → `entity/chest/<texture>` |
| `special/shulker_box` | 17 shulker boxes | `texture` → `entity/shulker/<texture>` |
| `special/copper_golem_statue` | 8 statues (plain/oxidized/waxed) | `texture` path |
| `special/head/*` | 6 mob heads + player head | `kind` |
| `special/shield`, `special/decorated_pot`, `special/conduit` | one each | — |

```ts
import { describeEntityModels } from '@itemframe/entity-models';
console.log(describeEntityModels());
// { bases: [{ id: 'special/banner', hasGeometry: true }, ...], total: 14 }
```

## Textures are yours

This package ships **no textures**. The models reference ids such as
`entity/chest/normal` and `entity/player/wide/steve`; those must come from the pack
you load. A client jar has them; a block-only resource pack may not, in which case
that icon shows the missing-texture placeholder. Banners are the exception: the
geometry names per-colour paths, but vanilla ships the single white
`entity/banner_base`, so the renderer aliases the id and applies the dye tint — you
only need the base texture.

## Filtering

```ts
// Only the items you care about.
createEntityModelOverlay({ include: ['chest', 'head/skeleton'] });

// Everything except beds.
createEntityModelOverlay({ exclude: ['decorated_pot'] });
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
