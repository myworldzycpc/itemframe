# Provenance and licensing

This package contains **item model JSON only** — cuboid geometry that was written
by hand for this library. It contains no textures, sounds, language files, or any
other file taken from a Minecraft client.

## Why these models can be MIT licensed

Vanilla does not ship block-style geometry for the items covered here. For chests,
beds, banners, shulker boxes, skulls, conduits and decorated pots, the client
renders an *entity*: the item model is either

- a `builtin/entity` placeholder with no `elements`, or
- a `type: "special"` item definition pointing at a hard-coded renderer.

There is therefore nothing in the client jar to copy from. The geometry in this
package is an independent expression of "what a chest looks like", produced by
hand. That is the same category as a resource pack's own models, and is what the
inclusion rule below enforces mechanically.

The models reference texture ids (`entity/chest/normal`, `block/red_bed_head_up`,
`entity/banner/red`, …). Those files are **not** included; they are read from the
user's own pack at runtime. Without them the icons render as the missing-texture
placeholder, which is the correct behaviour.

## The inclusion rule

A model from the source set is included only when **both** hold:

1. the vanilla client has no geometry for that item — its `models/item/<id>.json`
   is absent, or has an empty/absent `elements` array; and
2. the local file is not byte-identical to the client's copy.

Anything that re-models real vanilla geometry is excluded, because that would be
a derivative of a Mojang asset rather than an original work.

`scripts/generate-entity-models.mjs` applies this rule against a client jar and
records the exclusions in the generated file's header. Re-running it against a new
client version is how this package is audited.

## Audit result (client 26.3)

| Outcome | Count | Items |
|---|---:|---|
| Included (vanilla has no geometry) | 44 | see below |
| Excluded — byte-identical to vanilla | 1 | `spyglass_in_hand` |
| Excluded — re-models vanilla geometry | 0 | — |
| Skipped — no geometry of their own | 1396 | ordinary block/item models |

Included set:

- **banners** ×16 — one geometry, texture `entity/banner/<colour>`
- **beds** ×16 — one geometry, textures `block/<colour>_bed_*` plus shared
  `block/bed_*`
- **chests** — `chest`, `trapped_chest`, `ender_chest`, `copper_chest`,
  `exposed_copper_chest`, `weathered_copper_chest`, `oxidized_copper_chest`
- **misc** — `conduit`, `decorated_pot`, `shield`, `straw_bed`,
  `template_shulker_box_3d`

`template_shulker_box_3d` is what makes the sixteen coloured shulker boxes render:
each `*_shulker_box` model in the user's pack already parents to it, so supplying
the template is enough — the overlay does not duplicate them.

## Trademarks

"Minecraft" is a trademark of Mojang Studios. This package is not an official
Minecraft product and is not approved by or associated with Mojang or Microsoft.
It ships no game assets; see [the library's legal page](../../docs/en/legal.md).
