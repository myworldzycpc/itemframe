# itemframe-cli

[简体中文](README.zh-Hans.md)

Build reproducible Minecraft packs for [ItemFrame](../../README.md), from files you
already own.

```bash
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --mods ./mods \
  --resource-packs ./Faithful.zip \
  --out ./public/packs/site \
  --version 1.21.5
```

ItemFrame ships no Minecraft assets. This tool turns *your* client jar, mods and
resource packs into a directory the library can serve: trimmed `assets/` and
`data/` trees plus precomputed indexes, described by a manifest.

## Commands

| Command | Purpose |
|---|---|
| `pack build` | stack inputs by priority, write the resolved tree and indexes |
| `pack merge` | combine packs, copying the merged tree and rebuilding `index/` |
| `pack validate` | check the manifest and every index; exits non-zero on error |
| `icons` | render item icons to PNG files, no browser needed |

```bash
# Pre-render every icon a wiki needs, including chests/beds via the overlay.
npx itemframe-cli icons --pack ./packs/vanilla --all --size 64 \
  --entity-models --out ./public/icons
```

Output is namespaced (`minecraft/diamond_sword.png`) with an `icons.json`
manifest. Unrenderable items are skipped and reported rather than failing the
run. `atlas` (texture atlas packing) is still unimplemented.

## Priority order

```
client jar → mods (alphabetical) → resource packs → data packs
```

Later sources win **per file**. A pack that overrides one texture changes exactly
one texture; the builder writes the resolved winner for each path, so the output
never contains two versions of a file whose load order decides the result.

Mod jars are sorted alphabetically rather than in directory order, because
directory order differs between machines and would make builds irreproducible.

## Filtering a build

`pack build` accepts repeatable glob filters, so a pack can carry one mod's files
instead of a whole client:

```bash
# Only the elements-plus namespace, minus its sounds.
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --resource-packs ./elements-plus.zip \
  --include-namespace elements-plus \
  --exclude-path 'assets/elements-plus/sounds/**' \
  --out ./packs/elements-plus
```

| Flag | Keeps |
|---|---|
| `--include-namespace <ns>` | files under `assets/<ns>/` and `data/<ns>/` |
| `--include-path <glob>` | paths matching at least one glob |
| `--exclude-path <glob>` | drops paths matching any glob |
| `--include-id <ns:path>` | files whose basename is exactly that id's path |

A file is kept when it passes the namespace filter (if any), matches at least one
include path or id (when any are given), and matches no exclude glob. Filters
apply to *every* source in the stack before overrides are resolved, and the same
filtered view feeds both the copy step and the index builders, so
`index/items.json` never lists an item whose model was filtered away. Root
metadata (`pack.mcmeta`, `pack.json`) is never filtered. The filters used are
recorded in `pack.json` under `filters`, so a build can be audited and reproduced.

Glob dialect: `*` and `?` never cross `/`; `**` does, and a `**` segment also
matches zero directories (a pattern built from `assets/x/` + `**` + `/foo*`
matches `assets/x/foo.json` as well as `assets/x/models/foo.json`). Patterns are
case-sensitive and pack-relative.

`--include-id` matches a **file whose basename is exactly the id's path**
(optionally followed by `.` and an extension), not a prefix. `ns:path` expands to
`assets/<ns>/**/<path>.*` and `data/<ns>/**/<path>.*`, plus `**/<path>` itself so
an extension-less file named exactly after the id is kept too. So
`elements-plus:steel_pipe` keeps `models/item/steel_pipe.json`,
`models/block/steel_pipe.json`, `blockstates/steel_pipe.json`,
`textures/block/steel_pipe.png` and `recipe/crafting/steel_pipe.json`, but **not**
`steel_pipe_i.json`, `steel_pipe_from_rust.json`, `rust_steel_pipe.json` or
`waxed_steel_pipe.json`. Namespaced subpaths work the same way:
`minecraft:block/stone` matches `**/block/stone.*`.

This is a documented **path heuristic, not a dependency walk**: it does not keep
name translations (those live in shared `lang/*.json`), textures whose file name
differs from the id, or anything a kept file references indirectly.

## Minecraft asset store (`.minecraft/assets`)

Sounds, language files and fonts are often not inside the client jar; Minecraft
keeps them in a content-addressed store under `.minecraft/assets`. Point the
builder at the store and one index to include them:

| Flag | Purpose |
|---|---|
| `--assets-root <dir>` | the `.minecraft/assets` directory (containing `indexes/` and `objects/`) |
| `--asset-index <id>` | index to read: `indexes/<id>.json`, e.g. `36` |

Both flags are required together. The asset store is inserted directly after the
client jar — it is the other half of vanilla — so it wins over the jar for paths
both contain, while mods and resource packs still override it. The index id is
explicit on purpose: it is the launcher's *asset* version (`36`, `17`, …), which
must match the client jar; guessing the newest file would silently mix game
versions.

```bash
# Only the vanilla language files, straight from the asset store.
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --assets-root ~/.minecraft/assets \
  --asset-index 36 \
  --include-namespace minecraft \
  --include-path 'assets/minecraft/lang/*' \
  --out ./packs/lang
```

Filters apply to the asset store too, so this copies exactly the language files
the jar lacks — sounds stay out because the include path does not match them.

## Filtering part of a pack (base + extras + merge)

`pack build` applies one filter set to *every* source, so it cannot express "keep
all of vanilla, but only one item from this mod". Build the two parts separately
and merge them — `pack merge` reindexes the merged tree, so the result stays
self-consistent:

```bash
# 1. Base: complete vanilla, unfiltered, plus language/sounds from the asset store.
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --assets-root ~/.minecraft/assets --asset-index 36 \
  --out ./packs/base

# 2. Extras: only steel_pipe from the mod (path heuristic) + the mod's lang files.
npx itemframe-cli pack build \
  --mods ~/.minecraft/versions/1.21.5/mods/elements-plus-1.0.0-dev.jar \
  --include-id elements-plus:steel_pipe \
  --include-path 'assets/elements-plus/lang/*' \
  --out ./packs/extras

# 3. Merge: index/items.json then lists every vanilla item AND elements-plus:steel_pipe.
npx itemframe-cli pack merge ./packs/base ./packs/extras --out ./packs/site
```

`--include-id elements-plus:steel_pipe` keeps only the exact `steel_pipe` files,
not the `steel_pipe_i` / `rust_steel_pipe` / `waxed_steel_pipe` neighbours or
`steel_pipe_from_rust`; per-namespace lang files need their own `--include-path`
because the id heuristic only looks at paths named exactly after the id. Merge
rebuilds every index (items, models, names, tags, stack limits, creative tabs,
recipes) from the merged `assets/` + `data/` tree instead of copying one input's
index, so merging filtered extras into a full base cannot drop the base's items.

## Output

```
packs/site/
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
    ├── creative-tabs.json    # canonical tabs ([{ id, title, icon?, items }])
    └── recipes.json          # raw recipe JSON + tags
```

`index/recipes.json` stores the *raw* recipe files, not normalised recipes: the
runtime re-parses them with the same parser the CLI used, so there is exactly one
definition of what a recipe means.

### Creative tabs

`index/creative-tabs.json` is the canonical creative-tab list and the runtime reads
it directly; there is no separate host copy. Pass a curated list with
`--creative-tabs <file>` (a JSON array or `{ "tabs": [...] }`); each entry is
`{ id, title?, icon?, items }`:

```bash
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --creative-tabs data/creative-tabs.json \
  --out ./packs/vanilla
```

The CLI normalises the input, so curated and heuristic builds share one index
format:

- `title` is a translation key and defaults to `itemGroup.<id>`;
- `icon` is an item id and defaults to the tab's first item;
- `items` are item ids; bare ids become `minecraft:`;
- array order is display order (top row → bottom row → strip pager), with no
  row/column/`alignedRight` fields;
- `op` is reserved: all operator items (`isOpItem`: command blocks, barrier,
  light, structure block/void, jigsaw, debug stick, test blocks) move to an `op`
  tab appended last, and are removed from every other tab;
- unknown item ids and empty tabs are dropped.

Without `--creative-tabs` the pattern classifier runs and emits the **same**
canonical shape. `pack merge` rebuilds indexes with the classifier and does not
accept a curated list, so curate the final `pack build` if needed.

## Reproducibility

- source order is explicit (mods sorted, packs in CLI order);
- indexes are written with sorted keys and `\n` newlines;
- ids are normalised through `@itemframe/core`;
- the only timestamp is `generatedAt`, which a build script can strip before
  diffing.

Build twice into different directories and diff, ignoring `generatedAt`.

## Programmatic use

```ts
import { buildPack, validatePack } from 'itemframe-cli';

const report = await buildPack({
  client: '1.21.5.jar',
  mods: ['./mods'],
  out: './packs/site',
  locale: 'zh_cn',
  version: '1.21.5',
  // Language files and sounds come from the asset store, not the jar.
  assetsRoot: '~/.minecraft/assets',
  assetIndex: '36',
  // Keep one namespace and drop sound blobs; the indexes are built from the
  // same filtered view that is copied.
  filters: {
    includeNamespaces: ['elements-plus'],
    excludePaths: ['assets/elements-plus/sounds/**'],
  },
});

console.log(report.indexes.items.length, 'items');
console.log(report.files, 'files');

const check = await validatePack('./packs/site');
if (!check.ok) console.error(check.errors);
```

`sources` accepts extra `PackSource`s that have no path input (e.g. a generated
overlay). They are stacked last, so they override the path inputs. `mergePacks`
rebuilds the merged pack's indexes as well, so its output can be served directly.

## Node version

Requires Node 22.6+; uses `node:fs/promises` and the built-in ZIP-reading support
in `@itemframe/assets` (no extraction to disk). No dependencies beyond the
`@itemframe/*` packages.

## Licence

MIT.
