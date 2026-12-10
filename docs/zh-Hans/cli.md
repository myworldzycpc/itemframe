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
  --mods <dir|jar>        模组 jars; 一个目录表示所有 .jar 在里面
  --resource-packs <p>    资源包 zip 或目录（可重复）
  --data-packs <p>        数据包 zip 或目录（可重复）
  --out <dir>             输出目录（必需）
  --version <string>      在 manifest 中的 Minecraft 版本记录
  --locale <locale>       名称索引的语言（默认 en_us）
  --skip-recipes          不要构建配方索引
  --clean                 先删除输出目录
  --verbose               打印逐步计数
```

### 覆盖顺序

输入按优先级从低到高堆叠，与游戏一致：

```
client jar → mods（字母序）→ resource packs → data packs
```

靠后的来源**按文件**胜出。覆盖一张纹理的资源包只改那一张纹理；其余文件仍来自客户端 jar。构建器为每个路径写出*解析后*的胜出者，因此输出没有重复，也没有加载顺序的歧义。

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
    ├── creative-tabs.json    # 展示组
    └── recipes.json          # 归一化配方索引
```

`pack.json`：

```json
{
  "schema": 1,
  "name": "ItemFrame pack 1.21.5",
  "minecraft": "1.21.5",
  "packFormat": 55,
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "generator": "itemframe-cli",
  "sources": [{ "name": "1.21.5.jar", "kind": "zip" }],
  "namespaces": ["minecraft", "elements_plus"],
  "features": ["models", "items", "labels", "tags", "stack-limits", "recipes"],
  "indexes": {
    "items": "index/items.json",
    "models": "index/models.json",
    "names": "index/names.en_us.json",
    "tags": "index/tags.json",
    "recipes": "index/recipes.json"
  }
}
```

### 每个索引的用途

| 索引 | 消费者 | 为什么预计算 |
|---|---|---|
| `items` | 创造模式物品栏、配方书 | 避免探测 1,400 个模型路径 |
| `models` | 模型解析器的回退 | 让解析器跳过 404 |
| `names` | 工具提示、配方书 | 一次抓取，而不是逐个命名空间的 lang 文件 |
| `tags` | 配方匹配 | 离线一次性展开嵌套标签 |
| `stack-limits` | 物品栏 | 避免遍历每个物品定义 |
| `creative-tabs` | 创造模式物品栏 | 原版标签页在代码里，不在数据里 |
| `recipes` | 配方书、规划器 | 加载时解析 1,400 个文件要好几秒 |

## `pack merge`

```
itemframe-cli pack merge <pack...> --out <dir>
```

合并已经构建好的包。当基础包在多个站点间共享、每个站点再叠加自己的覆盖层时很有用：构建一次，廉价合并。

合并后的清单记录每个贡献者，并保留优先级最高的 `minecraft` 版本和 `packFormat`。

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
import { buildPack, validatePack } from 'itemframe-cli';

const report = await buildPack({
  client: '1.21.5.jar',
  mods: ['./mods'],
  out: './packs/site',
  locale: 'zh_cn',
  version: '1.21.5',
});

console.log(report.indexes.items.length, 'items');
```

`buildPack` 返回清单、构建出的索引和字节数，因此构建脚本可以打印摘要，或在达到某个阈值时失败。

## 可复现性

- 来源顺序是显式的（模组排序，包按 CLI 顺序）；
- 每个索引都以排序键和 `\n` 换行写出；
- 唯一的时间戳是 `generatedAt`，调用方可以在 diff 前去掉它；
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
