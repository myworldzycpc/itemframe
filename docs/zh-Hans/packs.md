# 资源包（Packs）

`@itemframe/assets` 是包的堆栈：它从来源读取字节，为每个来源包上元数据，并把 N 个包暴露成一个已解析、按覆盖顺序排列的视图。它自身从不附带 Minecraft 文件；你用自己的文件构建包（见[命令行](cli.md)）。

## 三层

| 层 | 类型 | 职责 |
|---|---|---|
| 1 | `PackSource` | 按包内相对路径提供字节：`has(path)`、`read(path)`、`list(prefix)`、可选的 `close()` |
| 2 | `ResourcePack` | 一个来源，加上解析后的 `pack.mcmeta` / `pack.json` 与命名空间发现 |
| 3 | `PackReader` | 解析后的多包视图；调用方唯一使用的层 |

```ts
interface PackSource {
  readonly name: string;                       // 诊断标签
  readonly kind: 'directory' | 'zip' | 'memory' | 'http';
  readonly manifest: PackManifest | null;      // 预解析的 pack.json，当可用时
  has(path: string): Promise<boolean>;
  read(path: string): Promise<Uint8Array | null>;  // null = 缺失，而不是错误
  list(prefix: string): Promise<string[]>;
  close?(): Promise<void>;
}
```

跨越这一边界的所有路径都是规范的包路径：使用正斜杠、无前导斜杠、不含 `.`/`..`，例如 `assets/minecraft/models/item/diamond.json`。`normalizePath` 强制这一点；`hasPathPrefix` 按路径段边界匹配。

## 来源（Sources）

| 来源 | 导入方式 | 使用场景 |
|---|---|---|
| `MemorySource` / `createMemorySource` | `@itemframe/assets` | 测试、生成的叠加层、CLI 的内存构建 |
| `ZipSource` / `createZipSource` | `@itemframe/assets` | 已经抓取或读取过的 `.zip` |
| `FetchSource` / `createFetchSource` | `@itemframe/assets` | 通过 HTTP(S) 提供的包 |
| `HasherSource` / `createHasherSource` | `@itemframe/assets` | 由索引描述的内容寻址对象存储 |
| `DirectorySource` / `createDirectorySource` | `@itemframe/assets/node` | Node：解包的客户端、预构建包、CLI、测试 |
| `createAssetIndexSource` | `@itemframe/assets/node` | Node：磁盘上的 `.minecraft/assets` 存储 |

`MemorySource(files, { name?, manifest? })` 接受一个 record，或 `[path, string | Uint8Array]` 的可迭代对象；字符串按 UTF-8 存储，读取返回副本，省略 `manifest` 时会自动解析 `pack.json` 条目。

`ZipSource(bytes | ArrayBuffer, { name?, manifest? })` 只解析一次中央目录，每次 `read` 时惰性解压对应条目；载荷不会由来源缓存。`entryCount` 可用。

`FetchSource({ baseUrl, name?, indexFiles?, manifest?, fetch? })` 用 `fetch` 读取；`HEAD` 被拒时 `has` 会退而重试 `GET`。`list` 需要索引文件（默认 `index.json` 或 `files.txt`），因为 HTTP 没有目录列表。

`DirectorySource(root, { name?, manifest? })` 是实时的目录视图；`DirectorySource.open()` / `await createDirectorySource(root)` 会立即解析 `pack.json`。构造函数不做 I/O。该来源仅限 Node，藏在子路径后面，因此浏览器打包产物永远不会引入 `node:fs`。

### Minecraft 资源存储

Minecraft 把语言文件、音效、字体和部分纹理放在客户端 jar **之外**的内容寻址存储里：

```
.minecraft/assets/indexes/36.json     {"objects": {"minecraft/lang/zh_cn.json": {"hash": "de1ae4…", "size": …}}}
.minecraft/assets/objects/de/de1ae4…
```

`HasherSource` 把该索引转换成一棵普通的包树：索引键 `minecraft/lang/zh_cn.json` 变成包路径 `assets/minecraft/lang/zh_cn.json`，对象按需惰性读取，缺失的对象会被报告并视为不存在（下载不完整的存储会退化为“文件更少”，而不是让构建失败）。`createAssetIndexSource({ assetsRoot, indexId })` 把磁盘上的存储接到它上面——这正是 `itemframe-cli pack build --assets-root/--asset-index` 背后的来源，见 [cli.md](cli.md)。`assetObjectPath(hash)` 和 `assetIndexPath(key)` 暴露两个映射，`createHasherSource(store, index)` 接受任意 `{ read, has? }` 对象存储。

## 覆盖顺序

```ts
const reader = createPackReader({
  packs: [vanilla, modded, myOverlay],   // 低优先级靠前
  onDiagnostic: (d) => console.warn(d.severity, d.code, d.path),
});
```

靠后的包**按文件**胜出。每次读取都从优先级最高到最低遍历堆栈，在第一个拥有该字节的来源处停止，所以覆盖一张纹理的资源包只改那一张纹理；其余文件仍来自基础客户端。某个来源在某个路径上抛错时会被报告并跳过——它不会污染更低的包。`createPackReader` 会复制数组，因此之后修改调用方的列表不会改变优先级。

## 路径约定

资源 id 是 `namespace:path`；包路径由函数推导，调用方从不拼接：

```ts
import { assetPath, dataPath } from '@itemframe/assets';

assetPath('models', 'minecraft:item/diamond_sword', 'json');
// assets/minecraft/models/item/diamond_sword.json
dataPath('recipe', 'minecraft:oak_planks', 'json');
// data/minecraft/recipe/oak_planks.json
```

| 根 | `<root>/<namespace>/` 下的目录 |
|---|---|
| `assets/` | `blockstates`、`models`、`textures`、`lang`、`font`、`sounds`、`particles`、`atlases`、`shaders`、`items` |
| `data/` | `recipe`、`advancement`、`loot_table`、`tags/item`、`tags/block`、`tags/entity_type`、`damage_type`、`enchantment`、`worldgen` |

`splitAssetPath(path)` 把规范的包路径解析回 `{ root, namespace, kind, path, extension, id }`（元数据和未知文件返回 `null`）。`normalizeNamespace` 把命名空间转成小写并校验；`ASSET_KINDS` / `DATA_KINDS` 导出给工具使用。

`PackReader` 提供带命名空间的访问器，调用方因此永远不必构造路径：

| 方法 | 读取 |
|---|---|
| `model(id)` | `assets/<ns>/models/<path>.json` |
| `itemDefinition(id)` | `assets/<ns>/items/<path>.json`（1.21.4+） |
| `blockstate(id)` | `assets/<ns>/blockstates/<path>.json` |
| `texture(id)` | `assets/<ns>/textures/<path>.png`（字节） |
| `textureMeta(id)` | `assets/<ns>/textures/<path>.png.mcmeta` |
| `language(namespace, locale)` | `assets/<ns>/lang/<locale>.json` |
| `recipe(id)` | `data/<ns>/recipe/<path>.json` |
| `tag(kind, id)` | `data/<ns>/tags/<kind>/<path>.json` |

枚举方法：`listModels`、`listTextures`、`listRecipes`、`listTags(kind)`、`listNamespaces`，外加原始的 `has`、`readBinary`、`readText`、`readJSON`、`list`。`reader.packs` 是冻结后的堆栈；`reader.manifest` 是优先级最高的清单；`reader.namespaces` 是同步快照（在 `listNamespaces()` 发现之前，只包含已声明的命名空间）。

## `pack.mcmeta` vs `pack.json`

它们是不同的契约，一个预构建的包可以同时带有两者：

- `pack.mcmeta` 是 Mojang 的格式。ItemFrame 要求 `{"pack":{"pack_format":<number>}}`，并原样保留对象其余部分。它既让包能被 Minecraft 使用，也为 `pack.json` 提供 `packFormat`。缺失没问题；格式错误会以 `pack/invalid-manifest` 拒绝。
- `pack.json` 是 ItemFrame 的清单，由 `itemframe-cli` 写出。它描述合并了什么、存在哪些索引，这样运行时只需校验一次，而不必重新扫描。对来源包而言缺失没问题；但如果存在却无效，会在 `createResourcePack` 阶段被拒绝，因为损坏的构建产物应当明显失败。

## `pack.json` schema 1

只有 `schema` 是必填的；它必须是整数 `1`。

| 字段 | 类型 | 含义 |
|---|---|---|
| `schema` | 整数 | 清单 schema；任何其他值都会报 `pack/unsupported-schema` |
| `name` | 字符串 | 人类可读的包名 |
| `minecraft` | 字符串 | 数据来源的 Minecraft 版本 |
| `packFormat` | 正整数 | 从 `pack.mcmeta` 复制的原版 `pack_format` |
| `generatedAt` | ISO-8601 字符串 | 构建时间戳；非 ISO 值只警告 |
| `generator` | 字符串 | 生成器名称，`itemframe-cli` |
| `sources` | 数组 | 按优先级从低到高排列的贡献者：`{ name, kind?, sha256?, minecraft? }`；`kind` 为 `directory`、`zip`、`memory`、`http` 或 `asset-index` |
| `namespaces` | 字符串数组 | 包中存在的命名空间 |
| `features` | 字符串数组 | 可用的功能组；未知名称警告，格式错误报错 |
| `indexes` | 对象 | 索引名 → 相对 `.json` 路径；绝对路径 / `..` / 反斜杠路径都会报错 |
| `filters` | 对象 | 构建时的 `{ includeNamespaces?, includePaths?, excludePaths?, includeIds? }`，只有使用过滤器时才记录 |
| `hashes` | 对象 | 包路径 → sha256 十六进制摘要（`--no-hash` 构建时省略） |

已知功能名：`models`、`items`、`blockstates`、`textures`、`lang`、`fonts`、`sounds`、`atlases`、`shaders`、`recipes`、`advancements`、`loot_tables`、`tags`、`damage_types`、`enchantments`、`worldgen`。`filters` 记录只用于追溯：运行时加载的包在构建时就已经过滤过，因此格式错误的过滤器条目只会警告，不会拒绝该包。

校验是刻意拆开的：

- `validateManifest(value)` 从不抛异常；返回 `{ ok, errors, warnings }`。errors 保留给使清单不可用的问题（schema 缺失或错误、`features`/`indexes` 格式错误）；外观性问题（未知功能或字段、非 ISO 时间戳、奇怪的哈希）算 warnings。
- `parseManifest(value, path?)` 是严格的运行时加载器；它会抛出 `pack/invalid-json`、`pack/unsupported-schema` 或 `pack/invalid-manifest`。
- `serializeManifest(manifest)` 以稳定的字段顺序写出，末尾带换行，并省略 `undefined` 字段；CLI 用它产生可复现的输出。

## 索引文件

`itemframe-cli pack build` 写出预计算好的 `index/` 目录。每个文件都是纯 JSON、确定性的，并按 `pack.json.indexes` 以名称引用：

| 文件 | JSON 形状 | 用途 |
|---|---|---|
| `index/items.json` | 有模型或物品定义的物品 id 组成的 `string[]` | 创造模式物品栏、配方书 |
| `index/models.json` | 模型 id（`ns:item/...`、`ns:block/...`）组成的 `string[]` | `ModelResolverOptions.knownModels`：跳过探测包中不存在的模型 id |
| `index/names.<locale>.json` | `{ "translation.key": "text" }` | 工具提示、配方书 |
| `index/tags.json` | `{ "minecraft:planks": ["minecraft:oak_planks", ...] }` | 配方匹配 |
| `index/stack-limits.json` | `{ "minecraft:ender_pearl": 16 }` | 物品栏堆叠上限 |
| `index/creative-tabs.json` | `[{ "id", "title", "icon?", "items": [...] }]`——`title` 是翻译键，`icon` 是物品 id | 创造模式物品栏；创造覆盖层读取的规范标签清单 |
| `index/recipes.json` | `{ "schema": 1, "recipes": { "<path>": <raw recipe JSON> }, "tags": {...} }` | 配方书、规划器 |

`index/recipes.json` 存的是**原始**配方 JSON，而非规范化后的配方：运行时用 `buildRecipeIndex` 重新解析，因此该文件永远不会冻结解析器的输出模型。

当前运行时的消费情况应当直说：`createItemFrame` 会读取 `index/names.<locale>.json`（回退到按命名空间的 lang 文件）、`index/stack-limits.json`、`index/recipes.json` 和 `index/models.json`。模型索引会作为 `knownModels` 传给 `ModelResolver`，因此物品回退链会跳过包中不存在的候选，而不是逐个请求并付出 404 代价；没有索引的包保持旧的探测行为。`creative-tabs` 索引是**规范创造标签来源**：创造模式物品栏（原站点的覆盖层）从包中读取它，运行时不再有单独的宿主抓取副本。`data/creative-tabs.json` 只是 `itemframe-cli pack build --creative-tabs <file>` 的可选*构建时*输入；形状相同，CLI 会规范化它（`title` 默认 `itemGroup.<id>`、`icon` 默认首个物品、未知物品和空标签页丢弃、`op` 物品移到追加在最后的 `op` 标签页）。预设本身仍接收 `CreativeTab[]`（其运行时 TS 类型的 `title` 是 `TextComponent`、`items` 是 `string | ItemStack`），因此宿主把每个规范条目映射过去：`title` → `{ translate: title }`、`icon` → 该物品 id、`items` → id 列表。`items` 和 `tags` 索引会被生成和校验，但 `createItemFrame` 不读取；把它们当作构建产物/工具输入，如果你需要，就自己把 `items` 传给预设模型。

Minecraft 不以数据形式提供堆叠上限（它们在物品组件里，也就是代码里），因此包可能没有有用的 `stack-limits` 索引。`createItemFrame` 接受一张宿主表叠加在索引之上：`createItemFrame({ stackLimits: { diamond_sword: 1, snowball: 16 } })` —— 键可以是裸 id，会补全为 `minecraft:<path>`，非正/非有限值被丢弃，同一 id 上宿主值覆盖索引值。`itemframe-cli pack build --stack-limits <json>` 则把同样的表写进索引。

## 缓存与诊断

`createPackReader({ packs, manifest?, onDiagnostic?, cacheSize? })`：

- `cacheSize` 是按条目计的 JSON LRU，默认 `2048`；`0` 禁用它。缓存存的是*结果*（包括失败），因此损坏的文件只会被报告一次。
- 缓存随 reader 的生命周期存在，是一个快照；换包之后要新建 reader。
- 缺失资源是 `info`，code 为 `pack/not-found`；不可读的字节是 `error`，code 为 `pack/read-error`；无法解析的内容是 `error`，code 为 `pack/invalid-json`（无效 UTF-8 是 `pack/read-error`）。
- 每个 `code + path + source` 组合只发出一次。接收器通过 `onDiagnostic` 选项或 `reader.onDiagnostic(sink)` 挂接，后者返回一个 disposer。抛异常的接收器会被隔离。
- 查询对“缺失”解析为 `null` 而不是 reject；只有非法 id/路径才会 reject。

一条诊断是 `{ severity: 'info' | 'warning' | 'error', code, message, path?, source? }`；`code` 是其中稳定的部分。

## 内存中的包（测试）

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

这正是该包自身测试使用的模式：没有文件系统、没有网络、没有包构建步骤。再叠一个内存包即可测试覆盖。

## Node 中的目录包

```ts
import { createDirectorySource } from '@itemframe/assets/node';
import { createPackReader, createResourcePack } from '@itemframe/assets';

const source = await createDirectorySource('./public/packs/vanilla-1.21.5');
const pack = await createResourcePack(source);
const reader = createPackReader({ packs: [pack] });
```

`createDirectorySource` 是异步的，因为它要解析 `pack.json`；如果你想要仅构造函数、无 I/O 的装配，用 `new DirectorySource(root)`。路径永远不会逃出根目录（`../` 会被 `normalizePath` 夹紧，并在来源中再次拦截）。

## 校验

三个层次，从最便宜的开始：

1. `reader` 查询——解析为 `null` 并发出诊断；缺失数据从不抛异常。
2. `createResourcePack(source)`——校验 `pack.mcmeta`/`pack.json`，在装配阶段拒绝格式错误的清单。
3. `itemframe-cli pack validate <dir>`——`validatePack(root)` 检查清单，然后检查 `manifest.indexes` 中的每个路径：存在性、可解析性和条目数。它返回 `{ ok, errors, warnings, manifest, counts }`，CLI 在有错误时以非零码退出，因此可以用于部署门禁：

```bash
npx itemframe-cli pack build --client 1.21.5.jar --out public/packs/vanilla
npx itemframe-cli pack validate public/packs/vanilla
```

校验时有一个注意事项：`pack build` 会在 `pack.json` 中记录功能组 `labels` 和 `stack-limits`，它们不在清单校验器的已知功能列表中，所以 CLI 构建的包目前会产生两条无害的“未知功能”警告。按设计，未知功能就是警告。

## 另见

- [命令行](cli.md) —— 构建、合并与校验命令
- [渲染](rendering.md) —— 模型和纹理查询如何变成像素
- [配方](recipes.md) —— 配方索引的形状及其消费方式
