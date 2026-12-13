# Provenance and licensing

This package contains **item model JSON only** — cuboid geometry that was written
by hand for this library (carried over from the original site's resource pack). It
contains no textures, sounds, language files, or any other file taken from a
Minecraft client.

## Why these models can be MIT licensed

Vanilla does not ship block-style geometry for the items covered here. For chests,
beds, banners, shulker boxes, skulls, copper golem statues, conduits and decorated
pots, the client renders an *entity*: the item model is either

- a `builtin/entity` placeholder with no `elements`, or
- a `type: "special"` item definition pointing at a hard-coded renderer.

There is therefore nothing in the client jar to copy from. The geometry in this
package is an independent expression of "what a chest looks like", produced by
hand. That is the same category as a resource pack's own models, and is what the
inclusion rule below enforces mechanically.

The models reference texture ids (`entity/chest/*`, `entity/banner/banner_base`,
`entity/player/wide/steve`, …). Those files are **not** included; they are read
from the user's own pack at runtime. A `\u0000texture\u0000` token marks the spot
where the `minecraft:special` definition supplies the path (chests, shulker boxes,
copper golem statues). Without the textures the icons render as the
missing-texture placeholder, which is the correct behaviour.

## The inclusion rule

A model from the source set is included only when **both** hold:

1. the vanilla client has no geometry for its kind — the item definition is
   `builtin/entity` or `type: "special"`, so the client file has no `elements`; and
2. the local file is not byte-identical to the client's copy.

Anything that re-models real vanilla geometry is excluded, because that would be
a derivative of a Mojang asset rather than an original work.

`scripts/generate-special-bases.mjs` reproduces `src/special-bases.ts` from the
source pack. Re-running it against a new client version is how this package is
audited.

## Audit result (client 26.4)

| Outcome | Count | Kinds |
|---|---:|---|
| Included (vanilla has no geometry) | 14 | see below |
| Excluded — byte-identical to vanilla | 0 | — |
| Excluded — re-models vanilla geometry | 0 | — |

Included base models:

| Base id | Kinds | Geometry |
|---|---|---:|
| `special/banner` | 16 banners (`color` → dye tint) | 18 quads |
| `special/chest` | `chest`, `trapped_chest`, `ender_chest`, copper chests ×7 (incl. waxed) | 18 quads |
| `special/copper_golem_statue` | 8 statues (plain/oxidized/waxed × poses) | 54 quads |
| `special/head/skeleton` … `/dragon` | 6 mob heads | 6–42 quads |
| `special/head/player` | `player_head` | 6 quads |
| `special/shulker_box` | 17 shulker boxes (`texture` → colour) | 12 quads |
| `special/shield` | `shield`, blocking shield | 6 quads |
| `special/decorated_pot` | `decorated_pot` | 18 quads |
| `special/conduit` | `conduit` | 6 quads |

The descriptor `type` drives the choice: the resolver parses
`assets/<ns>/items/<id>.json`, reads the special model's `color` / `texture` /
`kind`, and combines it with the matching base. That is why a single chest base
covers every waxed copper variant.

## Trademarks

"Minecraft" is a trademark of Mojang Studios. This package is not an official
Minecraft product and is not approved by or associated with Mojang or Microsoft.
It ships no game assets; see [the library's legal page](../../docs/en/legal.md).
