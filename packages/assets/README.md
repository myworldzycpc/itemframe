# @itemframe/assets

[简体中文](README.zh-Hans.md)

Resource pack stack for ItemFrame: directory, zip, memory and HTTP sources with
Minecraft-style override semantics (later packs win), namespaced path helpers and
JSON caching. The only runtime dependency is `@itemframe/core`. Install with
`npm install @itemframe/assets`.

The package root is browser safe — the Node filesystem source lives behind `@itemframe/assets/node` so browser bundles never pull in `node:fs`.

## Stack packs

```ts
import { MemorySource, ZipSource, createPackReader, createResourcePack } from '@itemframe/assets';

const vanilla = await createResourcePack(
  new MemorySource({ 'assets/minecraft/lang/en_us.json': '{}' }, { name: 'vanilla' }),
);
const bytes = new Uint8Array(await (await fetch('/packs/addon.zip')).arrayBuffer());
const addon = await createResourcePack(new ZipSource(bytes, { name: 'addon.zip' }));

const reader = createPackReader({
  packs: [vanilla, addon], // lowest priority first
  onDiagnostic: (d) => console.warn(d.severity, d.code, d.path),
});

const model = await reader.model('minecraft:item/diamond_sword');
const png = await reader.texture('minecraft:item/diamond_sword'); // Uint8Array
```

## Node (CLI, tests, SSR)

```ts
import { createDirectorySource } from '@itemframe/assets/node';

const pack = await createResourcePack(
  await createDirectorySource('./packs/vanilla-1.21.5'),
);
```

## Sources

- `MemorySource` — `Map`-like pack paths to `string | Uint8Array`; used by tests
  and generated packs.
- `ZipSource` — stored + deflate entries, extracted lazily; the central
  directory is parsed once and the whole archive is never inflated.
- `FetchSource` — a base URL plus an optional `index.json` / `files.txt` listing for enumeration; `read`/`has` work without an index.
- `DirectorySource` (`./node`) — recursive listing of an extracted pack.
- `HasherSource` — an `.minecraft/assets` index viewed as a pack tree; browser
  safe (takes any object store with `read`). `createAssetIndexSource` (`./node`)
  opens `indexes/<indexId>.json` from a real `.minecraft/assets` directory.

## Asset indexes (`.minecraft/assets`)

Language files, sounds, fonts and some textures are not inside the client jar;
Minecraft keeps them in a content-addressed store, where
`indexes/<id>.json` maps logical paths to `objects/<hash[0:2]>/<hash>` files.
`HasherSource` reads that pair as a normal pack tree — `minecraft/lang/zh_cn.json`
becomes `assets/minecraft/lang/zh_cn.json` — so it stacks with the client jar
without special cases downstream:

```ts
import { createAssetIndexSource } from '@itemframe/assets/node';

const assets = await createAssetIndexSource({
  assetsRoot: '~/.minecraft/assets',
  indexId: '36', // the launcher's asset version, not the game version
});
const vanilla = await createDirectorySource('./packs/vanilla-1.21.5');
const reader = createPackReader({
  packs: [await createResourcePack(vanilla), await createResourcePack(assets)],
});

const zh = await reader.language('minecraft', 'zh_cn');
```

In the browser, pass any object with `read(path)` to
`createHasherSource(store, index)`. Missing objects are reported through
`onDiagnostic` and treated as absent, so a partially downloaded asset store
degrades to a smaller pack instead of failing the build.

## Manifest and diagnostics

`validateManifest` returns `{ ok, errors, warnings }` without throwing;
`parseManifest` loads strictly and rejects with `pack/invalid-manifest`,
`pack/unsupported-schema` or `pack/invalid-json`; `serializeManifest` writes a
stable `pack.json`. The manifest may also carry a `filters` record written by
`itemframe-cli pack build` (`includeNamespaces`, `includePaths`, `excludePaths`,
`includeIds`) — provenance only, since a prebuilt pack already contains the
filtered files.

Reader lookups return `null` for missing resources and push diagnostics. Missing
resources are `info` (`pack/not-found`), broken JSON is `error`
(`pack/invalid-json`), and each `code + path + source` is emitted once. Set
`cacheSize: 0` to disable the default 2048-entry JSON LRU cache.
