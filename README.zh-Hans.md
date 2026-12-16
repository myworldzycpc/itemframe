# ItemFrame

![itemframe](docs/img/itemframe.png)

[![CI](https://github.com/myworldzycpc/itemframe/actions/workflows/ci.yml/badge.svg)](https://github.com/myworldzycpc/itemframe/actions/workflows/ci.yml)

[English](README.md)

**面向 Web 的 Minecraft 风格物品图标与 GUI。**

ItemFrame 把一份 Minecraft 客户端 jar、一个资源包和少量 JSON 文件变成可复用的 Web 组件：从真实模型渲染的物品图标、行为与真实游戏一致的物品栏、配方书、真正会熔炼的熔炉，以及合成规划器。

它面向 **wiki、模拟器和个人站点**——任何需要物品或容器界面的外观与手感、又不想附带游戏本体的场景。

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
import { createItemFrame } from 'itemframe';

const frame = await createItemFrame({
  packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }],
  locale: 'zh_cn',
  renderer: 'canvas',
});

document.body.append(frame.createIcon({ id: 'minecraft:diamond_sword' }).el);
```

有三个包各自发布一张样式表：`@itemframe/render/style.css`（图标盒子和 CSS 3D 面）、`@itemframe/ui/style.css`（界面、槽位、工具提示、模态框）和 `@itemframe/presets/style.css`（创造模式物品栏与配方书面板）。使用打包器时按需导入；原生 ESM 页面则改为链接构建后的文件（模块脚本不能 import CSS），自行抓取 CSS 的页面可以调用 `@itemframe/ui` 的 `injectStylesheet()`。规则位于 `@layer itemframe`，所有类名都带固定的 `if-` 前缀，因此未分层的宿主 CSS 通过普通层叠即可覆盖它们。这些样式表不在运行时由 JavaScript 组装，所以浏览器可以跨页面缓存它们。

> ItemFrame 不是官方 Minecraft 产品。它未经 Mojang Studios 或 Microsoft 批准，也不与其关联。不包含或再分发任何游戏资产：你用自己已有的文件构建包。见 [docs/zh-Hans/legal.md](docs/zh-Hans/legal.md)。

---

## 关于 [随机构件（RandomMechanism）的个人网站](https://randommechanism.github.io/)

最初和[随机构件](https://github.com/RandomMechanism)开发[随机构件的个人网站](https://randommechanism.github.io/)时，他提出了在网页中模拟Minecraft的物品栏和合成的主意，这也使得我尝试实现了完整的Minecraft物品渲染和物品栏交互相关的代码。然后，我觉得完整的3D物品渲染系统做出来只给一个网页用似乎有点可惜，遂着手提取和扩展代码为完整开发库。

灵感来源于这个网站。也正因为有这个网站，才会有这个库。改造为库已得到[随机构件](https://github.com/RandomMechanism)本人同意。

---

## 预览

> 效果参考[随机构件的个人网站](https://randommechanism.github.io/)

![preview](docs/img/preview.png)

| 创造模式物品栏 | 熔炉 |
| --- | --- |
| ![creative](docs/img/creative.png) | ![furnace](docs/img/furnace.png) |

---

## 为什么还要另一个 Minecraft UI 库？

因为这个项目从中生长出来的两个站点既证明了需求，也暴露了接缝。它们合起来有可用的 Canvas 渲染器、CSS 3D 渲染器、1:1 的物品栏、带依赖分析的配方书、熔炉模拟器、创造模式物品栏和 ponder 叠加层——约 8,600 行 JavaScript，但如果不复制文件、修改全局变量，就无法在任何地方复用。

ItemFrame 把它重建成一个有类型的库，并从根源上修复这些问题：

| 旧站点的做法 | ItemFrame |
|---|---|
| `window.inventoryApp` 单例、对加载顺序敏感的脚本 | 每个界面一个实例，显式的 `createItemFrame()` |
| 相机被烘焙进几何体 | 与相机无关的 `ModelIR`，两个可互换的后端 |
| 物品只有 `id` | 带组件数据的 `ItemStack`（损伤、`custom_model_data`、染料……） |
| 硬编码的资源根 | 真正的资源包堆栈（dir / zip / URL / memory，带覆盖顺序） |
| 模块之间 200 ms 轮询 | 按实例的类型化事件 |
| 从不卸载，持续泄漏 | 到处 `dispose()`；不残留监听器、定时器或 rAF |
| 代码里的中文字符串 | 带回退链的语言包 |
| 离线生成的数据提交进仓库 | 从你自己的文件重建每个索引的 CLI |

---

## 盒子里有什么

| 包 | 作用 | DOM？ |
|---|---|---|
| `@itemframe/core` | 资源位置、注册表、事件、可释放对象、语言区域、文本组件、`ItemStack`、堆叠上限、数学 | 否 |
| `@itemframe/assets` | 包来源（目录、zip、内存、HTTP）、覆盖堆栈、JSON 缓存、清单 | 否 |
| `@itemframe/model` | `parent` 链、物品定义（1.21.4+）、方块状态、`overrides`、着色来源 → `ModelIR` | 否 |
| `@itemframe/render` | Canvas 与 CSS 3D 后端、纯 TS 软件光栅化器、纹理动画、位图字体、图标、静态 `style.css` | 是 |
| `@itemframe/inventory` | 不依赖 DOM 的状态机 + `Menu`/`Cursor`：槽位、容器、携带堆叠、完整点击矩阵、选择/销毁槽 | 否 |
| `@itemframe/recipes` | 解析、匹配（含镜像）、放置、依赖图、补丁、确定性规划器 | 否 |
| `@itemframe/ui` | 声明式界面、槽位控件、共享工具提示/手持层、字体、搜索、分页、标签页、模态框、Ponder 提示与引导对话框 | 是 |
| `@itemframe/presets` | 原版界面：物品栏、工作台、熔炉、创造模式、配方书、计算器 | 是 |
| `@itemframe/entity-models` | **可选**，为以实体方式渲染的物品（箱子、床、旗帜、头颅）提供几何体 | 否 |
| `itemframe` | 总包：`createItemFrame()`、再导出、自定义元素 | 是 |
| `itemframe-cli` | 构建/合并/校验包；把图标预渲染成 PNG | Node |

只有你导入的包才会进入打包产物，且只有标为“DOM？是”的包需要浏览器。

---

## 快速开始

### 1. 构建一个包

```bash
# from a client jar, a mod jar and a resource pack you already own
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --mods ./mods \
  --resource-packs ./MyPack.zip \
  --version 1.21.5 \
  --out ./packs/vanilla-1.21.5
```

输出是一个包含 `pack.json`、裁剪过的 `assets/` 与 `data/` 树以及预计算索引的目录。它可以被 git 忽略，并且可复现。

### 2. 渲染一个图标

```ts
const frame = await createItemFrame({ packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }] });

// A static icon for a wiki page.
document.querySelector('#icon').append(frame.createIcon({ id: 'minecraft:grass_block' }).el);
```

### 3. 打开一个界面

```ts
const screen = frame.openScreen('minecraft:crafting_table');
screen.inventory.set('main.0', ['minecraft:oak_planks', 32]);

document.body.append(screen.el);
screen.on('slot:change', ({ slotId, stack }) => console.log(slotId, stack));

// later
screen.dispose();
```

### 4. 规划一次合成

```ts
import { planCrafting } from '@itemframe/recipes/planner';

const plan = planCrafting(recipeIndex, {
  targets: [{ id: 'minecraft:diamond_pickaxe', count: 1 }],
  stock: new Map([['minecraft:stick', 8]]),
});

console.log(plan.steps);     // topologically ordered
console.log(plan.missing);   // what you still need to gather
```

---

## 文档

- [文档索引](docs/zh-Hans/README.md) —— 每个页面及一句话说明
- [架构](docs/zh-Hans/architecture.md) —— 分层、契约，以及边界为什么在那里
- [快速上手](docs/zh-Hans/getting-started.md) —— 安装、构建包、渲染你的第一个图标
- [资源包](docs/zh-Hans/packs.md) —— 清单 schema、索引格式、合并与校验
- [渲染](docs/zh-Hans/rendering.md) —— `ModelIR`、相机、两个后端、纹理动画
- [物品栏](docs/zh-Hans/inventory.md) —— 点击矩阵、容器、`Menu`/`Cursor`、快速移动路由
- [配方与规划器](docs/zh-Hans/recipes.md) —— 匹配、图、补丁、求解器
- [预设界面](docs/zh-Hans/presets.md) —— 每个原版界面以及如何扩展它
- [实体模型](docs/zh-Hans/entity-models.md) —— 箱子、床、旗帜等实体渲染物品的可选叠加层
- [命令行](docs/zh-Hans/cli.md) —— 每条命令和参数
- [迁移](docs/zh-Hans/migration.md) —— 从原始站点迁移
- [已知限制](docs/zh-Hans/limitations.md) —— 未实现的内容及原因
- [法律](docs/zh-Hans/legal.md) —— 资产、商标、许可

## 开发

```bash
npm install
npm run build       # tsc -b + 复制静态 CSS（node scripts/copy-css.mjs）
npm run typecheck   # build + typecheck tests and examples
npm test            # node --test, no bundler required
npm run demo        # static server for examples/playground (run build first)
npm run verify      # typecheck + test, the CI gate
npm run verify:tarballs  # 清理 → 逐个打包（prepack 负责构建 dist）→ 校验 tarball 清单
npm run ci          # build + verify，与 GitHub Actions 完全一致
```

`build` 先用 `tsc -b` 编译 JavaScript 和声明文件，再把每个包的 `src/*.css` 复制到它的 `dist/`；发布的 `./style.css` 子路径就指向这些副本（`@itemframe/render/style.css` → `dist/icons.css`，`@itemframe/ui/style.css` → `dist/itemframe.css`，`@itemframe/presets/style.css` → `dist/presets.css`）。

需要 Node 22.6+（测试运行器通过 Node 的类型擦除直接执行 TypeScript）。没有任何运行时依赖；`typescript` 和 `@types/node` 是仅有的 devDependencies。

CI 在每次推送到 `master`/`main` 以及 pull request 时运行（[`.github/workflows/ci.yml`](.github/workflows/ci.yml)）：`npm ci`、`npm run build`、`npm run verify`，覆盖 Ubuntu 的 Node 22/24 以及 Windows 的 Node 24；另有独立的打包任务在干净工作树上运行 `npm run verify:tarballs`。

`dist/` 被 gitignore，所以发布依赖 `prepack`：每个包的 `prepack` 都会运行 [`scripts/prepack.mjs`](scripts/prepack.mjs)，在 npm 收集 `files` 前构建所有包（`tsc -b` 加样式表复制）。干净 checkout 上第一次打包会做完整清理构建，因此 tarball 里有 `dist/`——否则所有 `exports`/`bin` 都指向不存在的文件。

### 仓库布局

```
packages/
  core/       ids, registries, events, disposables, locales, text, ItemStack
  assets/     pack sources (dir/zip/memory/http), override stack, manifest
  model/      model/item-definition/blockstate resolution → ModelIR
  render/     Canvas + CSS 3D backends, software rasteriser, textures, font, icons
  inventory/  DOM-free slot/container state machine and click matrix
  recipes/    parsing, matching, placement, graph, patches, planner
  ui/         declarative screens, widgets, tooltips, input binding
  presets/    vanilla screens + furnace, creative, recipe book, calculator
  itemframe/  umbrella: createItemFrame(), re-exports
  cli/        itemframe-cli: pack build/merge/validate
examples/
  playground/ runnable browser demo with a procedurally generated pack
scripts/      test runner, static server, clean
docs/         guides and design notes
```

### 测试

805 个测试，分布在 139 个测试套件中，由 Node 内置运行器直接对 TypeScript 源码执行。测试路径中没有打包器，这让反馈循环保持在一秒以内，并消除了一整类“在 Vite 里能跑、在 CI 里挂”的失败。`npm run typecheck` 也会对测试文件本身做类型检查。

## 许可证

[MIT](LICENSE)。仅包含捆绑代码和原创美术资源——没有 Minecraft 资产。
