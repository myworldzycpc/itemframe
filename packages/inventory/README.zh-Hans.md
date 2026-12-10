# @itemframe/inventory

[English](README.md)

ItemFrame 的不依赖 DOM 的物品栏状态：槽位、容器、手持堆叠以及原版点击语义。零运行时依赖（只有 `@itemframe/core`），没有 DOM API，没有定时器——它可在浏览器、worker、Node 和测试中运行。

## 用法

```ts
import { InventoryState, craftingGrid, playerInventoryWithHotbar, resultSlot } from '@itemframe/inventory';

const state = new InventoryState({
  slots: [...playerInventoryWithHotbar(), ...craftingGrid(3), resultSlot({ origin: { x: 124, y: 35 } })],
  hotbar: ['hotbar.0', 'hotbar.1', 'hotbar.2', 'hotbar.3'],
  items: { 'main.0': ['minecraft:oak_planks', 32] },
  quickMove: [
    { sources: ['craft.0', 'craft.1'], targets: [['main.0', 'main.1']] },
    { sources: ['craft.result'], targets: [['main.0', 'main.1']] },
    { sources: ['main.0', 'main.1'], targets: [['craft.0', 'craft.1']] },
  ],
  resultProvider: recipeEngine, // get(slotId) / consume(slotId)
});

state.events.on('slot:change', ({ slotId, stack }) => paint(slotId, stack));
state.click('main.0', { button: 'left' });
```

绑定层把指针输入转成 `click` / `dragOver` / `endDrag` / `swapWithHotbar` / `drop` 调用，并根据事件重绘；这个包从不绘制。

## 点击矩阵

| 情况 | 左键 | 右键 |
| --- | --- | --- |
| 空手，有物品的槽位 | 全部取走 | 取走 `ceil(n / 2)` |
| 空手，空槽位 | 无操作 | 无操作 |
| 手持堆叠，空槽位 | 尽可能全部放置 | 放置一个 |
| 手持堆叠，匹配的槽位 | 尽可能合并 | 合并一个 |
| 手持堆叠，已满的匹配槽位 | 无操作 | 无操作 |
| 手持堆叠，不同物品 | 交换 | 无操作 |
| 空手，输出槽位 | 取走整个合成结果 | 无操作 |
| Shift + 点击 | 按规则快速移动 | 普通右键 |
| 双击 | 从物品栏收集匹配的堆叠 | 相同 |

## 行为说明

- 槽位是不透明的 id（`main.12`、`craft.3`、`craft.result`）。布局是数据，由布局辅助函数生成或手写；状态忽略 `x`/`y`。
- 快速移动、快捷栏和副手路由是配置，从不硬编码：第一条 `sources` 包含该槽位的 `quickMove` 规则胜出，目标按顺序填充，未满堆叠先于空槽位。
- 虚拟的 `result` 和 `output` 槽位从 `resultProvider.get()` 读取；取走一个会调用 `resultProvider.consume()`，shift 点击会在整个结果都放得下时反复合成。
- 每次公开修改最多发出一个 `changed` 事件，加上每个最终内容不同的槽位一个 `slot:change`（无操作不发事件）。
- `readOnly` 只阻止插入。对既不能被取空的槽位用 `canTake`；每次交互都会遵守 `canPlace` 和槽位级 `maxStack`。读取（`get`、`held`、`snapshot`、`findSlots`）返回副本。
- 右键输出槽位是空操作，而不是取走半个合成结果；配方输出改变时“全部合成”会停止。
- 没有经验、副手/盔甲自动装备、配方书或触屏长按。
