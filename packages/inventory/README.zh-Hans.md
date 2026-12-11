# @itemframe/inventory

[English](README.md)

ItemFrame 的不依赖 DOM 的物品栏状态：槽位、容器、携带的堆叠以及原版点击语义。零运行时依赖（只有 `@itemframe/core`），没有 DOM API，没有定时器——它可在浏览器、worker、Node 和测试中运行。

两个可以分开使用的部分：`InventoryState`（点击矩阵、快速移动、拖拽、丢弃、快照和事件）与 `Menu`（原版交互层：绑定槽位、选择槽、销毁槽，以及可变的快速移动）。携带的堆叠是一个独立的 `Cursor`，因此一个手持物品可以服务场景里的每个菜单。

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

## 光标（Cursor）

`Cursor` 是玩家携带的堆叠。它可以注入，因此多个状态——多个界面——可以共享一个手持物品：

```ts
import { Cursor, InventoryState } from '@itemframe/inventory';

const cursor = new Cursor({ limits });
const player = new InventoryState({ slots: playerSlots, cursor });
const chest = new InventoryState({ slots: chestSlots, cursor });

cursor.events.on('change', ({ stack }) => paintHeldItem(stack));
cursor.set(['minecraft:oak_planks', 4]);
cursor.take(2);          // 实际移除的数量
cursor.put(stackOfPlanks); // 合并并返回溢出
cursor.clear();
```

`state.held` 读写 `state.cursor`；只有状态自己创建光标时，`state.dispose()` 才释放它。每个场景一个光标，正是防止熔炉覆盖层产生第二个手持物品的原因。

## 菜单（Menu）

`Menu` 是容器和界面之间不依赖 DOM 的交互层：

```ts
import { Menu } from '@itemframe/inventory';

const menu = new Menu({
  slots: [
    { id: 'main.0' },
    { id: 'catalogue.0', kind: 'picker' },  // 假物品，可无限取
    { id: 'destroy', kind: 'destroy' },     // 丢弃光标里的东西
  ],
  inventory,
  cursor,                                    // 默认 inventory.cursor
  pickerItem: (slotId) => catalogue.get(slotId) ?? null,
  quickMove: (slotId) => 0,                  // 默认 inventory.quickMove
});

menu.click('catalogue.0', { button: 'left' });  // 把一个物品放到光标上
menu.events.on('action', ({ kind, slotId }) => playSound(kind));
menu.setQuickMove((slotId) => inventory.quickMove(slotId));
```

槽位有三种：`'slot'`（委托给容器）、`'picker'`（原版创造规则：左/右键取一个，中键或 Shift 取一整堆，同物品加一个，不同物品销毁；数字键把物品放进快捷栏槽位）和 `'destroy'`。`menu.describe(slotId)` 返回工具提示所需的堆叠和描述，销毁槽会描述自己，因此携带物品时它的工具提示仍然可见。

快速移动位于菜单而不是容器上：当前界面的菜单拥有规则，`setQuickMove` 可以替换它（创造界面的策略取决于活动标签页）。`InventoryState.setQuickMoveRules` 仍为直接驱动状态的界面保留；菜单的默认提供者会委托给它。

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
- 快速移动、快捷栏和副手路由是配置，从不硬编码：第一条 `sources` 包含该槽位的 `quickMove` 规则胜出，目标按顺序填充，未满堆叠先于空槽位。在 UI 一侧，规则由当前 `Menu` 提供，因此可以按界面/标签页替换。
- 虚拟的 `result` 和 `output` 槽位从 `resultProvider.get()` 读取；取走一个会调用 `resultProvider.consume()`，shift 点击会在整个结果都放得下时反复合成。
- 每次公开修改最多发出一个 `changed` 事件，加上每个最终内容不同的槽位一个 `slot:change`（无操作不发事件）。
- `readOnly` 只阻止插入。对既不能被取空的槽位用 `canTake`；每次交互都会遵守 `canPlace` 和槽位级 `maxStack`。读取（`get`、`held`、`snapshot`、`findSlots`）返回副本。
- `collectable: false` 只把槽位排除在双击收集扫描之外（默认 `true`）。`screenSlots()` 会对 `result`/`output` 设为 false，因此双击永远不会取走虚拟合成输出；普通点击、快速移动和拖拽仍遵循它们各自的规则。
- 右键输出槽位是空操作，而不是取走半个合成结果；配方输出改变时“全部合成”会停止。
- 没有经验、副手/盔甲自动装备、配方书或触屏长按。
