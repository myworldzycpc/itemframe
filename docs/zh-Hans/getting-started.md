# 快速上手（Getting started）

本指南大约五分钟就能带你从零开始，直到渲染出一个物品栏界面。

## 环境要求

- Node.js **22.6 或更高版本**（测试运行器直接执行 TypeScript）。
- 一份 Minecraft 客户端 jar，或已经解包好的版本目录。ItemFrame 不会替你下载游戏。
- 试用阶段不需要构建工具；只有生产环境才需要打包器（bundler）。

## 1. 安装

```bash
npm install itemframe itemframe-cli
```

总包（umbrella package）会重新导出所有内容。体积更小的包可以直接导入子包：

```bash
npm install @itemframe/render     # icons only
npm install @itemframe/inventory  # inventory state only
```

面向 UI 的包把视觉规则作为静态 `.css` 文件发布，而不是从 JavaScript 注入。使用打包器时按需导入：

```ts
import '@itemframe/render/style.css';    // 图标盒子和 CSS 3D 面
import '@itemframe/ui/style.css';        // 界面、槽位、工具提示、模态框
import '@itemframe/presets/style.css';   // 仅创造模式物品栏 / 配方书需要
```

不用打包器时改为链接构建后的文件——原生模块脚本不能 import CSS——例如 `<link rel="stylesheet" href="/node_modules/@itemframe/render/dist/icons.css">`（以及 `/node_modules/@itemframe/ui/dist/itemframe.css`、`/node_modules/@itemframe/presets/dist/presets.css`）。自行抓取 CSS 文本的页面可以调用 `@itemframe/ui` 的 `injectStylesheet(document, cssText)`。规则位于 `@layer itemframe`，所有类名都带固定的 `if-` 前缀，因此宿主未分层的 CSS 无需 `!important` 即可覆盖它们。

## 2. 构建一个包（pack）

ItemFrame 从不附带 Minecraft 资源，所以第一步是把你拥有的文件变成一个*包*。包是一个目录，布局与资源包相同（`assets/`、`data/`），另外多一个 `index/` 目录和一个 `pack.json` 清单。

```bash
npx itemframe-cli pack build \
  --client ~/.minecraft/versions/1.21.5/1.21.5.jar \
  --out ./public/packs/vanilla-1.21.5 \
  --locale zh_cn \
  --version 1.21.5
```

预期输出：

```
Resolved 1 source(s): 1.21.5.jar
  assets: 6120 files (48.2 MB)
  data: 2841 files (9.1 MB)
Building indexes...
  models: 4821
  items: 1408
  names (zh_cn): 6294
  tags: 214
  stack limits: 892
  recipes: 1407
Done: ./public/packs/vanilla-1.21.5
```

要加入模组和资源包就重复传对应的参数；后面的来源优先：

```bash
npx itemframe-cli pack build \
  --client 1.21.5.jar \
  --mods ./mods \
  --resource-packs ./Faithful.zip \
  --out ./public/packs/mymodpack
```

校验一下：

```bash
npx itemframe-cli pack validate ./public/packs/vanilla-1.21.5
```

## 3. 渲染第一个图标

```html
<!-- 图标盒子和 CSS 3D 规则是一张静态样式表；原生模块脚本不能 import 它，
     所以页面用 link 链接。 -->
<link rel="stylesheet" href="/node_modules/@itemframe/render/dist/icons.css" />
<div id="row"></div>
<script type="module">
  import { createItemFrame } from 'itemframe';

  const frame = await createItemFrame({
    packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }],
    renderer: 'canvas',
  });

  for (const id of ['diamond_sword', 'grass_block', 'clock', 'potion']) {
    const icon = frame.createIcon({ id: `minecraft:${id}` });
    document.querySelector('#row').append(icon.el);
  }
</script>
```

注意以下几点：

- `clock` 会动：会读取包里的 `.png.mcmeta`，各帧按共享的动画时钟推进。
- `grass_block` 是 3D 模型而非精灵图——图标是真实的方块几何体，并套用 Minecraft 的 GUI 明暗规则。
- 两个图标只消耗一个 `requestAnimationFrame` 循环，两个都释放后循环就停止。

## 4. 打开一个界面

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import { createItemFrame } from 'itemframe';

const frame = await createItemFrame({
  packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }],
});

const screen = frame.openScreen('minecraft:crafting_table');

document.body.append(screen.el);

screen.on('slot:change', ({ slotId, stack }) => {
  console.log(slotId, stack?.id ?? 'empty');
});
```

玩家物品栏会为你自动创建，包含 27 个主槽位、9 个快捷栏槽位和 2×2 合成网格。给它填点东西：

```ts
screen.inventory.set('main.0', ['minecraft:oak_planks', 32]);
screen.inventory.set('main.1', 'minecraft:diamond_sword');
```

## 5. 不依赖浏览器使用

渲染、模型解析和配方在 Node 里同样可用：

```ts
import { createPackReader, createResourcePack } from '@itemframe/assets';
import { createDirectorySource } from '@itemframe/assets/node';
import { ModelResolver } from '@itemframe/model';

const source = createDirectorySource({ root: './public/packs/vanilla-1.21.5' });
const reader = createPackReader({ packs: [await createResourcePack(source)] });
const resolver = new ModelResolver({ reader });

const ir = await resolver.bakeItem({ id: 'minecraft:diamond_sword', count: 1 });
console.log(ir?.quads.length); // 12
```

CLI 的静态图标导出也是同一条路径：解析成 `ModelIR`，绘制到软件表面，再编码成 PNG。

## 选择渲染器

| | Canvas | CSS 3D |
|---|---|---|
| 每个图标的开销 | 一个 canvas + 一张纹理 | 每个面一个 div |
| 深度排序 | 软件中的画家算法 | 浏览器合成器 |
| 支持数百个图标 | 可以 | 更适合数十个 |
| 文本选择 / CSS 效果 | 受限 | 完整 |
| 可在 Node 中运行 | 可以（软件表面） | 不行 |

物品栏和长列表用 `canvas`，主视觉图和可交互展示用 `css3d`，`auto` 则让 ItemFrame 根据图标数量自动选择。

## 下一步

- [架构](architecture.md) —— 这个库为什么是这个形状
- [渲染](rendering.md) —— 相机、`ModelIR`、纹理、动画
- [物品栏](inventory.md) —— 点击矩阵与容器
- [配方与规划器](recipes.md) —— 匹配与求解
- [命令行](cli.md) —— 每条命令和参数
