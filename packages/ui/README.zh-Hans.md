# @itemframe/ui

[English](README.md)

[ItemFrame](../../README.md) 的声明式界面、控件、工具提示和输入绑定。

这个包**不绑定特定渲染器**：它通过注入的 `IconFactory` 绘制物品图标，通过 `ImageUrlResolver` 读取 GUI 背景。这让它的测试套件不必依赖 canvas 和包，也让同一个界面可以跑在 Canvas、CSS 3D、预渲染图像或测试中的桩上。

```bash
npm install @itemframe/ui @itemframe/inventory
```

## 示例

```ts
import { ScreenView, SlotBinding, TooltipController } from '@itemframe/ui';

const view = new ScreenView({
  definition,                       // 一个 ScreenDefinition（见下）
  environment: { createIcon },      // 来自 @itemframe/render
  getStack: (slotId) => inventory.get(slotId),
});

const binding = new SlotBinding({ view, inventory });
document.body.append(view.el);

// 后续
binding.dispose();
view.dispose();
```

## 界面即数据

```ts
const definition: ScreenDefinition = {
  id: 'my:machine',
  title: { text: 'Compressor' },
  texture: 'minecraft:gui/container/furnace',
  size: [176, 166],
  slots: [
    { id: 'machine.input', x: 56, y: 17, role: 'input', container: 'machine' },
    { id: 'machine.fuel', x: 56, y: 53, role: 'fuel', container: 'machine' },
    { id: 'machine.output', x: 116, y: 31, role: 'result', readOnly: true, container: 'machine' },
    ...playerSlots,
  ],
  quickMove: [
    { sources: mainSlotIds, targets: [['machine.input'], hotbarSlotIds] },
  ],
};
```

坐标是以原版 176×166 网格编写的 GUI 像素，因此无论宿主缩放多少，槽位叠加层都能与 GUI 纹理逐像素对齐：整个网格作为一个单位缩放。

## 组合多个界面

`GuiLayer` / `createGuiLayer({ width, height, scale?, parts? })` 把若干元素按编写的 GUI 像素定位，并作为整体缩放。放进图层里的界面必须以 scale 1 创建，它们的 `SlotBinding` 需要 `getScale: () => layer.scale`，才能让浮动的手持物品和工具提示跟随外层缩放。

```ts
const layer = createGuiLayer({ width: 352, height: 166, scale: 2 });
const screen = createCraftingTablePreset({ inventory, getScale: () => layer.scale });
layer.add({ el: screen.view.el, x: 0, y: 0 });
layer.fitTo(container);
```

`add/remove/setScale/fitTo/dispose` 就是全部接口；`el` 是外层定尺寸元素，`layer` 是编写尺寸的层，`scale` 是当前统一缩放。

## 进度挂件

`ScreenDefinition.widgets` 包含 `{ type: 'progress', id, x, y, width, height, texture, direction: 'right' | 'up' }`，即熔炉火焰、烹饪箭头这类裁剪精灵进度条。用 `view.setProgress(id, 0..1)` 更新（会夹紧，非有限值 → 0），用 `view.progress(id)` 读取；`view.widget(id)` 返回元素。编写的框永远不会改变尺寸——只裁剪可见的那一片，这正是原版的做法。

## 输入绑定

`SlotBinding` 是唯一同时了解 DOM 事件和物品栏意图的地方：

| 输入 | 意图 |
|---|---|
| 左键 | `click(slot, { button: 'left' })` |
| 右键 | `click(slot, { button: 'right' })` |
| Shift + 左键 | `quickMove(slot)` |
| 双击 | `click(slot, { doubleClick: true })` |
| 按下 + 拖动 | `beginDrag` → `dragOver` → `endDrag` |
| 在槽位上按 `1`–`9` | `swapWithHotbar(slot, n - 1)` |
| 在槽位上按 `F` | `swapOffhand(slot)` |
| `Q` / `Ctrl+Q` | `drop` / `dropHeld` |

键盘处理只在界面元素获得焦点时作用于它，因此同一页面的两个物品栏不会让 `Q` 变得有歧义。

## 控件

| 控件 | 说明 |
|---|---|
| `SearchBox` | 防抖，`Escape` 清空，`Enter` 立即提交 |
| `Pagination` | 钳制而不是循环；暴露 `page`/`maxPage` |
| `TabBar` | 支持创造模式物品栏的第二行 |
| `Modal` | 每个 document 一个；`scale` 缩放面板而背景覆盖视口；关闭时恢复焦点 |
| `PonderPlayer` | 按 tick 自动推进的分步场景；`start`/`step`/`complete`/`interrupt` 事件；`scale` 转发给模态框 |
| `HoldPonder` | 默认按住 1000 ms，40 段，松开后衰减；`start`/`progress`/`complete`/`interrupt` |
| `createButton` | 原版双色边框 |

## 工具提示

`TooltipController` 是每个 document 一个元素，移动并重新填充它，而不是每个槽位一个：否则快速移动指针会造成 DOM 抖动，界面卸载时还会留下孤儿节点。内容顺序与原版一致：自定义名称或物品名称，然后是 id/数量、耐久、lore，最后是宿主提供的额外行。

`setScale(scale)` 让工具提示匹配 GUI 的缩放（原版在 GUI 空间里绘制工具提示），`setHold(segments | null)` 在内容下方绘制分段的按住思索进度条。工具提示和手持物品都挂在 `document.body` 上、位于任何界面根之外，因此调色板同时声明在 `:root` 和 `.if-root` 上，保证它们的背景仍能绘制。

`SlotBinding` 用 `if-held-count` 显示手持堆叠的数量，并按有效 GUI 缩放它，悬停时调用工具提示的 `setScale`；当外层 `GuiLayer` 拥有缩放时传入 `getScale`。

## 样式

每个类都有前缀（默认 `if-`），每条规则都在 `@layer itemframe` 中，因此宿主页面无需 `!important` 就能覆盖任何东西。`setClassPrefix()` 在创建第一个元素之前修改前缀。

## 许可

MIT。不包含 Minecraft 资产。
