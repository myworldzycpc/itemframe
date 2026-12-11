# 物品栏（Inventory）

`@itemframe/inventory` 是 GUI 中不依赖 DOM 的那一半：容器状态机、指针携带的堆叠，以及决定点击含义的菜单。它了解槽位、容器、光标、物品选择槽和销毁槽。它不知道 `<div>` 是什么——那是 `@itemframe/ui` 的职责。

这样拆分，交互规则才可测试（毫秒级跑完断言，无需浏览器），也让宿主可以用键盘、手柄、脚本或网络消息驱动同一个物品栏。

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
- **光标（Cursor）**——指针携带的堆叠。每个**场景**一个，而不是每个容器一个：它是一个独立的 `Cursor` 实例，任意多个状态和菜单都可以共享它。
- **菜单（Menu）**——在容器和光标之上提供槽位、点击路由和快速移动行为。物品选择槽和销毁槽只存在于这里。
- **结果提供者（Result provider）**——让合成输出变成虚拟物的接缝。

## 光标

用原版的话说，光标就是 `Menu.getCarried()`：一个被菜单层而非容器拥有的携带堆叠。ItemFrame 把它做成了一等对象，这样宿主可以把**同一个**实例传给它保持存活的每个界面。

```ts
import { Cursor } from '@itemframe/inventory';

const cursor = new Cursor({ limits });       // limits 可选
cursor.events.on('change', ({ stack }) => paintHeldItem(stack));

cursor.set(['minecraft:oak_planks', 4]);      // 接受 ItemStackInput
cursor.stack;                                // { id, count }——永远是副本
cursor.empty;                                // false
cursor.take(2);                              // { id: 'minecraft:oak_planks', count: 2 }
cursor.put({ id: 'minecraft:oak_planks', count: 8 }); // 合并；返回溢出量或 null
cursor.clear();                              // 清空光标
```

| 成员 | 含义 |
|---|---|
| `events.on('change', ({ stack }))` | 内容变化后发出；`stack` 是副本 |
| `stack` | 携带的堆叠，或 `null`；永远是副本 |
| `empty` | 没有携带东西时为 `true` |
| `set(value)` | 替换携带的堆叠；给出 `CursorOptions.limits` 时按其夹紧 |
| `take(count = Infinity)` | 移除并返回**实际**移除的量（要得比拥有的多就全部拿走） |
| `put(stack)` | 合并同物品（到堆叠上限，默认 `64`）并返回溢出；不同物品会替换携带的堆叠 |
| `clear()` | `set(null)` |
| `dispose()` / `isDisposed` | 释放事件发射器；之后的调用是空操作 |

`put` 刻意**不**决定被替换的堆叠去哪——那是策略，由调用方（菜单、销毁槽或宿主）决定。

### 共享一个光标

```ts
const cursor = new Cursor();
const player = new InventoryState({ slots: playerSlots, cursor });
const chest = new InventoryState({ slots: chestSlots, cursor });

chest.click('chest.0');          // 拿起一个堆叠
player.held;                     // 同一个堆叠：整个场景只有一个手持物品
```

把 `cursor` 传给 `InventoryState` 就是全部 API；不传的状态会自己创建一个。`state.cursor` 始终可读，`state.held` 委托给它——读取返回副本，写入走一个 `programmatic` 事务，因此正常的 `held:change`/`changed` 事件仍会发出。

原因正是这个设计消除掉的 bug：如果每个容器都拥有携带堆叠，在工作台上打开熔炉覆盖层会让场景拥有**两个**手持堆叠，而把它们都镜像出来的 UI 会画出两个手持物品层。每个场景一个光标让这种情况不可能发生。状态只释放它自己创建的光标，因此共享的光标归注入它的那一方所有。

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

`collectable: false` 标记一个不能被双击**取出**堆叠的槽位；默认是 `true`。预设层的 `screenSlots()` 会把 `result` 和 `output` 角色设为 `false`，因此双击不能收集虚拟合成输出；而代表无限目录的创造模式选择槽也永远不会成为收集来源（从它收集等于凭空造物）。它只影响双击收集扫描——普通点击、快速移动和拖拽仍遵循槽位的其他规则。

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

原版的双击是*收集*：把物品栏中所有匹配的堆叠移入手持堆叠，遵守堆叠上限，直到指针上的堆叠装满。它不是“拿两次”。`click(slot, { doubleClick: true })` 执行收集。`collectable: false` 的槽位（见[角色](#角色)）和虚拟 `result`/`output` 槽位会被跳过，而 `Menu` 的选择槽根本不是物品栏槽位，因此收集扫描无法凭空生成目录物品。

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

### 规则在状态上，还是在菜单上

`InventoryState` 保留这份规则数据，因为不依赖 DOM 的界面和测试会直接驱动状态。在 UI 一侧，快速移动由当前**菜单**拥有：`Menu` 接受一个 `QuickMoveProvider`，`menu.setQuickMove(provider)` 可随时替换它。基于物品栏构建的菜单，其默认提供者会调用 `inventory.quickMove(slotId)`，因此 `setQuickMoveRules` 仍然有效；当界面自带菜单时，那个菜单的提供者就是当前生效的规则。

对共享物品栏的实际影响是：它现在只有**一个光标和一套规则**，而且这套规则属于**当前活动的菜单**。切换界面意味着“让那个界面的菜单成为活动菜单”——而不是“在状态上重新安装规则，然后祈祷其他界面不会读到它”。

`createScreenPreset` 的默认菜单把这一步又推进了一点：它的提供者在一次 Shift 点击期间把**本屏的** `definition.quickMove` 规则安装到物品栏上，结束后恢复之前的规则。因此由 `createSharedInventory` 构建（没有规则）的共享物品栏不需要宿主调用 `setQuickMoveRules` 就能按界面正确路由；只有宿主自有的菜单或直接调用 `inventory.quickMove` 时才需要自行安装规则。

## 菜单：槽位、物品选择槽与销毁槽

菜单是容器和界面之间不依赖 DOM 的一层。原版把 `Menu`（槽位、点击路由、快速移动）和 `Screen`（布局、控件）分开；ItemFrame 过去模糊了这条线——快速移动规则既在状态上，又被界面重新声明一遍。`Menu` 恢复了这种分离：

```ts
import { Menu } from '@itemframe/inventory';

const menu = new Menu({
  slots: [
    { id: 'main.0' },                          // 绑定到物品栏
    { id: 'catalogue.0', kind: 'picker' },     // 假物品，可无限取
    { id: 'destroy', kind: 'destroy' },        // 丢弃光标里的东西
  ],
  inventory,                                   // 只有选择槽的菜单可以省略
  cursor,                                      // 默认使用 inventory.cursor
  pickerItem: (slotId) => catalogue.get(slotId) ?? null,
  quickMove: (slotId) => 0,                    // 默认委托给 inventory.quickMove
});
```

| `MenuOptions` 字段 | 含义 |
|---|---|
| `slots` | `MenuSlot[]`：`{ id, kind?, role?, readOnly? }`，按界面顺序 |
| `inventory` | 绑定槽位背后的容器状态；只有目录的菜单可以省略 |
| `cursor` | 共享的携带堆叠；默认 `inventory.cursor`，否则新建 |
| `pickerItem` | `(slotId) => ItemStack \| null`，每次访问都读取，因此宿主可以重新过滤而不重建菜单 |
| `quickMove` | 初始 `QuickMoveProvider`；默认委托给 `inventory.quickMove` |
| `pickerStackSize` | 选择槽一次交出的最大堆叠；默认 `64` |

`MenuSlot.kind` 是 `'slot'`（默认）、`'picker'` 或 `'destroy'`：

- **`slot`** 委托给 `inventory.click(slotId, { button, doubleClick })`。
- **`picker`** 显示 `pickerItem(slotId)` 并无限交出它的副本。目录永远不会被消耗。
- **`destroy`** 什么都不显示；点击时会丢弃携带的堆叠。

`menu.get(slotId)` 返回槽位当前显示的东西（容器堆叠或选择槽物品），`menu.slot(slotId)` 返回它的元数据，`menu.describe(slotId)` 返回供工具提示使用的 `{ stack, description? }`。销毁槽会描述自己（`'destroy'`，由 UI 本地化），因此它的工具提示可以在携带物品时保持可见。

### 选择槽点击矩阵

点击 `picker` 槽位实现原版创造模式的鼠标规则：

| 携带的光标 | 输入 | 结果 |
|---|---|---|
| 空 | 左键 / 右键 | 取一个 |
| 空 | 中键 | 取一整堆（`pickerStackSize`） |
| 空 | Shift + 左键 | 取一整堆，不做路由（对选择槽调用 `quickMove`） |
| 相同物品 | 左键 | 光标加一个（上限 `pickerStackSize`） |
| 相同物品 | 右键 | 从光标销毁一个 |
| 不同物品 | 左键 | 销毁整个光标堆叠 |
| 不同物品 | 右键 | 从光标销毁一个 |
| 任意 | 在槽位上按数字键 `1`–`9` | 把该快捷栏槽位设为选择槽物品的一整堆 |

`menu.pick(slotId, count)` 直接取 `count` 个物品，`menu.swapWithHotbar(slotId, index)` 处理数字键的情况（选择槽和绑定槽都适用）。

### 销毁、丢弃与拖拽

| 方法 | 含义 |
|---|---|
| `click('destroy')` | `cursor.clear()`；没有携带东西时是空操作 |
| `destroyCursor()` | 丢弃携带的堆叠（没有悬停时按 Q） |
| `dropSlot(slotId, all)` | 从槽位丢弃（在其上按 Q） |
| `dropCursor(all)` | 从光标丢弃一个 / 全部 |
| `beginDrag(button)` / `dragOver(slotId)` / `endDrag()` | 转发给容器；`dragOver` 忽略非绑定槽位 |

拖拽透传刻意很薄：拖拽永远不会在选择槽或销毁槽上开始，因为没有可以绘制进去的目标。

### 动作事件

`menu.events.on('action', (action) => ...)` 报告每个用户动作：

```ts
type MenuAction = {
  kind: 'click' | 'quick-move' | 'pick' | 'destroy' | 'drop' | 'swap-hotbar';
  slotId?: string;
  itemId?: string;
  count?: number;
};
```

这是音效和分析的接缝：槽位变化事件不说明*玩家做了什么*，动作事件说明。`SlotBinding` 把它们转发给 `onInteraction`，创造模式物品栏这类预设则用它们报告拾取。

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
state.events.on('held:change', ({ held, previous, reason }) => {});
state.events.on('changed', ({ reason }) => {});
state.events.on('result:taken', ({ slotId, stack }) => {});

state.cursor.events.on('change', ({ stack }) => {});
menu.events.on('action', ({ kind, slotId, itemId, count }) => {});
```

每个公开操作恰好发出一个 `changed`，每个被修改的槽位发出一个 `slot:change`。按槽位的事件先于 `changed` 触发，因此如果监听器愿意，它可以忽略细粒度事件、直接全量重绘。共享光标会为每次写入发出自己的 `change`，包括通过 `state.held = ...` 以及通过另一个状态执行的写入。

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

快照就是普通 JSON：可以安全地放进 `localStorage`、存档文件或测试夹具。`restore` 会发出与手动编辑相同的事件，因此 UI 保持同步。因为 `held` 现在位于光标上，共享同一光标的两个状态会快照到同一个携带堆叠。

## 释放

```ts
state.dispose();
menu.dispose();
cursor.dispose();   // 仅当场景拥有它
```

`state.dispose()` 丢弃事件发射器并拒绝之后的修改；只有状态自己创建光标时才释放它（共享光标归场景所有）。`menu.dispose()` 只丢弃菜单的发射器——它既不拥有容器，也不拥有光标。之后再使用已释放的 `InventoryState` 会抛异常，而不是静默无操作——这把生命周期 bug 变成可见的 bug；光标和菜单则只是停止发事件。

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
