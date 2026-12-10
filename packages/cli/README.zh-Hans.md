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
| `pack merge` | 廉价地合并已经构建好的包 |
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
    ├── creative-tabs.json    # 展示组（近似；见下）
    └── recipes.json          # 原始配方 JSON 和标签
```

`index/recipes.json` 存的是*原始*配方文件，而不是规范化配方：运行时用与 CLI 相同的解析器重新解析它们，因此“配方是什么”只有一个定义。

`creative-tabs.json` 是近似结果——原版的创造模式标签页定义在代码里，不在数据里——所以分类基于模式且有文档记录。需要精确标签页的宿主可以自带索引；存在时运行时会优先使用它。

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
});

console.log(report.indexes.items.length, 'items');
console.log(report.files, 'files');

const check = await validatePack('./packs/site');
if (!check.ok) console.error(check.errors);
```

## Node 版本

需要 Node 22.6+；使用 `node:fs/promises` 和 `@itemframe/assets` 内置的 ZIP 读取支持（不解压到磁盘）。除 `@itemframe/*` 包外没有依赖。

## 许可

MIT。
