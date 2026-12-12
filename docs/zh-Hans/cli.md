# 命令行（CLI）

`itemframe-cli` 构建可复现的包，以及静态图标输出。它回答的是“你的数据从哪来？”——拿你自己拥有的文件运行它，答案就是*来自你也能运行的同一个命令*。

```bash
npx itemframe-cli pack build --client 1.21.5.jar --out ./packs/vanilla
```

## 为什么用包而不是散文件

资源包是一堆带覆盖规则的文件。在浏览器中加载它意味着列出成千上万个路径、逐个抓取，并在每次页面加载时重新推导索引。预构建的包把这一切移到离线：

- 一个描述包的 `pack.json` 清单；
- 一棵裁剪过的 `assets/` 和 `data/` 树，覆盖已经解析好；
- 一个运行时直接读取而不是扫描的 `index/` 目录。

输出是确定性的：重建一个未改动的包会产生完全相同的字节，因此版本号变更不会产生上千行的 diff。

## `pack build`

```
itemframe-cli pack build [options]

  --client <jar|dir>      客户端 jar，或一个已提取的版本目录
  --assets-root <dir>     .minecraft/assets 目录（需要 --asset-index）
  --asset-index <id>      --assets-root 下的 indexes/<id>.json（例如 36）
  --mods <dir|jar>        模组 jars; 一个目录表示所有 .jar 在里面
  --resource-packs <p>    资源包 zip 或目录（可重复）
  --data-packs <p>        数据包 zip 或目录（可重复）
  --out <dir>             输出目录（必需）
  --version <string>      在 manifest 中的 Minecraft 版本记录
  --locale <locale>       名称索引的语言（默认 en_us）
  --stack-limits <json>   把 JSON 堆叠上限表合并进 index/stack-limits.json
  --creative-tabs <json>  把精选创造标签清单规范化进 index/creative-tabs.json
  --skip-recipes          不要构建配方索引（build 和 merge 都适用）
  --clean                 先删除输出目录
  --verbose               打印逐步计数
```

过滤选项可重复，按文件检查：一个路径必须通过命名空间过滤（若给出）、匹配至少一个 include 路径或 id（若给出），并且不匹配任何 exclude glob。

```
  --include-namespace <ns>   只保留 assets/<ns>/ 和 data/<ns>/
  --include-path <glob>      保留匹配 glob 的路径；`*` 不跨 `/`，`**` 可以跨
  --exclude-path <glob>      丢弃匹配 glob 的路径
  --include-id <ns:path>     保留基名恰好等于该 id 路径的文件（`**/<path>.*`）；
                             这是路径启发式，不是依赖遍历（不包含 lang，也不包含改名的纹理）
```

复制步骤和索引构建器看到的是**同一份过滤后视图**，因此 `index/items.json` 永远不会列出一个模型已被过滤掉的物品。根元数据（`pack.mcmeta`、`pack.json`）永远不会被过滤，所用过滤器会记录在 `pack.json` 的 `filters` 下以便追溯。

`--include-id` 命名的是一个**文件**，不是一个前缀。`ns:path` 展开为
`assets/<ns>/**/<path>.*`、`data/<ns>/**/<path>.*`，外加一个不带扩展名的模式，因此没有扩展名、名字恰好是该 id 的文件也会被保留（`**/` 片段可匹配零层目录，所以顶层的文件同样包含在内）。它覆盖以该 id 命名的模型、物品定义、blockstate、纹理、配方和标签，但不覆盖共享的 `lang/*.json`，也不覆盖文件名与 id 不同的纹理。

这个启发式刻意很浅：它**不会**遍历依赖，因此以另一个名字引用该 id 的文件（改名纹理、共享语言文件、共享路径中的父模型）不会被一并带入。这类文件请用 `--include-path` 补充。

### 创造栏标签

`index/creative-tabs.json` 是运行时读取的规范创造标签清单；运行时不再有单独的宿主副本。`--creative-tabs <file>` 在构建时用精选清单替换启发式分类器。文件可以是 JSON 数组或 `{ "tabs": [...] }`，每个条目是 `{ id, title?, icon?, items }`：

```bash
itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --creative-tabs data/creative-tabs.json \
  --out ./packs/vanilla
```

CLI 会把输入规范化成统一形状，因此无论是精选还是自动分类，索引格式都一致：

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

- `title` 是翻译键，默认 `itemGroup.<id>`。
- `icon` 是物品 id，默认标签页的第一个物品（此时字段省略）。
- `items` 是物品 id；裸 id 会规范化为 `minecraft:`。
- 数组顺序就是显示顺序：预设置先填顶行、再填底行，溢出部分由标签条翻页器分页。不再有 row/column 或 `alignedRight` 字段。
- `op` 是保留 id。CLI 把所有管理员物品（`isOpItem`：命令方块、屏障、光源、结构方块/空结构方块、拼图方块、调试棒和测试方块）收集进 `op` 标签页，从其他标签页移除，并把它追加到最后。预设把它渲染成固定的“管理员用品”标签页，只有包里有 op 物品时才布局。
- 未知物品 id 和空标签页会被丢弃。

不传 `--creative-tabs` 时模式分类器运行，并输出**同一套**规范形状，因此包的索引格式永不改变。`pack merge` 会重新分类构建索引，不接受精选清单（需要时请用 `--creative-tabs` 重新构建最终包）。

### Minecraft 资源存储（asset store）

语言文件、音效和字体通常**不在**客户端 jar 里；Minecraft 把它们放在 `.minecraft/assets` 的内容寻址存储中。`--assets-root` 加 `--asset-index` 会把该存储直接插在客户端 jar 之后——它是原版的另一半——因此对两者都包含的路径它会覆盖 jar，而模组和资源包仍然覆盖它。

```bash
# 只取原版语言文件，直接从 asset store 来。
itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --assets-root ~/.minecraft/assets \
  --asset-index 36 \
  --include-namespace minecraft \
  --include-path 'assets/minecraft/lang/*' \
  --out ./packs/lang
```

两个参数必须同时给出，并且 index id 必须显式指定：它是启动器的*资源*版本（`36`、`17` 等），必须与客户端 jar 匹配；猜测最新索引会悄悄混合游戏版本。过滤器同样作用于 asset store。

### 覆盖顺序

输入按优先级从低到高堆叠，与游戏一致：

```
client jar → .minecraft/assets（可选）→ mods（字母序）→ resource packs → data packs
```

请求 asset store 时，它紧跟在客户端 jar 之后——它是原版的另一半，因此对两者都包含的路径覆盖 jar，而模组和资源包仍然覆盖它。靠后的来源**按文件**胜出。覆盖一张纹理的资源包只改那一张纹理；其余文件仍来自客户端 jar。构建器为每个路径写出*解析后*的胜出者，因此输出没有重复，也没有加载顺序的歧义。

模组 jar 按字母顺序排序，而不是目录顺序，因为目录顺序因机器而异，会让构建不可复现。

### 输出布局

```
packs/vanilla-1.21.5/
├── pack.json                 # ItemFrame manifest (schema 1)
├── pack.mcmeta               # 仅当源声明 pack_format 时
├── assets/<ns>/...
├── data/<ns>/...
└── index/
    ├── items.json            # 带有模型或定义的物品 ID
    ├── models.json           # 每个模型 ID
    ├── names.<locale>.json   # 翻译表
    ├── tags.json             # 标签 ID -> 成员
    ├── stack-limits.json     # 物品 ID -> 最大堆叠
    ├── creative-tabs.json    # 规范标签清单（[{ id, title, icon?, items }]）
    └── recipes.json          # 原始配方 JSON + 标签
```

`pack.json`（索引与 features 由构建推导；只有用过过滤器时才会出现 `filters`，因此未过滤的构建保持字节可比）：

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

### 每个索引的用途

| 索引 | 消费者 | 为什么预计算 |
|---|---|---|
| `items` | 创造模式物品栏、配方书 | 避免探测 1,400 个模型路径 |
| `models` | 模型解析器的回退 | 作为 `ModelResolverOptions.knownModels` 传入，让物品链跳过 404 |
| `names` | 工具提示、配方书 | 一次抓取，而不是逐个命名空间的 lang 文件 |
| `tags` | 配方匹配 | 离线一次性展开嵌套标签 |
| `stack-limits` | 物品栏 | 避免遍历每个物品定义 |
| `creative-tabs` | 创造模式物品栏 | 规范 `[{ id, title, icon?, items }]` 清单；运行时把它当唯一的创造标签来源读取 |
| `recipes` | 配方书、规划器 | 加载时解析 1,400 个文件要好几秒 |

`index/recipes.json` 存储的是**原始**配方 JSON（外加标签），而不是规范化后的配方：运行时用 CLI 用过的同一个解析器重新解析它，因此“配方是什么”只有一个定义。

## `pack merge`

```
itemframe-cli pack merge <pack...> --out <dir>
```

合并已经构建好的包。当基础包在多个站点间共享、每个站点再叠加自己的覆盖层时很有用：构建一次，廉价合并。合并后的清单记录每个贡献者，并保留优先级最高的 `minecraft` 版本和 `packFormat`；`--clean` 和 `--skip-recipes` 同样适用于 merge。

与单纯复制不同，**merge 会对合并后的树重新建索引**：它复制解析后的 `assets/` 和 `data/`，删除继承来的 `index/`，然后从结果重建全部索引。这正是“基础包 + 过滤后的额外包”工作流正确的原因——合并后的 `index/items.json` 同时列出基础包和额外包的物品，而不是继承某个清单的优先级结果。

```bash
# 1. 基础包：完整原版，不做过滤，外加 asset store 里的语言/音效。
npx itemframe-cli pack build \
  --client 1.21.5.jar --assets-root ~/.minecraft/assets --asset-index 36 \
  --out ./packs/base

# 2. 额外包：只取某个模组的物品（路径启发式）加该模组的语言文件。
npx itemframe-cli pack build \
  --mods ./mods/elements-plus-1.0.0.jar \
  --include-id elements-plus:steel_pipe \
  --include-path 'assets/elements-plus/lang/*' \
  --out ./packs/extras

# 3. 合并：index/items.json 现在同时列出全部原版物品和 elements-plus:steel_pipe。
npx itemframe-cli pack merge ./packs/base ./packs/extras --out ./packs/site
```

`--include-id elements-plus:steel_pipe` 只保留精确的 `steel_pipe` 文件：
`models/item/steel_pipe.json`、`blockstates/steel_pipe.json`、
`textures/block/steel_pipe.png`、`recipe/crafting/steel_pipe.json` 等等。它**不会**匹配 `steel_pipe_i` / `rust_steel_pipe` / `waxed_steel_pipe` 这些相邻文件，也不会匹配 `steel_pipe_from_rust`，因为基名必须等于该 id 的路径（后面跟 `.` + 扩展名）。模组的语言文件需要单独的 `--include-path`，因为 id 启发式只看路径是否恰好以该 id 命名。带命名空间的子路径行为相同：`minecraft:block/stone` 匹配 `**/block/stone.*`。

## `pack validate`

```
itemframe-cli pack validate <pack>
```

检查：

- `pack.json` 存在、可解析且符合 schema；
- `indexes` 中的每个路径都存在且可解析；
- 每个索引的条目数；
- 对缺失的 Minecraft 版本或缺失索引给出警告。

出错时以非零码退出，因此可以用于部署门禁：

```yaml
- run: npx itemframe-cli pack build --client game.jar --out public/packs
- run: npx itemframe-cli pack validate public/packs
```

## 编程使用

```ts
import { buildPack, mergePacks, validatePack } from 'itemframe-cli';

const report = await buildPack({
  client: '1.21.5.jar',
  mods: ['./mods'],
  out: './packs/site',
  locale: 'zh_cn',
  version: '1.21.5',
  // 语言文件和音效来自 asset store，而不是 jar。
  assetsRoot: '~/.minecraft/assets',
  assetIndex: '36',
  // 复制步骤和索引构建共用同一份过滤视图。
  filters: {
    includeNamespaces: ['elements-plus'],
    excludePaths: ['assets/elements-plus/sounds/**'],
  },
  // Minecraft 没有堆叠上限的数据文件；传入一个 JSON 表。
  stackLimits: './stack-limits.json',
  // 没有路径输入的额外来源（例如生成的覆盖层）；最后堆叠。
  sources: [generatedOverlay],
});

console.log(report.indexes.items.length, 'items');

await mergePacks(['./packs/base', './packs/extras'], './packs/site', { skipRecipes: false });
const check = await validatePack('./packs/site');
if (!check.ok) console.error(check.errors);
```

`buildPack` 返回清单、构建出的索引和字节数，因此构建脚本可以打印摘要，或在达到某个阈值时失败。`mergePacks(inputs, out, options)` 像 `pack merge` 一样对合并后的树重新建索引，因此其输出可以直接被服务。

## 可复现性

- 来源顺序是显式的（模组排序，包按 CLI 顺序）；
- 每个索引都以排序键和 `\n` 换行写出；
- 唯一的时间戳是 `generatedAt`，调用方可以在 diff 前去掉它；
- 只有用过过滤器时才会把过滤器记录进 `pack.json`，因此未过滤的构建与引入过滤功能之前字节一致；
- 配方和模型 id 通过 `@itemframe/core` 规范化，因此用相同输入构建的两个包产生相同的 id。

验证方法：构建两次到不同目录，忽略 `generatedAt` 后比较。

## `icons`

无需浏览器，把物品图标渲染成 PNG 文件。

```
itemframe-cli icons --pack <dir|jar|zip> --out <dir> [选项]

  --pack <path>        输入包；可重复，优先级从低到高
  --items <id,id>      要渲染的物品 id；可重复，也可用逗号分隔
  --items-file <path>  每行一个 id，`#` 起注释
  --all                渲染 index/items.json 中的全部物品（没有索引时枚举物品模型）
  --entity-models      把 @itemframe/entity-models 作为最底层包加入
  --out <dir>          输出目录（必填）
  --size <px>          边长，默认 32
  --context <name>     显示上下文，默认 `gui`
  --keep-empty         写出全透明图标，而不是跳过
  --no-manifest        不写 icons.json
```

```bash
itemframe-cli icons --pack ./packs/vanilla --all --size 64 \
  --entity-models --out ./public/icons
```

输出按命名空间分目录，模组物品不会互相覆盖；同时生成一份清单：

```
public/icons/
├── icons.json
├── minecraft/diamond_sword.png
└── mymod/machine_part.png
```

`icons.json`：

```json
{ "schema": 1, "size": 64, "context": "gui", "count": 2,
  "items": [{ "id": "minecraft:diamond_sword", "file": "minecraft/diamond_sword.png" }] }
```

渲染不出来的物品会被**跳过并报告**，而不是让整个任务失败：1,400 个物品的包不该因为一个坏掉的模组条目而中断。

```
Rendering 1408 icon(s) at 64px (gui)
Wrote 1402 icon(s); skipped 6
Skipped 6:
  mymod:broken_item: no drawable model
  ...
```

`--entity-models` 对箱子、床、旗帜、头颅很关键：原版没有这些物品的几何，不加覆盖包时它们是空白。参见 [entity-models.md](entity-models.md)。

图标与浏览器里走的是同一条管线（`ModelResolver` → `projectQuads` → `SoftwareSurface` → `encodePng`），因此预渲染的图标和运行时渲染的图标是同一批像素。

## 尚未实现

`atlas`（纹理图集打包）已在 [features.md](../_internal/features.md) 中规定，但尚未实现。它需要的原语已经在 `@itemframe/render` 里。
