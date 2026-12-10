# @itemframe/assets

[English](README.md)

ItemFrame 的资源包堆栈：目录、zip、内存和 HTTP 来源，带 Minecraft 风格的覆盖语义（后面的包胜出）、带命名空间的路径辅助函数和 JSON 缓存。唯一的运行时依赖是 `@itemframe/core`。用 `npm install @itemframe/assets` 安装。

包根是浏览器安全的——Node 文件系统来源位于 `@itemframe/assets/node` 之后，因此浏览器打包产物永远不会引入 `node:fs`。

## 堆叠包

```ts
import { MemorySource, ZipSource, createPackReader, createResourcePack } from '@itemframe/assets';

const vanilla = await createResourcePack(
  new MemorySource({ 'assets/minecraft/lang/en_us.json': '{}' }, { name: 'vanilla' }),
);
const bytes = new Uint8Array(await (await fetch('/packs/addon.zip')).arrayBuffer());
const addon = await createResourcePack(new ZipSource(bytes, { name: 'addon.zip' }));

const reader = createPackReader({
  packs: [vanilla, addon], // 低优先级靠前
  onDiagnostic: (d) => console.warn(d.severity, d.code, d.path),
});

const model = await reader.model('minecraft:item/diamond_sword');
const png = await reader.texture('minecraft:item/diamond_sword'); // Uint8Array
```

## Node（CLI、测试、SSR）

```ts
import { createDirectorySource } from '@itemframe/assets/node';

const pack = await createResourcePack(
  await createDirectorySource('./packs/vanilla-1.21.5'),
);
```

## 来源

- `MemorySource` —— 类似 `Map` 的包路径到 `string | Uint8Array`；测试和生成的包使用。
- `ZipSource` —— stored + deflate 条目，惰性解压；中央目录只解析一次，整个归档从不整体解压。
- `FetchSource` —— 一个基础 URL 加上可选的 `index.json` / `files.txt` 列表用于枚举；`read`/`has` 无需索引即可工作。
- `DirectorySource`（`./node`）—— 对已解包包的递归列表。
- `HasherSource` —— 把 `.minecraft/assets` 索引当作包树来读；浏览器安全（接受任何带 `read` 的对象存储）。`createAssetIndexSource`（`./node`）从真实的 `.minecraft/assets` 目录打开 `indexes/<indexId>.json`。

## 资产索引（`.minecraft/assets`）

语言文件、音效、字体和部分纹理不在客户端 jar 里；Minecraft 把它们放在内容寻址存储中：`indexes/<id>.json` 把逻辑路径映射到 `objects/<hash[0:2]>/<hash>` 文件。`HasherSource` 把这一对数据当成普通包树来读——`minecraft/lang/zh_cn.json` 变成 `assets/minecraft/lang/zh_cn.json`——因此它可以和客户端 jar 直接堆叠，下游无需特例：

```ts
import { createAssetIndexSource } from '@itemframe/assets/node';

const assets = await createAssetIndexSource({
  assetsRoot: '~/.minecraft/assets',
  indexId: '36', // 启动器的资产版本号，不是游戏版本号
});
const vanilla = await createDirectorySource('./packs/vanilla-1.21.5');
const reader = createPackReader({
  packs: [await createResourcePack(vanilla), await createResourcePack(assets)],
});

const zh = await reader.language('minecraft', 'zh_cn');
```

浏览器里把任何带 `read(path)` 的对象传给 `createHasherSource(store, index)`。缺失的对象会通过 `onDiagnostic` 报告并按不存在处理，因此只下载了一部分的资产存储会退化成更小的包，而不是让构建失败。

## 清单与诊断

`validateManifest` 返回 `{ ok, errors, warnings }` 而不抛异常；`parseManifest` 严格加载，并以 `pack/invalid-manifest`、`pack/unsupported-schema` 或 `pack/invalid-json` 拒绝；`serializeManifest` 写出稳定的 `pack.json`。清单还可以携带 `itemframe-cli pack build` 写入的 `filters` 记录（`includeNamespaces`、`includePaths`、`excludePaths`、`includeIds`）——仅用于追溯，因为预构建包已经只包含过滤后的文件。

Reader 查询对缺失资源返回 `null` 并推送诊断。缺失资源是 `info`（`pack/not-found`），损坏的 JSON 是 `error`（`pack/invalid-json`），每个 `code + path + source` 只发出一次。把 `cacheSize` 设为 `0` 可禁用默认的 2048 条 JSON LRU 缓存。
