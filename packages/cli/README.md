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
| `pack merge` | combine already-built packs cheaply |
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
    ├── creative-tabs.json    # presentation groups (approximate; see below)
    └── recipes.json          # raw recipe JSON + tags
```

`index/recipes.json` stores the *raw* recipe files, not normalised recipes: the
runtime re-parses them with the same parser the CLI used, so there is exactly one
definition of what a recipe means.

`creative-tabs.json` is an approximation — vanilla's creative tabs are defined in
code, not data — so the classification is pattern based and documented. Hosts that
need exact tabs can ship their own index; the runtime prefers it when present.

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
});

console.log(report.indexes.items.length, 'items');
console.log(report.files, 'files');

const check = await validatePack('./packs/site');
if (!check.ok) console.error(check.errors);
```

## Node version

Requires Node 22.6+; uses `node:fs/promises` and the built-in ZIP-reading support
in `@itemframe/assets` (no extraction to disk). No dependencies beyond the
`@itemframe/*` packages.

## Licence

MIT.
