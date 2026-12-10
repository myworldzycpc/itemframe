# 物品栏（Inventory）

`@itemframe/inventory` 是一个不依赖 DOM 的状态机，复刻原版物品栏。它了解槽位、容器、指针上的堆叠以及点击矩阵。它不知道 `<div>` 是什么——那是 `@itemframe/ui` 的职责。

这样拆分，交互规则才可测试（毫秒级跑 40 多条断言，无需浏览器），也让宿主可以用键盘、手柄、脚本或网络消息驱动同一个物品栏。

## 概念

```ts
import { InventoryState } from '@itemframe/inventory';

const state = new InventoryState({
  slots: [
    { id: 'craft.0', container: 'craft', role: 'input' },
    { id: 'craft.1', container: 'craft', role: 'input' },
    { id: 'craft.result', container: 'craft', role: 'result', readOnly: true },
    { id: 'main.0', container: 'player' },
    { id: 'hotbar.0', container: 'player' },
  ],
  quickMove: [
    { sources: ['main.0', 'hotbar.0'], targets: [['craft.0', 'craft.1']] },
  ],
  items: { 'main.0': ['minecraft:oak_planks', 8] },
});
```

- **槽位（Slot）**——一个 id、一个容器、可选的角色，以及可选谓词。
- **容器（Container）**——一组命名的槽位，用于批量操作和路由。
- **手持堆叠（Held stack）**——指针携带的东西。每个物品栏恰好一个，和游戏一样。
- **结果提供者（Result provider）**——让合成输出变成虚拟物的接缝。

## 角色

| 角色 | 含义 | 默认行为 |
|---|---|---|
| `normal` | 普通槽位 | 接受任何物品 |
| `input` | 熔炉/合成输入 | 接受任何物品 |
| `fuel` | 熔炉燃料 | 接受任何物品，受 `canPlace` 限制 |
| `output` | 只接收机器输出的槽位 | 实际上为 `readOnly` |
| `result` | 由配方提供者支撑的虚拟输出 | 不可写入，`quickMove` 会合成 |
| `armor` | 盔甲槽位 | `canPlace` 取自物品的装备槽 |
| `offhand` | 副手槽位 | 接受任何物品 |

`readOnly: true` 拒绝插入，但仍允许取出。结果槽位既是 `readOnly`，又由提供者支撑。

## 点击矩阵

`click(slotId, modifiers)` 实现原版规则。下表就是规范；测试断言每一行。

| 手持 | 目标 | 左键 | 右键 |
|---|---|---|---|
| 空 | 空 | 无操作 | 无操作 |
| 空 | 堆叠 | 全部拿起 | 拿起 `ceil(n/2)` |
| 堆叠 | 空 | 全部放置 | 放置一个 |
| 相同物品 | 堆叠 | 尽可能合并 | 合并一个 |
| 相同物品 | 已满堆叠 | 无操作 | 无操作 |
| 不同物品 | 堆叠 | 交换 | 无操作 |

其他意图：

| 方法 | 原版等价操作 |
|---|---|
| `quickMove(slotId)` | Shift + 点击 |
| `swapWithHotbar(slotId, 0..8)` | 在槽位上按 1–9 |
| `swapOffhand(slotId)` | 在槽位上按 F |
| `drop(slotId, all)` | 在槽位上按 Q / Ctrl+Q |
| `dropHeld(all)` | 没有悬停时按 Q / Ctrl+Q |
| `beginDrag` / `dragOver` / `endDrag` | 按下并跨槽位拖动 |
| 双击 | 从物品栏收集匹配的堆叠 |

### 双击

原版的双击是*收集*：把物品栏中所有匹配的堆叠移入手持堆叠，遵守堆叠上限，直到指针上的堆叠装满。它不是“拿两次”。`click(slot, { doubleClick: true })` 执行收集。

### 拖拽

`beginDrag('left')`，然后每经过一个槽位调用 `dragOver(slot)`，最后 `endDrag()`，结果为每个槽位分配一个物品。`beginDrag('right')` 把手持堆叠均匀分到经过的槽位上，余数给最早的槽位——这是原版规则，而不是“每槽一个”。

即使指针离开界面，也必须结束（或取消）拖拽；UI 绑定会在 `pointerup` 和卸载时执行。

## 快速移动

快速移动路由是按界面配置的数据：

```ts
const quickMove = [
  { sources: MAIN_SLOT_IDS,  targets: [CRAFT_SLOTS, HOTBAR_SLOT_IDS] },
  { sources: HOTBAR_SLOT_IDS, targets: [CRAFT_SLOTS, MAIN_SLOT_IDS] },
  { sources: [...CRAFT_SLOTS, 'craft.result'], targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
];
```

第一条匹配的规则胜出。在一条规则内，目标按顺序尝试，每个目标列表按自己的顺序填充——第一遍合并进同物品的未满堆叠，第二遍填充空槽位。这正是游戏的做法，也是为什么 Shift 点击一组木板到工作台时，会从左到右填满网格而不是散落。

对于**结果**槽位，`quickMove` 会在整个结果仍放得下且材料还有剩余时反复合成，然后停止。返回的数量就是实际合成的次数。

### 替换规则

`state.quickMoveRules` 是当前规则的 getter，`state.setQuickMoveRules(rules)` 替换它们。这正是让同一个物品栏服务多个容器界面的关键：工作台和熔炉覆盖层共享的玩家物品栏只有一套堆叠，但必须按当前打开的容器决定 Shift 点击去向。

```ts
state.setQuickMoveRules(preset.quickMoveRules);   // 激活该界面时
```

规则会被复制并冻结，每个来源/目标槽位都必须已存在于该状态中（否则抛出 `ItemFrameError`，code 为 `inventory/unknown-slot`）。这个方法刻意不发出任何事件：路由不是槽位状态，因此绑定层不会重绘。`@itemframe/presets` 把每个模型的规则暴露为 `preset.quickMoveRules`，并用 `createSharedInventory` 构建共享状态（见 [presets.md](presets.md#在多个界面间共享一个物品栏)）。

## 结果提供者

合成输出不存储在任何地方；它是计算出来的。这样接上：

```ts
const state = new InventoryState({
  slots,
  resultProvider: {
    get(slotId) {
      return slotId === 'craft.result' ? currentMatch() : null;
    },
    consume(slotId) {
      // one item from each non-empty grid slot
    },
  },
});
```

`@itemframe/presets` 为工作台（配方）和熔炉（熔炼）提供提供者。因为提供者是一个接口，`inventory` 永远不必依赖 `recipes`。`state.setResultProvider(provider | undefined)` 可以在活动状态上替换提供者——这正是容器界面借用共享物品栏时使用的接缝——当前提供者可以通过 `state.resultProvider` 读取。

## 事件

```ts
state.events.on('slot:change', ({ slotId, stack, previous, reason }) => {});
state.events.on('held:change', ({ held, previous }) => {});
state.events.on('changed', ({ reason }) => {});
state.events.on('result:taken', ({ slotId, stack }) => {});
```

每个公开操作恰好发出一个 `changed`，每个被修改的槽位发出一个 `slot:change`。按槽位的事件先于 `changed` 触发，因此如果监听器愿意，它可以忽略细粒度事件、直接全量重绘。

## 数量与上限

`StackLimitResolver`（core）叠加四个来源，优先级从高到低：

1. 堆叠组件上的 `minecraft:max_stack_size`；
2. 按 id 的显式上限（来自包的 `index/stack-limits.json`）；
3. 模式规则（供没有物品数据的宿主使用）；
4. 默认值 64。

槽位级的 `maxStack` 对该槽位覆盖一切。

## 持久化

```ts
const snapshot = state.snapshot();  // { slots: {...}, held: { id, count } | null }
state.restore(snapshot);
```

快照就是普通 JSON：可以安全地放进 `localStorage`、存档文件或测试夹具。`restore` 会发出与手动编辑相同的事件，因此 UI 保持同步。

## 释放

```ts
state.dispose();
```

释放事件发射器、清空槽位并丢弃手持堆叠。之后再使用该实例会抛异常，而不是静默无操作——这把生命周期 bug 变成可见的 bug。

## 测试你自己的界面

状态机是纯逻辑，所以测试无需浏览器就能断言整套交互：

```ts
state.set('main.0', ['minecraft:oak_planks', 4]);
state.click('main.0');
state.click('craft.0');
state.click('craft.0', { button: 'right' });
assert.deepEqual(state.get('craft.0'), { id: 'minecraft:oak_planks', count: 1 });
assert.deepEqual(state.held, { id: 'minecraft:oak_planks', count: 3 });
```
