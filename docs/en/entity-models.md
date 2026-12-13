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

A `minecraft:special` item definition is vanilla's "an entity renderer draws this,
the JSON model has no geometry". The overlay ships **one base model per renderer
kind**, and the resolver combines it with the definition's parameters:

| Special kind | Definition field | Overlay base model |
|---|---|---|
| `banner` | `color` | `special/banner` (colour token → `entity/banner/<colour>`, aliased to the tinted base sheet) |
| `chest` | `texture` (default `normal`) | `special/chest` → `entity/chest/<texture>` |
| `shulker_box` | `texture` (default `shulker`) | `special/shulker_box` → `entity/shulker/<texture>` |
| `copper_golem_statue` | `texture` (full path) | `special/copper_golem_statue` → `entity/copper_golem/<file>` |
| `head` | `kind` | `special/head/skeleton`, `/wither_skeleton`, `/zombie`, `/creeper`, `/dragon`, `/piglin` |
| `player_head` | — | `special/head/player` |
| `shield`, `decorated_pot`, `conduit` | — | `special/<kind>` |

The definition text drives the choice, so **one base model covers every variant**:
all four waxed copper chests are the same chest geometry with the copper texture,
and every dyed shulker box is the same box with `entity/shulker/shulker_<colour>`.

Layering still matters:

```
your pack defines the special item however it likes   → the definition is parsed
your pack ships its own model definition              → your model wins, untouched
nobody has geometry                                   → null + `model/unsupported`
```

A resource pack that ships its own geometry keeps working; the overlay only fills
gaps. This is also why the overlay does not need to know about texture packs: it
never draws anything a pack already draws.

### Heads and poses

The seven head kinds have fixed textures, so each is its own base model
(`entity/skeleton/skeleton`, `entity/zombie/zombie`, `entity/player/wide/steve`, …).
The copper golem statue is selected on a block-state property the item icon does
not have; the resolver takes the **first case** (`sitting`), which is what
vanilla's default state shows.

## Filtering

```ts
createEntityModelOverlay({ include: ['chest', 'head/skeleton'] });
createEntityModelOverlay({ exclude: ['decorated_pot'] });
createEntityModelOverlay({ pretty: true });       // indented JSON in the pack
```

Lower-level helpers, for building a real pack directory or inspecting the data:

```ts
import { describeEntityModels, entityModelFiles, materializeEntityModels } from '@itemframe/entity-models';

describeEntityModels();
// { bases: [{ id: 'special/banner', hasGeometry: true }, ...], total: 14 }

entityModelFiles();          // { 'assets/itemframe/models/special/chest.json': '{...}', ... }
materializeEntityModels();   // Map<'special/chest', model>
```

## Regenerating and auditing

The data is generated from the hand-authored geometry in the original site's pack:

```bash
node scripts/generate-special-bases.mjs \
  --source <repo>/assets/minecraft \
  --out packages/entity-models/src/special-bases.ts
```
