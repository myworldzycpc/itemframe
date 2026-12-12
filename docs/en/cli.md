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
  --assets-root <dir>     .minecraft/assets directory (requires --asset-index)
  --asset-index <id>      indexes/<id>.json under --assets-root (e.g. 36)
  --mods <dir|jar>        mod jars; a directory means every .jar inside
  --resource-packs <p>    resource pack zip or directory (repeatable)
  --data-packs <p>        data pack zip or directory (repeatable)
  --out <dir>             output directory (required)
  --version <string>      Minecraft version recorded in the manifest
  --locale <locale>       locale for the name index (default en_us)
  --stack-limits <json>   merge a JSON stack-size table into index/stack-limits.json
  --creative-tabs <json>  normalise a curated creative-tab list into index/creative-tabs.json
  --skip-recipes          do not build the recipe index (build and merge)
  --clean                 delete the output directory first
  --verbose               print per-step counts
```

Filters are repeatable and are checked per file: a path must pass the namespace
filter (if given), match at least one include path or id (when any are given),
and match no exclude glob.

```
  --include-namespace <ns>   keep only assets/<ns>/ and data/<ns>/
  --include-path <glob>      keep paths matching a glob; `*` stops at `/`, `**` crosses it
  --exclude-path <glob>      drop paths matching a glob
  --include-id <ns:path>     keep files whose basename is exactly the id's path
                             (`**/<path>.*`); a path heuristic, not a
                             dependency walk (no lang, no aliased textures)
```

The same filtered view feeds the copy step and the index builders, so
`index/items.json` never lists an item whose model was filtered away. Root
metadata (`pack.mcmeta`, `pack.json`) is never filtered, and the filters used are
recorded in `pack.json` under `filters` for provenance.

`--include-id` names a **file**, not a prefix. `ns:path` expands to
`assets/<ns>/**/<path>.*`, `data/<ns>/**/<path>.*`, plus a second pattern without
the extension so an extension-less file named exactly after the id is kept too
(the `**/` token matches zero directories, so top-level files are included). It
covers models, item definitions, blockstates, textures, recipes and tags named
after the id, but not shared `lang/*.json` files or textures whose file name
differs from the id.

The heuristic is deliberately shallow: it does **not** walk dependencies, so a
file that references the id under another name (an aliased texture, a shared
language file, a parent model in a shared path) is not pulled in. Add an
`--include-path` for those.

### Creative tabs

`index/creative-tabs.json` is the canonical creative-tab list the runtime reads;
there is no separate host copy at runtime. `--creative-tabs <file>` replaces the
heuristic classifier with a curated list at build time. The file is either a JSON
array or `{ "tabs": [...] }`; each entry is `{ id, title?, icon?, items }`:

```bash
itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --creative-tabs data/creative-tabs.json \
  --out ./packs/vanilla
```

The CLI normalises the input to the canonical shape, so the index format is the
same whether you curated it or not:

```json
[
  {
    "id": "building_blocks",
    "title": "itemGroup.buildingBlocks",
    "icon": "bricks",
    "items": ["minecraft:acacia_boat", "minecraft:acacia_button"]
  }
]
```

- `title` is a translation key and defaults to `itemGroup.<id>`.
- `icon` is an item id and defaults to the tab's first item (the field is omitted).
- `items` are item ids; bare ids are normalised to `minecraft:`.
- Array order is display order: the preset fills the top row, then the bottom row,
  then paginates the overflow with the strip pager. There are no row/column or
  `alignedRight` fields.
- `op` is a reserved id. The CLI collects every operator item (`isOpItem`:
  command blocks, barrier, light, structure block/void, jigsaw, debug stick and
  test blocks) into the `op` tab, removes them from every other tab, and appends
  that tab last. The preset renders it as the fixed "管理员用品" admin tab, laid
  out only when the pack has op items.
- Unknown item ids and empty tabs are dropped.

Without `--creative-tabs` the pattern classifier runs and emits the **same**
canonical shape, so a pack's index never changes format. `pack merge` rebuilds the
index with the classifier and does not take a curated list (curate the final build
with `--creative-tabs` if needed).

### Minecraft's asset store

Language files, sounds and fonts are frequently **not** inside the client jar;
Minecraft keeps them in the content-addressed store under `.minecraft/assets`.
`--assets-root` plus `--asset-index` insert that store directly after the client
jar — the other half of vanilla — so it wins over the jar for paths both contain,
while mods and resource packs still override it.

```bash
# Only the vanilla language files, straight from the asset store.
itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --assets-root ~/.minecraft/assets \
  --asset-index 36 \
  --include-namespace minecraft \
  --include-path 'assets/minecraft/lang/*' \
  --out ./packs/lang
```

Both flags are required together, and the index id is explicit on purpose: it is
the launcher's *asset* version (`36`, `17`, …), which must match the client jar;
guessing the newest index would silently mix game versions. Filters apply to the
asset store too.

### Override order

Inputs are stacked lowest priority first, which matches the game:

```
client jar → .minecraft/assets (optional) → mods (alphabetical) → resource packs → data packs
```

The asset store, when requested, sits directly after the client jar — it is the
other half of vanilla, so it wins over the jar for paths both contain while mods
and packs still override it. Later sources win **per file**. A resource pack that
overrides one texture changes exactly one texture; every other file still comes
from the client jar. The builder writes the *resolved* winner for each path, so
the output has no duplicates and no load-order ambiguity.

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
    ├── creative-tabs.json    # canonical tab list ([{ id, title, icon?, items }])
    └── recipes.json          # raw recipe JSON + tags
```

`pack.json` (indexes and features are derived from the build; `filters` is only
present when a filter was used, so unfiltered builds stay byte-comparable):

```json
{
  "schema": 1,
  "name": "ItemFrame pack 1.21.5",
  "minecraft": "1.21.5",
  "packFormat": 55,
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "generator": "itemframe-cli",
  "sources": [
    { "name": "1.21.5.jar", "kind": "zip" },
    { "name": "assets-36", "kind": "asset-index" }
  ],
  "namespaces": ["minecraft", "elements_plus"],
  "features": ["models", "items", "textures", "lang", "tags", "recipes"],
  "indexes": {
    "items": "index/items.json",
    "models": "index/models.json",
    "names": "index/names.en_us.json",
    "tags": "index/tags.json",
    "stackLimits": "index/stack-limits.json",
    "creativeTabs": "index/creative-tabs.json",
    "recipes": "index/recipes.json"
  },
  "filters": { "includeNamespaces": ["minecraft"], "includePaths": ["assets/minecraft/lang/*"] }
}
```

### What each index is for

| Index | Consumer | Why precomputed |
|---|---|---|
| `items` | creative inventory, recipe book | avoids probing 1,400 model paths |
| `models` | model resolver fallbacks | fed to `ModelResolverOptions.knownModels` so the item chain skips 404s |
| `names` | tooltips, recipe book | one fetch instead of per-namespace lang files |
| `tags` | recipe matching | expands nested tags once, offline |
| `stack-limits` | inventory | avoids walking every item definition |
| `creative-tabs` | creative inventory | canonical `[{ id, title, icon?, items }]` list; the runtime reads it as the single creative-tab source |
| `recipes` | recipe book, planner | parsing 1,400 files at load is seconds |

`index/recipes.json` stores the **raw** recipe JSON (plus tags), not normalised
recipes: the runtime re-parses it with the same parser the CLI used, so there is
one definition of what a recipe means.

## `pack merge`

```
itemframe-cli pack merge <pack...> --out <dir>
```

Combines already-built packs. Useful when a base pack is shared between sites and
each site adds its own overlay: build once, merge cheaply. The merged manifest
records every contributor and keeps the highest-priority `minecraft` version and
`packFormat`. `--clean` and `--skip-recipes` apply to merge as well.

The important difference from copying is that **merge reindexes the merged
tree**: it copies the resolved `assets/` and `data/`, removes any inherited
`index/`, and rebuilds every index from the result. That is what makes the
base + filtered-extras workflow correct — the merged `index/items.json` lists
the base's items *and* the extras', instead of inheriting whichever manifest had
priority.

```bash
# 1. Base: complete vanilla, unfiltered, plus language/sounds from the asset store.
npx itemframe-cli pack build \
  --client 1.21.5.jar --assets-root ~/.minecraft/assets --asset-index 36 \
  --out ./packs/base

# 2. Extras: only one mod item (path heuristic) plus that mod's lang files.
npx itemframe-cli pack build \
  --mods ./mods/elements-plus-1.0.0.jar \
  --include-id elements-plus:steel_pipe \
  --include-path 'assets/elements-plus/lang/*' \
  --out ./packs/extras

# 3. Merge: index/items.json then lists every vanilla item AND elements-plus:steel_pipe.
npx itemframe-cli pack merge ./packs/base ./packs/extras --out ./packs/site
```

`--include-id elements-plus:steel_pipe` keeps only the exact `steel_pipe` files:
`models/item/steel_pipe.json`, `blockstates/steel_pipe.json`,
`textures/block/steel_pipe.png`, `recipe/crafting/steel_pipe.json`, and so on. It
does **not** match the `steel_pipe_i` / `rust_steel_pipe` / `waxed_steel_pipe`
neighbours or `steel_pipe_from_rust`, because the basename must equal the id's
path (followed by `.` + extension). The mod's lang files need their own
`--include-path` because the id heuristic only looks at paths named exactly after
the id. A namespaced subpath works the same way: `minecraft:block/stone` matches
`**/block/stone.*`.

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
import { buildPack, mergePacks, validatePack } from 'itemframe-cli';

const report = await buildPack({
  client: '1.21.5.jar',
  mods: ['./mods'],
  out: './packs/site',
  locale: 'zh_cn',
  version: '1.21.5',
  // Language files and sounds come from the asset store, not the jar.
  assetsRoot: '~/.minecraft/assets',
  assetIndex: '36',
  // One filtered view for both the copy step and the indexes.
  filters: {
    includeNamespaces: ['elements-plus'],
    excludePaths: ['assets/elements-plus/sounds/**'],
  },
  // Minecraft has no data file for stack sizes; supply a JSON table.
  stackLimits: './stack-limits.json',
  // Extra sources without a path input (e.g. a generated overlay); stacked last.
  sources: [generatedOverlay],
});

console.log(report.indexes.items.length, 'items');

await mergePacks(['./packs/base', './packs/extras'], './packs/site', { skipRecipes: false });
const check = await validatePack('./packs/site');
if (!check.ok) console.error(check.errors);
```

`buildPack` returns the manifest, the built indexes and byte counts, so a build
script can print a summary or fail on a threshold. `mergePacks(inputs, out,
options)` reindexes the merged tree exactly like `pack merge`, so its output can
be served directly.

## Reproducibility

- source order is explicit (mods sorted, packs in CLI order);
- every index is written with sorted keys and `\n` newlines;
- the only timestamp is `generatedAt`, which callers can strip before diffing;
- filters are recorded in `pack.json` only when used, so an unfiltered build is
  byte-identical to one built before filtering existed;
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
