# itemframe-cli

[English](README.md)

从你已有的文件为 [ItemFrame](../../README.md) 构建可复现的 Minecraft 包。

```bash
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --mods ./mods \
  --resource-packs ./Faithful.zip \
  --out ./public/packs/site \
  --version 1.21.5
```

ItemFrame 不附带任何 Minecraft 资产。这个工具把*你的*客户端 jar、模组和资源包变成一个库可以直接提供的目录：裁剪过的 `assets/` 与 `data/` 树，加上预计算索引，再由一个清单描述。

## 命令

| 命令 | 用途 |
|---|---|
| `pack build` | 按优先级堆叠输入，写出解析后的树和索引 |
| `pack merge` | 合并包：复制合并后的树并重建 `index/` |
| `pack validate` | 校验清单和每个索引；出错时以非零码退出 |
| `icons` | 把物品图标渲染成 PNG，不需要浏览器 |

```bash
# 预渲染百科需要的全部图标，含箱子/床（借助覆盖包）。
npx itemframe-cli icons --pack ./packs/vanilla --all --size 64 \
  --entity-models --out ./public/icons
```

输出按命名空间分目录（`minecraft/diamond_sword.png`），并附带 `icons.json` 清单。渲染不出来的物品会被跳过并报告，而不是让整个任务失败。`atlas`（纹理图集打包）仍未实现。

## 优先级顺序

```
客户端 jar → mods（字母序） → 资源包 → 数据包
```

靠后的来源**按文件**胜出。覆盖一张纹理的包只改那一张纹理；构建器为每个路径写出解析后的胜出者，因此输出永远不会包含同一个文件的两个版本、让加载顺序决定结果。

模组 jar 按字母顺序排序，而不是目录顺序，因为目录顺序因机器而异，会让构建不可复现。

## 过滤构建

`pack build` 接受可重复的 glob 过滤器，因此一个包可以只携带某个模组的文件，而不是整个客户端：

```bash
# 只保留 elements-plus 命名空间，并排除它的音效。
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --resource-packs ./elements-plus.zip \
  --include-namespace elements-plus \
  --exclude-path 'assets/elements-plus/sounds/**' \
  --out ./packs/elements-plus
```

| 参数 | 保留 |
|---|---|
| `--include-namespace <ns>` | `assets/<ns>/` 和 `data/<ns>/` 下的文件 |
| `--include-path <glob>` | 匹配至少一个 glob 的路径 |
| `--exclude-path <glob>` | 丢弃匹配任意 glob 的路径 |
| `--include-id <ns:path>` | 基名恰好等于该 id 路径的文件 |

一个文件被保留的条件是：通过命名空间过滤（若给出）、匹配至少一个 include 路径或 id（若给出）、且不匹配任何 exclude glob。过滤器在解析覆盖之前作用于**每一个**来源；复制步骤和索引构建看到的是同一个过滤后的视图，因此 `index/items.json` 不会列出模型已被过滤掉的物品。根元数据（`pack.mcmeta`、`pack.json`）永远不会被过滤。实际使用的过滤器会记录在 `pack.json` 的 `filters` 字段中，便于审计和复现构建。

glob 语法：`*` 和 `?` 不跨越 `/`；`**` 会跨越，且 `**` 段也匹配零层目录（由 `assets/x/` + `**` + `/foo*` 构成的模式既能匹配 `assets/x/foo.json`，也能匹配 `assets/x/models/foo.json`）。模式区分大小写，且相对于包根。

`--include-id` 匹配的是**基名恰好等于该 id 路径的文件**（后面可以跟 `.` 和扩展名），而不是前缀匹配。`ns:path` 展开为 `assets/<ns>/**/<path>.*` 和 `data/<ns>/**/<path>.*`，另外还有 `**/<path>` 本身，因此名为该 id 且没有扩展名的文件也会被保留。于是 `elements-plus:steel_pipe` 会保留 `models/item/steel_pipe.json`、`models/block/steel_pipe.json`、`blockstates/steel_pipe.json`、`textures/block/steel_pipe.png` 和 `recipe/crafting/steel_pipe.json`，但**不会**保留 `steel_pipe_i.json`、`steel_pipe_from_rust.json`、`rust_steel_pipe.json` 或 `waxed_steel_pipe.json`。带命名空间子路径的行为相同：`minecraft:block/stone` 匹配 `**/block/stone.*`。

这是**有文档记录的路径启发式，而不是依赖遍历**：它不会保留名称翻译（位于共享的 `lang/*.json` 中）、文件名与 id 不同的纹理，也不会保留被保留文件间接引用的其他文件。

## Minecraft 资产库（`.minecraft/assets`）

音效、语言文件和字体通常不在客户端 jar 里；Minecraft 把它们放在 `.minecraft/assets` 下的内容寻址存储中。把构建器指向该目录和一个索引即可包含它们：

| 参数 | 用途 |
|---|---|
| `--assets-root <dir>` | `.minecraft/assets` 目录（包含 `indexes/` 和 `objects/`） |
| `--asset-index <id>` | 要读取的索引：`indexes/<id>.json`，例如 `36` |

两个参数必须同时给出。资产库直接插在客户端 jar 之后——它属于原版层——因此对两者都有的路径会覆盖 jar，而模组和资源包仍然可以覆盖它。索引 id 故意要求显式指定：它是启动器的*资产*版本号（`36`、`17`……），必须与客户端 jar 匹配；猜测“最新”文件会悄悄混入不同游戏版本。

```bash
# 只保留原版语言文件，直接来自资产库。
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --assets-root ~/.minecraft/assets \
  --asset-index 36 \
  --include-namespace minecraft \
  --include-path 'assets/minecraft/lang/*' \
  --out ./packs/lang
```

过滤器同样作用于资产库，因此这条命令只复制 jar 缺少的语言文件——音效因为不匹配 include 路径而被留下。

## 只过滤包的一部分（base + extras + merge）

`pack build` 对所有来源应用同一套过滤器，因此无法表达“保留全部原版，但只保留这个模组的一个物品”。把两部分分别构建再合并——`pack merge` 会重建合并后树的索引，因此结果始终自洽：

```bash
# 1. base：完整的、未过滤的原版，加上资产库里的语言和音效。
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --assets-root ~/.minecraft/assets --asset-index 36 \
  --out ./packs/base

# 2. extras：只保留模组的 steel_pipe（路径启发式）以及模组自己的语言文件。
npx itemframe-cli pack build \
  --mods ~/.minecraft/versions/1.21.5/mods/elements-plus-1.0.0-dev.jar \
  --include-id elements-plus:steel_pipe \
  --include-path 'assets/elements-plus/lang/*' \
  --out ./packs/extras

# 3. merge：此时 index/items.json 同时列出所有原版物品和 elements-plus:steel_pipe。
npx itemframe-cli pack merge ./packs/base ./packs/extras --out ./packs/site
```

`--include-id elements-plus:steel_pipe` 只保留精确的 `steel_pipe` 文件，不会匹配 `steel_pipe_i` / `rust_steel_pipe` / `waxed_steel_pipe` 这些相邻文件，也不会匹配 `steel_pipe_from_rust`；按命名空间的语言文件需要单独的 `--include-path`，因为 id 启发式只看路径是否恰好以该 id 命名。合并会从合并后的 `assets/` + `data/` 树重建全部索引（items、models、names、tags、stack limits、creative tabs、recipes），而不是复制某个输入的索引，因此把过滤后的 extras 合并进完整 base 不会丢掉 base 的物品。

## 输出

```
packs/site/
├── pack.json                 # ItemFrame manifest (schema 1)
├── pack.mcmeta               # 仅当源声明 pack_format 时
├── assets/<ns>/...
├── data/<ns>/...
└── index/
    ├── items.json            # 带模型或定义的物品 ID
    ├── models.json           # 每个模型 ID
    ├── names.<locale>.json   # 翻译表
    ├── tags.json             # 标签 ID -> 成员
    ├── stack-limits.json     # 物品 ID -> 最大堆叠
    ├── creative-tabs.json    # 规范标签（[{ id, title, icon?, items }]）
    └── recipes.json          # 原始配方 JSON 和标签
```

`index/recipes.json` 存的是*原始*配方文件，而不是规范化配方：运行时用与 CLI 相同的解析器重新解析它们，因此“配方是什么”只有一个定义。

### 创造栏标签

`index/creative-tabs.json` 是规范创造标签清单，运行时直接读取它；不再有单独的宿主副本。用 `--creative-tabs <file>` 传入精选清单（JSON 数组或 `{ "tabs": [...] }`），每个条目是 `{ id, title?, icon?, items }`：

```bash
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --creative-tabs data/creative-tabs.json \
  --out ./packs/vanilla
```

CLI 会规范化输入，因此精选构建和启发式构建共享同一种索引格式：

- `title` 是翻译键，默认 `itemGroup.<id>`；
- `icon` 是物品 id，默认标签页第一个物品；
- `items` 是物品 id；裸 id 会变成 `minecraft:`；
- 数组顺序就是显示顺序（顶行 → 底行 → 标签条翻页），不再有 row/column/`alignedRight` 字段；
- `op` 是保留 id：所有管理员物品（`isOpItem`：命令方块、屏障、光源、结构方块/空结构方块、拼图方块、调试棒、测试方块）移动到追加在最后的 `op` 标签页，并从其他标签页移除；
- 未知物品 id 和空标签页会被丢弃。

不传 `--creative-tabs` 时模式分类器运行，并输出**同一套**规范形状。`pack merge` 用分类器重建索引，不接受精选清单，因此需要时请重新执行最终的 `pack build`。

## 可复现性

- 来源顺序是显式的（模组排序，包按 CLI 顺序）；
- 索引以排序键和 `\n` 换行写出；
- id 通过 `@itemframe/core` 规范化；
- 唯一的时间戳是 `generatedAt`，构建脚本可以在 diff 前去掉它。

构建两次到不同目录，忽略 `generatedAt` 后比较。

## 编程使用

```ts
import { buildPack, validatePack } from 'itemframe-cli';

const report = await buildPack({
  client: '1.21.5.jar',
  mods: ['./mods'],
  out: './packs/site',
  locale: 'zh_cn',
  version: '1.21.5',
  // 语言文件和音效来自资产库，而不是 jar。
  assetsRoot: '~/.minecraft/assets',
  assetIndex: '36',
  // 只保留一个命名空间并丢掉音效块；索引与复制使用同一个过滤后的视图。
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

`sources` 接受没有路径输入的额外 `PackSource`（例如生成的覆盖包）。它们最后入栈，因此会覆盖路径输入。`mergePacks` 也会重建合并包的索引，因此其输出可以直接提供服务。

## Node 版本

需要 Node 22.6+；使用 `node:fs/promises` 和 `@itemframe/assets` 内置的 ZIP 读取支持（不解压到磁盘）。除 `@itemframe/*` 包外没有依赖。

## 许可

MIT。
