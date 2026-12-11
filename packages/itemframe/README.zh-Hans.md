# itemframe

[English](README.md)

总包：**面向 Web 的 Minecraft 风格物品图标与 GUI。**

```bash
npm install itemframe itemframe-cli
```

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
import { createItemFrame } from 'itemframe';

const app = await createItemFrame({
  packs: [{ type: 'dir', baseUrl: '/packs/vanilla-1.21.5' }],
  renderer: 'canvas',
});

document.body.append(app.createIcon({ id: 'minecraft:diamond_sword' }).el);

const screen = app.openScreen('minecraft:crafting_table');
document.body.append(screen.el);
```

总包没有自己的样式表：视觉规则位于各子包中，因此图标需要 `@itemframe/render/style.css`，界面需要 `@itemframe/ui/style.css`，使用创造模式物品栏或配方书时再加上 `@itemframe/presets/style.css`。原生 ESM 页面则改为链接构建后的文件。

它重新导出每个 `@itemframe/*` 包，因此 `import { ModelResolver } from 'itemframe'` 也可用。子路径导入（`itemframe/render`、`itemframe/inventory`、`itemframe/presets`）在宿主只需要图标时保持模块图很小。

## `createItemFrame` 连接了什么

| 部件 | 包 | 暴露为 |
|---|---|---|
| 包堆栈 | `@itemframe/assets` | `app.reader` |
| 模型解析 | `@itemframe/model` | `app.models` |
| 纹理 + 动画 | `@itemframe/render` | `app.textures` |
| 图标渲染器（Canvas / CSS 3D） | `@itemframe/render` | `app.renderer` |
| 语言区域 | `@itemframe/core` | `app.locale` |
| 堆叠上限 | `@itemframe/core` | `app.limits` |
| 配方 + 规划器 | `@itemframe/recipes` | `app.recipes` |
| 界面 | `@itemframe/presets` | `app.screens`、`app.openScreen` |

没有全局状态：同一页面的两个应用拥有各自的 reader、缓存、语言区域和物品栏。样式表是宿主加载一次的静态文件（`@itemframe/render/style.css`、`@itemframe/ui/style.css`，面板另有 `@itemframe/presets/style.css`），不是按应用区分的状态。

## 包输入

```ts
await createItemFrame({
  packs: [
    { type: 'dir', baseUrl: '/packs/base' },
    { type: 'url', baseUrl: 'https://cdn.example/mods' },
    { type: 'zip', data: fileFromInput },            // 拖放资源包
    { type: 'memory', files: { 'assets/...': bytes } }, // 测试和 demo
    { type: 'source', source: createDirectorySource('./packs/node') },
  ],
});
```

后面的包按文件覆盖前面的，与游戏完全一致。

## 生命周期

```ts
const icon = app.createIcon({ id: 'minecraft:clock' });
icon.el.remove();
icon.dispose();     // 停止它的动画订阅

const screen = app.openScreen('minecraft:inventory');
screen.dispose();   // 移除监听器、悬浮手持物品和 DOM

app.dispose();      // 处置渲染器、纹理、屏幕和物品栏
```

`dispose()` 不是可选的簿记工作：一个图标拥有对共享动画循环的订阅，一个界面拥有指针、键盘和窗口监听器。

## 许可

MIT。ItemFrame 不是官方 Minecraft 产品，也不附带游戏资产；用 `itemframe-cli` 从你拥有的文件构建包。见 [docs/zh-Hans/legal.md](../../docs/zh-Hans/legal.md)。
