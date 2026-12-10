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

## 清单与诊断

`validateManifest` 返回 `{ ok, errors, warnings }` 而不抛异常；`parseManifest` 严格加载，并以 `pack/invalid-manifest`、`pack/unsupported-schema` 或 `pack/invalid-json` 拒绝；`serializeManifest` 写出稳定的 `pack.json`。

Reader 查询对缺失资源返回 `null` 并推送诊断。缺失资源是 `info`（`pack/not-found`），损坏的 JSON 是 `error`（`pack/invalid-json`），每个 `code + path + source` 只发出一次。把 `cacheSize` 设为 `0` 可禁用默认的 2048 条 JSON LRU 缓存。
