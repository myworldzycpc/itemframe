# CLI

`itemframe-cli` builds reproducible packs and static icon output. It is
the answer to "where did your data come from?" — run it against files you own and
the answer is *from the same command you can run*.

```bash
npx itemframe-cli pack build --client 1.21.5.jar --out ./packs/vanilla
```

## Why a pack instead of loose files

A resource pack is a pile of files with override rules. Loading one in a browser
means listing thousands of paths, fetching them one by one and re-deriving
indexes on every page load. A prebuilt pack moves all of that offline:

- one `pack.json` manifest describing the pack;
- a trimmed `assets/` and `data/` tree with overrides already resolved;
- an `index/` directory the runtime reads instead of scanning.

The output is deterministic: rebuilding an unchanged pack produces identical
bytes, so a version bump does not create a thousand-line diff.

## `pack build`

```
itemframe-cli pack build [options]

  --client <jar|dir>      client jar, or an extracted version directory
  --mods <dir|jar>        mod jars; a directory means every .jar inside
  --resource-packs <p>    resource pack zip or directory (repeatable)
  --data-packs <p>        data pack zip or directory (repeatable)
  --out <dir>             output directory (required)
  --version <string>      Minecraft version recorded in the manifest
  --locale <locale>       locale for the name index (default en_us)
  --skip-recipes          do not build the recipe index
  --clean                 delete the output directory first
  --verbose               print per-step counts
```

### Override order

Inputs are stacked lowest priority first, which matches the game:

```
client jar → mods (alphabetical) → resource packs → data packs
```

Later sources win **per file**. A resource pack that overrides one texture
changes exactly one texture; every other file still comes from the client jar.
The builder writes the *resolved* winner for each path, so the output has no
duplicates and no load-order ambiguity.

Mod jars are sorted alphabetically rather than in directory order, because
filesystem order differs between machines and would make builds irreproducible.

### Output layout

```
packs/vanilla-1.21.5/
├── pack.json                 # ItemFrame manifest (schema 1)
├── pack.mcmeta               # only when the source declared a pack_format
├── assets/<ns>/...
├── data/<ns>/...
└── index/
    ├── items.json            # item ids with a model or definition
    ├── models.json           # every model id
    ├── names.<locale>.json   # translation table
    ├── tags.json             # tag id -> members
    ├── stack-limits.json     # item id -> max stack size
    ├── creative-tabs.json    # presentation groups
    └── recipes.json          # normalised recipe index
```

`pack.json`:

```json
{
  "schema": 1,
  "name": "ItemFrame pack 1.21.5",
  "minecraft": "1.21.5",
  "packFormat": 55,
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "generator": "itemframe-cli",
  "sources": [{ "name": "1.21.5.jar", "kind": "zip" }],
  "namespaces": ["minecraft", "elements_plus"],
  "features": ["models", "items", "labels", "tags", "stack-limits", "recipes"],
  "indexes": {
    "items": "index/items.json",
    "models": "index/models.json",
    "names": "index/names.en_us.json",
    "tags": "index/tags.json",
    "recipes": "index/recipes.json"
  }
}
```

### What each index is for

| Index | Consumer | Why precomputed |
|---|---|---|
| `items` | creative inventory, recipe book | avoids probing 1,400 model paths |
| `models` | model resolver fallbacks | lets the resolver skip 404s |
| `names` | tooltips, recipe book | one fetch instead of per-namespace lang files |
| `tags` | recipe matching | expands nested tags once, offline |
| `stack-limits` | inventory | avoids walking every item definition |
| `creative-tabs` | creative inventory | vanilla tabs live in code, not data |
| `recipes` | recipe book, planner | parsing 1,400 files at load is seconds |

## `pack merge`

```
itemframe-cli pack merge <pack...> --out <dir>
```

Combines already-built packs. Useful when a base pack is shared between sites and
each site adds its own overlay: build once, merge cheaply.

The merged manifest records every contributor and keeps the highest-priority
`minecraft` version and `packFormat`.

## `pack validate`

```
itemframe-cli pack validate <pack>
```

Checks:

- `pack.json` exists, parses, and matches the schema;
- every path in `indexes` exists and parses;
- entry counts per index;
- warnings for a missing Minecraft version or missing indexes.

Exits non-zero on error, so it can gate a deploy:

```yaml
- run: npx itemframe-cli pack build --client game.jar --out public/packs
- run: npx itemframe-cli pack validate public/packs
```

## Programmatic use

```ts
import { buildPack, validatePack } from 'itemframe-cli';

const report = await buildPack({
  client: '1.21.5.jar',
  mods: ['./mods'],
  out: './packs/site',
  locale: 'zh_cn',
  version: '1.21.5',
});

console.log(report.indexes.items.length, 'items');
```

`buildPack` returns the manifest, the built indexes and byte counts, so a build
script can print a summary or fail on a threshold.

## Reproducibility

- source order is explicit (mods sorted, packs in CLI order);
- every index is written with sorted keys and `\n` newlines;
- the only timestamp is `generatedAt`, which callers can strip before diffing;
- recipe and model ids are normalised through `@itemframe/core`, so two packs
  built from the same inputs produce identical ids.

To verify: build twice into different directories and diff them, ignoring
`generatedAt`.

## `icons`

Render item icons to PNG files without a browser.

```
itemframe-cli icons --pack <dir|jar|zip> --out <dir> [options]

  --pack <path>        input pack; repeatable, lowest priority first
  --items <id,id>      item ids to render; repeatable and comma separated
  --items-file <path>  one id per line, `#` starts a comment
  --all                render every item in index/items.json (or every item model)
  --entity-models      add @itemframe/entity-models as the base pack
  --out <dir>          output directory (required)
  --size <px>          edge length, default 32
  --context <name>     display context, default `gui`
  --keep-empty         write fully transparent icons instead of skipping them
  --no-manifest        do not write icons.json
```

```bash
itemframe-cli icons --pack ./packs/vanilla --all --size 64 \
  --entity-models --out ./public/icons
```

Output is namespaced so mod items cannot collide, and a manifest records what was
rendered:

```
public/icons/
├── icons.json
├── minecraft/diamond_sword.png
└── mymod/machine_part.png
```

`icons.json`:

```json
{ "schema": 1, "size": 64, "context": "gui", "count": 2,
  "items": [{ "id": "minecraft:diamond_sword", "file": "minecraft/diamond_sword.png" }] }
```

Items that cannot be rendered are **skipped and reported**, not fatal: a
1,400-item pack should not fail because one mod entry is broken.

```
Rendering 1408 icon(s) at 64px (gui)
Wrote 1402 icon(s); skipped 6
Skipped 6:
  mymod:broken_item: no drawable model
  ...
```

`--entity-models` matters for chests, beds, banners and skulls: vanilla has no
geometry for them, so without the overlay those icons come out empty. See
[entity-models.md](entity-models.md).

Icons are rendered by the same pipeline as the browser (`ModelResolver` →
`projectQuads` → `SoftwareSurface` → `encodePng`), so a pre-rendered icon and a
live one are the same pixels.

## Not implemented yet

`atlas` (texture atlas packing) is specified in
[features.md](../_internal/features.md) and not implemented. The primitives it
needs are already in `@itemframe/render`.
