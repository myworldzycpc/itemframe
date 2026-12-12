# Packs

`@itemframe/assets` is the pack stack: it reads bytes from a source, wraps each
source with its metadata, and exposes N packs as one resolved, override-ordered
view. It never ships Minecraft files itself; you build a pack from files you own
(see [CLI](cli.md)).

## Three layers

| Layer | Type | Job |
|---|---|---|
| 1 | `PackSource` | bytes by pack-relative path: `has(path)`, `read(path)`, `list(prefix)`, optional `close()` |
| 2 | `ResourcePack` | one source plus its parsed `pack.mcmeta` / `pack.json` and namespace discovery |
| 3 | `PackReader` | the resolved multi-pack view; the only layer consumers use |

```ts
interface PackSource {
  readonly name: string;                       // diagnostics label
  readonly kind: 'directory' | 'zip' | 'memory' | 'http';
  readonly manifest: PackManifest | null;      // pre-parsed pack.json, when available
  has(path: string): Promise<boolean>;
  read(path: string): Promise<Uint8Array | null>;  // null = missing, not an error
  list(prefix: string): Promise<string[]>;
  close?(): Promise<void>;
}
```

All paths crossing this boundary are canonical pack paths: forward slashes, no
leading slash, no `.`/`..`, e.g. `assets/minecraft/models/item/diamond.json`.
`normalizePath` enforces that; `hasPathPrefix` matches on segment boundaries.

## Sources

| Source | Import | When to use |
|---|---|---|
| `MemorySource` / `createMemorySource` | `@itemframe/assets` | tests, generated overlays, CLI in-memory builds |
| `ZipSource` / `createZipSource` | `@itemframe/assets` | a `.zip` you already fetched or read |
| `FetchSource` / `createFetchSource` | `@itemframe/assets` | a pack served over HTTP(S) |
| `HasherSource` / `createHasherSource` | `@itemframe/assets` | a content-addressed object store described by an index |
| `DirectorySource` / `createDirectorySource` | `@itemframe/assets/node` | Node: extracted client, prebuilt pack, CLI, tests |
| `createAssetIndexSource` | `@itemframe/assets/node` | Node: the on-disk `.minecraft/assets` store |

`MemorySource(files, { name?, manifest? })` takes a record or iterable of
`[path, string | Uint8Array]`; strings are stored as UTF-8, reads return copies,
and a `pack.json` entry is parsed automatically when `manifest` is omitted.

`ZipSource(bytes | ArrayBuffer, { name?, manifest? })` parses the central
directory once and inflates entries lazily per `read`; payloads are not cached by
the source. `entryCount` is available.

`FetchSource({ baseUrl, name?, indexFiles?, manifest?, fetch? })` reads with
`fetch`; `has` retries with `GET` when `HEAD` is rejected. `list` needs an index
file (`index.json` or `files.txt` by default) because HTTP has no directory
listing.

`DirectorySource(root, { name?, manifest? })` is a live directory view;
`DirectorySource.open()` / `await createDirectorySource(root)` parse `pack.json`
eagerly. The constructor skips I/O. This source is Node-only and lives behind the
subpath so browser bundles never pull in `node:fs`.

### The Minecraft asset store

Minecraft keeps language files, sounds, fonts and some textures **outside** the
client jar, in a content-addressed store:

```
.minecraft/assets/indexes/36.json     {"objects": {"minecraft/lang/zh_cn.json": {"hash": "de1ae4…", "size": …}}}
.minecraft/assets/objects/de/de1ae4…
```

`HasherSource` turns that index into a normal pack tree: an index key
`minecraft/lang/zh_cn.json` becomes the pack path
`assets/minecraft/lang/zh_cn.json`, objects are read lazily, and a missing object
is reported and treated as absent (a partially downloaded store degrades to fewer
files instead of a failed build). `createAssetIndexSource({ assetsRoot, indexId })`
wires the on-disk store to it — the source behind
`itemframe-cli pack build --assets-root/--asset-index`; see [cli.md](cli.md).
`assetObjectPath(hash)` and `assetIndexPath(key)` expose the two mappings, and
`createHasherSource(store, index)` takes any `{ read, has? }` object store.

## Override order

```ts
const reader = createPackReader({
  packs: [vanilla, modded, myOverlay],   // lowest priority first
  onDiagnostic: (d) => console.warn(d.severity, d.code, d.path),
});
```

Later packs win **per file**. Every read walks the stack from highest priority to
lowest and stops at the first source that has the bytes, so a resource pack that
overrides one texture changes exactly that texture; every other file still comes
from the base client. A source that throws for one path is reported and skipped —
it does not poison lower packs. `createPackReader` copies the array, so mutating
the caller's list later cannot change priority.

## Path conventions

Resource ids are `namespace:path`; pack paths are derived, never concatenated by
callers:

```ts
import { assetPath, dataPath } from '@itemframe/assets';

assetPath('models', 'minecraft:item/diamond_sword', 'json');
// assets/minecraft/models/item/diamond_sword.json
dataPath('recipe', 'minecraft:oak_planks', 'json');
// data/minecraft/recipe/oak_planks.json
```

| Root | Directory under `<root>/<namespace>/` |
|---|---|
| `assets/` | `blockstates`, `models`, `textures`, `lang`, `font`, `sounds`, `particles`, `atlases`, `shaders`, `items` |
| `data/` | `recipe`, `advancement`, `loot_table`, `tags/item`, `tags/block`, `tags/entity_type`, `damage_type`, `enchantment`, `worldgen` |

`splitAssetPath(path)` parses a canonical pack path back into
`{ root, namespace, kind, path, extension, id }` (or `null` for metadata and
unknown files). `normalizeNamespace` lowercases and validates namespaces;
`ASSET_KINDS` / `DATA_KINDS` are exported for tooling.

`PackReader` adds the namespaced accessors so callers never build paths:

| Method | Reads |
|---|---|
| `model(id)` | `assets/<ns>/models/<path>.json` |
| `itemDefinition(id)` | `assets/<ns>/items/<path>.json` (1.21.4+) |
| `blockstate(id)` | `assets/<ns>/blockstates/<path>.json` |
| `texture(id)` | `assets/<ns>/textures/<path>.png` (bytes) |
| `textureMeta(id)` | `assets/<ns>/textures/<path>.png.mcmeta` |
| `language(namespace, locale)` | `assets/<ns>/lang/<locale>.json` |
| `recipe(id)` | `data/<ns>/recipe/<path>.json` |
| `tag(kind, id)` | `data/<ns>/tags/<kind>/<path>.json` |

Enumerations: `listModels`, `listTextures`, `listRecipes`, `listTags(kind)`,
`listNamespaces`, plus raw `has`, `readBinary`, `readText`, `readJSON`, `list`.
`reader.packs` is the frozen stack; `reader.manifest` is the highest-priority
manifest; `reader.namespaces` is a synchronous snapshot (declared namespaces until
`listNamespaces()` discovers them).

## `pack.mcmeta` vs `pack.json`

They are different contracts and a prebuilt pack may carry both:

- `pack.mcmeta` is Mojang's format. ItemFrame requires
  `{"pack":{"pack_format":<number>}}` and keeps the rest of the object untouched.
  It is what makes a pack usable by Minecraft and what supplies `packFormat` in
  `pack.json`. Missing is fine; malformed rejects with `pack/invalid-manifest`.
- `pack.json` is ItemFrame's manifest, written by `itemframe-cli`. It describes
  what was merged and which indexes exist, so the runtime validates once instead
  of re-scanning. Missing is fine for a source pack; a present but invalid one
  rejects at `createResourcePack` time because a corrupt build artifact should
  fail loudly.

## `pack.json` schema 1

Only `schema` is required; it must be the integer `1`.

| Field | Type | Meaning |
|---|---|---|
| `schema` | integer | manifest schema; any other value is `pack/unsupported-schema` |
| `name` | string | human-readable pack name |
| `minecraft` | string | Minecraft version the data came from |
| `packFormat` | positive integer | vanilla `pack_format` copied from `pack.mcmeta` |
| `generatedAt` | ISO-8601 string | build timestamp; a non-ISO value only warns |
| `generator` | string | generator name, `itemframe-cli` |
| `sources` | array | contributors in priority order, lowest first: `{ name, kind?, sha256?, minecraft? }`; `kind` is `directory`, `zip`, `memory`, `http` or `asset-index` |
| `namespaces` | string[] | namespaces present in the pack |
| `features` | string[] | usable feature groups; unknown names warn, malformed names error |
| `indexes` | object | index name → relative `.json` path; absolute/`..`/backslash paths are errors |
| `filters` | object | build-time `{ includeNamespaces?, includePaths?, excludePaths?, includeIds? }`, recorded only when the build used filters |
| `hashes` | object | pack path → sha256 hex digest (omitted in `--no-hash` builds) |

Known feature names: `models`, `items`, `blockstates`, `textures`, `lang`,
`fonts`, `sounds`, `atlases`, `shaders`, `recipes`, `advancements`,
`loot_tables`, `tags`, `damage_types`, `enchantments`, `worldgen`. The `filters`
record is provenance only: the runtime loads a pack that was already filtered at
build time, so a malformed filter entry warns instead of rejecting the pack.

Validation is split deliberately:

- `validateManifest(value)` never throws; returns `{ ok, errors, warnings }`.
  Errors are reserved for things that make the manifest unusable (missing/wrong
  schema, malformed `features`/`indexes`); cosmetic problems (unknown feature or
  field, non-ISO timestamp, odd hash) are warnings.
- `parseManifest(value, path?)` is the strict runtime loader; it throws
  `pack/invalid-json`, `pack/unsupported-schema` or `pack/invalid-manifest`.
- `serializeManifest(manifest)` writes stable field order plus a trailing newline,
  omitting `undefined` fields; it is what the CLI uses for reproducible output.

## Index files

`itemframe-cli pack build` writes a precomputed `index/` directory. Each file is
plain JSON, deterministic, and (per `pack.json.indexes`) referenced by name:

| File | JSON shape | Written for |
|---|---|---|
| `index/items.json` | `string[]` of item ids with a model or item definition | creative inventory, recipe book |
| `index/models.json` | `string[]` of model ids (`ns:item/...`, `ns:block/...`) | `ModelResolverOptions.knownModels`: skip probing model ids the pack does not ship |
| `index/names.<locale>.json` | `{ "translation.key": "text" }` | tooltips, recipe book |
| `index/tags.json` | `{ "minecraft:planks": ["minecraft:oak_planks", ...] }` | recipe matching |
| `index/stack-limits.json` | `{ "minecraft:ender_pearl": 16 }` | inventory stack sizes |
| `index/creative-tabs.json` | `[{ "id", "title", "icon?", "items": [...] }]` — `title` is a translation key, `icon` an item id | creative inventory; the canonical tab list the creative overlay reads |
| `index/recipes.json` | `{ "schema": 1, "recipes": { "<path>": <raw recipe JSON> }, "tags": {...} }` | recipe book, planner |

`index/recipes.json` stores **raw** recipe JSON, not normalised recipes: the
runtime re-parses it with `buildRecipeIndex`, so the file never freezes the
parser's output shape.

Current runtime consumption should be stated plainly: `createItemFrame` reads
`index/names.<locale>.json` (falling back to per-namespace lang files),
`index/stack-limits.json`, `index/recipes.json` and `index/models.json`. The models
index is passed to `ModelResolver` as `knownModels`, so the item fallback chain
skips candidates the pack does not contain instead of requesting each one and
paying a 404; packs without the index keep the old probing behaviour. The
`creative-tabs` index is the **canonical creative-tab source**: the creative
inventory (the original site's overlay) reads it from the pack, and there is no
separate host-fetched copy any more. `data/creative-tabs.json` is only an optional
*build-time* input to `itemframe-cli pack build --creative-tabs <file>`; it has the
same shape and the CLI normalises it (`title` defaults to `itemGroup.<id>`, `icon`
to the first item, unknown items and empty tabs are dropped, `op` items move to the
appended `op` tab). The preset itself still takes `CreativeTab[]` (its runtime TS
type has a `TextComponent` title and `string | ItemStack` items), so the host maps
each canonical entry to it: `title` → `{ translate: title }`, `icon` → that item
id, `items` → the ids. The `items` and `tags` indexes are produced and validated
but not read by `createItemFrame`; treat them as build artifacts/tooling inputs and
pass `items` into the preset models yourself if you want them.

Minecraft does not ship stack sizes as data (they live in item components, which
are code), so a pack may have no useful `stack-limits` index. `createItemFrame`
accepts a host table to layer over the index: `createItemFrame({ stackLimits: {
diamond_sword: 1, snowball: 16 } })` — keys may be bare and are namespaced to
`minecraft:<path>`, non-positive/non-finite values are dropped, and the host
values win over the index for the same id. `itemframe-cli pack build
--stack-limits <json>` writes the same table into the index instead.

## Cache and diagnostics

`createPackReader({ packs, manifest?, onDiagnostic?, cacheSize? })`:

- `cacheSize` is a JSON LRU in entries, default `2048`; `0` disables it. The cache
  stores the *outcome* (including a failure) so a broken file is reported once.
- The cache lives for the reader's lifetime and is a snapshot; after swapping
  packs, create a new reader.
- Missing resources are `info` with code `pack/not-found`; unreadable bytes are
  `error` with `pack/read-error`; unparseable content is `error` with
  `pack/invalid-json` (invalid UTF-8 is `pack/read-error`).
- Each `code + path + source` combination is emitted once. Sinks are attached
  with the `onDiagnostic` option or `reader.onDiagnostic(sink)`, which returns a
  disposer. A throwing sink is isolated.
- Lookups resolve to `null` instead of rejecting for "missing"; they reject only
  for invalid ids/paths.

A diagnostic is `{ severity: 'info' | 'warning' | 'error', code, message, path?,
source? }`; `code` is the stable part.

## A pack in memory (tests)

```ts
import { createMemorySource, createResourcePack, createPackReader } from '@itemframe/assets';

const pack = await createResourcePack(
  createMemorySource({
    'pack.mcmeta': JSON.stringify({ pack: { pack_format: 55 } }),
    'assets/minecraft/models/item/test.json': JSON.stringify({
      parent: 'minecraft:item/generated',
      textures: { layer0: 'minecraft:item/test' },
    }),
    'assets/minecraft/textures/item/test.png': pngBytes,   // Uint8Array
  }, { name: 'test-pack' }),
);

const reader = createPackReader({ packs: [pack] });
const model = await reader.model('minecraft:item/test');
```

This is the pattern the package's own tests use: no filesystem, no network, no
pack build step. Add a second memory pack on top to test overrides.

## A directory pack in Node

```ts
import { createDirectorySource } from '@itemframe/assets/node';
import { createPackReader, createResourcePack } from '@itemframe/assets';

const source = await createDirectorySource('./public/packs/vanilla-1.21.5');
const pack = await createResourcePack(source);
const reader = createPackReader({ packs: [pack] });
```

`createDirectorySource` is async because it parses `pack.json`; use
`new DirectorySource(root)` when you want constructor-only, no-I/O assembly.
Paths never escape the root (`../` is clamped by `normalizePath` and guarded
again in the source).

## Validation

Three levels, cheapest first:

1. `reader` lookups — resolve to `null` and emit diagnostics; never throw for
   missing data.
2. `createResourcePack(source)` — validates `pack.mcmeta`/`pack.json` and rejects
   a malformed manifest at assembly time.
3. `itemframe-cli pack validate <dir>` — `validatePack(root)` checks the
   manifest, then every path in `manifest.indexes`: existence, parseability and
   entry counts. It returns `{ ok, errors, warnings, manifest, counts }` and the
   CLI exits non-zero on errors, so it can gate a deploy:

```bash
npx itemframe-cli pack build --client 1.21.5.jar --out public/packs/vanilla
npx itemframe-cli pack validate public/packs/vanilla
```

One caveat when validating: `pack build` records the feature groups `labels` and
`stack-limits` in `pack.json`, which are not in the manifest validator's
known-feature list, so a CLI-built pack currently produces two benign "unknown
feature" warnings. Unknown features are warnings by design.

## See also

- [CLI](cli.md) — build, merge and validate commands
- [Rendering](rendering.md) — how model and texture lookups become pixels
- [Recipes](recipes.md) — the recipe index shape and how it is consumed
