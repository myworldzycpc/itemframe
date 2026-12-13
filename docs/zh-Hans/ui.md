# GUI 系统

`@itemframe/ui` 把 `ScreenDefinition` 渲染成 DOM，把指针和键盘输入绑定到 `Menu`（简单界面也可以直接绑定 `InventoryState`），并拥有界面之上所有浮动内容：光标镜像、工具提示、按住触发的 **Ponder** 提示，以及分步 **引导（instruction）** 对话框。它自己既不渲染物品图标也不读取资源包——这些通过一个小型 `UiEnvironment` 注入——因此同一个界面可以跑在 Canvas、CSS 3D、静态图片或测试替身上。

分层方式与原版一致：`@itemframe/inventory` 的 `Menu` 决定点击*意味着什么*（包括物品选择槽和销毁槽），这个包决定它*看起来怎样*。槽位是控件，不是物品栏访问器；浮动层是 document 级单例，而不是每个绑定各一份。

界面即数据；`ScreenDefinition` 的词汇表和原版界面见 [presets.md](presets.md)。本页讲组合与交互：多个界面共用一套缩放、槽位控件、进度挂件、共享浮动层、字体、Ponder/引导/模态框挂件、界面文案本地化，以及每个视觉取值都要经过的 CSS 契约。

## UiEnvironment

每个字段都有安全的默认值，因此 `new ScreenView({ definition })` 只凭一个 `document` 就能工作。

| 字段 | 含义 |
|---|---|
| `createIcon` | `IconFactory`，`(stack, { size?, context?, className? }) => IconHandle`；默认是文字占位图标 |
| `resolveImageUrl` | 异步 `textureId => url \| null`，用于 GUI 背景和精灵；默认无背景 |
| `locale` | `translatable` 组件（标题、标签、工具提示）的翻译 |
| `document` | 创建节点所用的 document；默认全局 document |
| `scale` | 基础 GUI 缩放；乘到每个编写像素上，默认 `1` |
| `fonts` | 用于文本切分的 `FontStack`，让每种字体有自己的阴影偏移；默认 `VANILLA_FONT_STACK`（见[字体](#字体)） |
| `onDiagnostic` | `{ code, message } => void`，接收非致命问题（`ui/missing-background`、`ui/background-error`） |

## ScreenView

`ScreenView` 把定义变成 `el`：它的缩放后占位由 CSS 根据 `--if-screen-w` / `--if-screen-h` 和 `--if-scale` 计算，编写尺寸的 176×166 网格在 `gui` 中，每个槽位和挂件都按 GUI 像素定位。它从不修改物品栏状态：`getStack` 在每次 `refresh()` 时读取。

```ts
import { ScreenView } from '@itemframe/ui';
import { craftingTableScreen } from '@itemframe/presets';

const view = new ScreenView({
  definition: craftingTableScreen(),
  environment: { createIcon, resolveImageUrl, locale },
  getStack: (slotId) => inventory.get(slotId),
  scale: 2,                                  // 默认 environment.scale ?? 1
});
document.body.append(view.el);
view.setScale(3);
view.fitTo(container);                       // 返回实际使用的缩放
```

自带槽位控件（物品选择槽、销毁槽）的宿主可以传入工厂；视图会为每个槽位布局调用一次，并在刷新时继续使用返回的控件：

```ts
import { DestroyItemSlotWidget, SlotWidget } from '@itemframe/ui';
import { Menu } from '@itemframe/inventory';

const menu = new Menu({ slots: definition.slots.map((slot) => ({ id: slot.id })), inventory });

const view = new ScreenView({
  definition,
  environment,
  getStack: (slotId) => menu.get(slotId),
  widgetFactory: (slot) =>
    slot.id === 'destroy'
      ? new DestroyItemSlotWidget({ id: slot.id, x: slot.x, y: slot.y, environment })
      : new SlotWidget({ id: slot.id, x: slot.x, y: slot.y, environment }),
  tooltipFor: (slot) => () => menu.describe(slot.id),
});
```

| 成员 | 含义 |
|---|---|
| `el` / `gui` | 外层元素，尺寸由 CSS 计算为 `calc(--if-screen-w × --if-scale)` × `calc(--if-screen-h × --if-scale)`；以及编写尺寸的 `--if-screen-w × --if-screen-h` 层，由 `--if-scale` 变换 |
| `definition` | 构建此视图所用的定义 |
| `slotElements` / `widgetElements` | `Map<id, HTMLElement>`，供宿主管理自绘 UI |
| `currentScale` | 当前有效缩放 |
| `setScale(scale)` | 调整尺寸；忽略非有限/非正值，保留图标 |
| `fitTo(container, maxScale = 4)` | 两个方向都适配，夹紧到 `0.5 … maxScale`；容器宽度为 0 时返回当前缩放 |
| `refresh()` | 从 `getStack` 重新读取每个槽位 |
| `setStack(id, stack)` / `setHighlight(id \| null)` | 绘制单个槽位 / 悬停高亮 |
| `setDisplayStack(id, stack, { ghost? })` | 覆盖绘制而不改动槽位内容（`null` 清除）；`ghost: true` 带上红色 `.if-ghost` 覆盖——配方书虚影用的就是它 |
| `clearDisplayStacks()` | 清除整个视图的显示覆盖 |
| `widgetFor(slotId)` | 某个槽位 id 对应的 `SlotWidget`（未知 id 返回 `undefined`） |
| `slotFromEvent(event)` | 事件目标下的槽位 id |
| `placement(id)` / `widget(id)` | 编写好的槽位元数据 / 挂件元素 |
| `setProgress(id, value)` / `progress(id)` | 见下文 |
| `setIconFactory(factory)` | 切换图标后端而不重建 DOM |
| `dispose()` | 移除 `el` 并释放每个图标 |

`SlotWidget` 把**显示**与库存分开：`setStack` 是真实堆叠，`setDisplayStack(stack, { ghost })` / `clearDisplayStack()` 覆盖绘制内容（覆盖会跨过 `refresh()` 与 `setStack` 保留，绑定的重绘不会抹掉虚影）。`displayStack`/`isGhost` 读取当前状态；虚影会加上 `is-ghost`（`if-ghost`）与 `data-ghost="true"`，由样式表用 `::after` 画红+白水洗，且不拦截点击。

`ScreenViewOptions` 为 `{ definition, environment?, getStack?, scale?, widgetFactory?, tooltipFor? }`。`widgetFactory` 必须返回 `SlotWidget`（或其子类）；`tooltipFor` 是交给默认控件的工具提示提供者，因此没有 `SlotBinding` 的宿主仍可以把 `view.widgetFor(id)?.tooltip()` 注册到自己的管理器上。

设置了 `ScreenDefinition.title` 时，`ScreenView` 会在面板上方自动绘制窗口标题。把 `titleHidden` 设为 `true` 可以跳过这个标题：原版把站点名作为 label 挂件画在 GUI **内部**（网格上方的“Crafting”/“合成”），因此声明了该 label 的定义不能让 `ScreenView` 再画一次名字——这正是“合成”曾经在屏幕上出现两次的原因。所有内置界面都因这个原因设置了 `titleHidden`，同时保留 `title` 用于无障碍名称和自绘标题栏的宿主。

### 进度挂件（progress）

`progress` 挂件是一条裁剪精灵进度条——内置使用者是熔炉火焰和烹饪箭头。原版是**裁剪**这些精灵而不是拉伸它们，因此编写的框始终保持原尺寸，只有可见的那一片在变：样式表对整张精灵应用 `clip-path: inset(...)`。填充量仍然是 CSS 变量，而不是 JS 写入的 width/height：`setProgress` 写入 `--if-progress`（`0…1`，无单位），挂件带有 `data-direction`。`right` 从右侧裁掉精灵（`inset(0 calc((1 - progress) * 100%) 0 0)`）；`up` 从底部向上显露（`inset(calc((1 - progress) * 100%) 0 0 0)`），这正是熔炉火焰燃烧的方向。因为裁剪从不旋转或缩放位图，火焰不会再飘出它的框，箭头也不会看起来被拉伸。自行驱动变量的宿主仍可以在挂件元素上设置 `--if-progress`（`0…1`），样式表规则会消费它。

```ts
import type { ScreenDefinition } from '@itemframe/ui';

const definition: ScreenDefinition = {
  id: 'mymod:kiln',
  size: [176, 166],
  slots: [],
  widgets: [
    { type: 'progress', id: 'kiln.lit', x: 56, y: 36, width: 14, height: 14,
      texture: 'minecraft:gui/sprites/container/furnace/lit_progress', direction: 'up' },
    { type: 'progress', id: 'kiln.cook', x: 79, y: 34, width: 24, height: 16,
      texture: 'minecraft:gui/sprites/container/furnace/burn_progress', direction: 'right' },
  ],
};

const view = new ScreenView({ definition, environment });
view.setProgress('kiln.lit', 0.5);   // 火焰精灵的下半部分可见
view.progress('kiln.cook');          // 0（初始值；未知 id 返回 null）
```

| 字段 | 含义 |
|---|---|
| `id` | `setProgress` / `progress` / `widget` 查找用 |
| `x`、`y`、`width`、`height` | 编写的框；精灵按这个尺寸绘制并被裁剪 |
| `texture` | 通过 `resolveImageUrl` 解析的精灵 id；缺失时产生 `ui/missing-background` |
| `direction` | 写入 `data-direction`：`'up'` 从底部显露精灵（下方 `progress × height` 的部分）；`'right'` 从左侧显露（左侧 `progress × width`） |

`setProgress(id, value)` 会夹紧：`value` 被强制到 `0…1`，非有限值变为 `0`，因此帧间隔一次跳过多个 tick 的宿主会显示满/空，而不是弹回上一次的界内值。未知 id 是无操作。精灵纹理加载完成后会重新应用这个值，因此第一帧里设置的进度不会丢失。`progress(id)` 返回保存的比例，未知 id 返回 `null`。`createFurnacePreset` 在每次 `tick` 时用 `burnTime / burnTotal` 驱动 `furnace.lit`、用 `cookProgress / cookTotal` 驱动 `furnace.cook`。

## 槽位控件

槽位首先是一个控件，其次才是物品栏。创造模式目录和销毁槽根本不由容器状态支撑，却必须看起来、行为上都像槽位（悬停高亮、工具提示、点击）。因此 `SlotWidget` 拥有表现和工具提示，而不依赖 DOM 的 `Menu` 决定点击的含义。

```ts
import { SlotWidget, ItemPickerSlotWidget, DestroyItemSlotWidget } from '@itemframe/ui';

const slot = new SlotWidget({
  id: 'main.0',
  x: 8,
  y: 8,
  environment,
  tooltip: () => ({ stack: inventory.get('main.0') }),   // 每次悬停都重新读取
});
slot.setStack(inventory.get('main.0'));
slot.setHighlight(true);
slot.el.dataset.slot;            // 'main.0'
slot.tooltip();                  // SlotTooltip | null
```

| 成员 | 含义 |
|---|---|
| `options.id`、`x`、`y` | 槽位 id（成为 `data-slot`）和编写的 GUI 坐标 |
| `options.size` | 图标框的 GUI 像素尺寸，默认 `16` |
| `options.environment` | `UiEnvironment`（真正绘制图标需要图标工厂） |
| `options.tooltip` | `() => SlotTooltip \| null`，每次悬停都读取 |
| `options.ponderable` | `() => boolean`，悬停和按下按键时读取；默认 `true`（槽位独立于物品注册表选择*加入*可思索状态） |
| `el` | 定位好的元素：图标、数量标签、悬停高亮、`role="button"` |
| `setStack(stack)` / `setHighlight(on)` | 重绘图标与数量 / 悬停 |
| `setTooltip(provider)` | 替换工具提示提供者 |
| `tooltip()` | 当前工具提示（回退到显示的堆叠） |
| `ponderable()` / `setPonderable(provider)` | 读取 / 替换可思索谓词（例如在预览槽位上关闭思索） |
| `setIconFactory(factory)` | 切换图标后端而不重建槽位 |
| `dispose()` | 停止绘制并移除元素 |

子类 `ItemPickerSlotWidget` 增加 `setItem(stack)` / `getItemId()` 用于目录（“假物品”）；`DestroyItemSlotWidget` 渲染一个空槽位，其工具提示是销毁说明。两者都没有点击处理器：界面把指针事件交给它的菜单，语义就在那里。

空槽位初始使用轻量占位图标（物品 id 的首字母，或宿主工厂对 `null` 返回的内容）。第一次拿到真实堆叠时，它会换成由宿主 `createIcon` 工厂基于该堆叠构建的图标；之后的 `setStack` 复用这个图标。这正是回收式滚动网格（创造模式目录）在首次绘制后能显示真实物品图、而不是占位图标的原因。该标记是 `SlotWidget` 内部状态：从不接收堆叠的槽位会保留工厂为 `null` 画出的内容，因此创造模式预设包装了自己的 environment，让销毁槽保持视觉为空。

## 组合多个界面：GuiLayer

原版页面很少只有一个界面：合成页面会把配方书放在工作台旁边。两者必须共享同一个缩放，纹理才能对齐，一个“GUI 缩放”设置就能整体移动。`GuiLayer` 就是这套共享坐标系——若干普通元素按编写的 GUI 像素定位，作为一个整体缩放。

```ts
import { createGuiLayer } from '@itemframe/ui';
import {
  createCraftingTablePreset,
  createFurnacePreset,
  createSharedInventory,
  craftingTableScreen,
  furnaceScreen,
} from '@itemframe/presets';

// 两个界面共用一个物品栏：一个光标，每个预设菜单按自己界面的规则路由 Shift 点击。
const inventory = createSharedInventory([craftingTableScreen(), furnaceScreen('furnace')]);
const layer = createGuiLayer({ width: 352, height: 166, scale: 2 });
const environment = { createIcon, resolveImageUrl, locale };   // 不要设置 scale！

// 放进图层里的界面必须以 scale 1 创建（environment 不带 scale），
// 它们的绑定需要知道外层缩放，才能正确绘制手持物品和工具提示。
const crafting = createCraftingTablePreset({
  inventory,
  environment,
  getScale: () => layer.scale,
  onInteraction: playClickSound,
});
const furnace = createFurnacePreset('furnace', {
  inventory,
  environment,
  getScale: () => layer.scale,
});

layer.add({ el: crafting.view.el, x: 0, y: 0 });
layer.add({ el: furnace.view.el, x: 176, y: 0 });
container.append(layer.el);
layer.fitTo(container);                      // 返回实际使用的缩放
```

| 选项 / 成员 | 含义 |
|---|---|
| `width`、`height` | 编写的 GUI 像素尺寸；至少夹到 1 |
| `scale` | 初始缩放，默认 `1` |
| `parts` | 初始 `{ el, x, y }[]` |
| `document` | 创建元素所用的 document |
| `el` | 外层元素；占位由 CSS 计算为 `calc(var(--if-layer-w) * var(--if-scale))` × `calc(var(--if-layer-h) * var(--if-scale))` |
| `layer` | 内层编写层，`var(--if-layer-w)` × `var(--if-layer-h)`，由 `--if-scale` 变换 |
| `scale`（getter） | 当前统一缩放 |
| `add({ el, x, y })` | 绝对定位；对同一元素再次 add 会移动它 |
| `remove(el)` | 摘掉一个部件，保留图层 |
| `setScale(scale)` | 整体缩放所有部件；非法值被忽略 |
| `setSize(width, height)` | 调整编写组合区域的大小；非法值被忽略 |
| `fitTo(container, maxScale = 4)` | 适配编写的框，夹紧到 `0.25 … maxScale` |
| `dispose()` | 移除外层元素；不释放部件 |

图层在外层元素上写入 `--if-layer-w`、`--if-layer-h` 和 `--if-scale`；样式表据此同时得到缩放后的占位和内层 `transform: scale()`，因此在普通文档流里，图层占据的正是它实际绘制的面积。`setScale` 只更新变量。

`setSize(width, height)` 用于会失去某个部件的组合：在工作台旁打开配方书会加宽图层，关闭后必须在下一次 `fitTo` 之前把编写区域缩回去，剩余界面才会作为整体居中，而不是留在旧占位的偏心位置。它只写 `--if-layer-w` / `--if-layer-h`（后续 `fitTo` 用新尺寸计算适配），不会改动部件的缩放。

三条规则让组合表现得像一个 GUI：

1. **处处是编写像素。** 部件保留 176×166 风格的坐标。图层持有唯一的 `scale()`，添加部件永远不必重算其他部件；外层占位由 CSS 按 `--if-layer-w/h × --if-scale` 计算，因此图层仍然参与普通文档流。
2. **界面以 scale 1 创建。** 在 2× 图层里创建一个 scale 3 的 `ScreenView` 会得到 6×。省略 environment/preset 选项里的 `scale`，交给图层缩放 `view.el`。
3. **把外层缩放告诉绑定层。** 手持物品和工具提示是视口定位的，因此 `SlotBindingOptions.getScale`（由 `ScreenPresetOptions.getScale` 转发）把 `layer.scale` 喂给它们。没有它，它们会停留在视图自己的（1×）缩放，显得很小。

共享物品栏只有一个光标：预设绑定同一个状态，document 级 `CursorLayer` 只镜像一次。快速移动路由跟随当前**界面**：预设的默认 `Menu` 只在一次 Shift 点击期间把本屏的 `definition.quickMove` 规则安装到物品栏上，因此由 `createSharedInventory` 构建（没有规则）的状态无需宿主做任何事就能正确路由。结果提供者仍然按状态保存，宿主在活动容器变化时切换：

```ts
inventory.setResultProvider(furnace.resultProvider);
// 关闭熔炉时：恢复工作台的提供者
inventory.setResultProvider(crafting.resultProvider);
```

直接调用 `inventory.quickMove`、或通过 `options.menu` 传入自定义 `Menu` 的宿主，需要自己为活动界面调用 `inventory.setQuickMoveRules(preset.quickMoveRules)`。

`createSharedInventory`、借用物品栏规则以及 `ScreenPreset.quickMoveRules` / `.resultProvider` 的细节见 [presets.md](presets.md)。

## SlotBinding

`SlotBinding` 是唯一同时了解 DOM 事件和菜单意图的模块，并负责让渲染出的槽位保持同步。

```ts
import { SlotBinding } from '@itemframe/ui';

const binding = new SlotBinding({
  view,
  menu,                          // 首选：槽位、选择槽、销毁槽、快速移动
  getScale: () => layer.scale,   // 可选；默认 view.currentScale
  onInteraction: ({ slotId, kind }) => playClickSound(kind),
});
```

| 选项 | 含义 |
|---|---|
| `view` | 要绑定的界面 |
| `menu` | 定义槽位并拥有点击语义的 `Menu`；优先于 `inventory` |
| `inventory` | 便捷用法：绑定层会在该状态上构建一个“每个定义一个槽位”的普通菜单 |
| `keyboard` | 启用 1–9、F、Q 快捷键；默认 `true` |
| `ponder` | 共享的 `PonderPrompt`；启用悬停提示行和按住思索进度条（见下文 Ponder 一节） |
| `onInteraction` | 每次用户动作后以 `{ slotId?, kind }` 调用（来自 `menu.events.action`） |
| `getScale` | 浮动层使用的有效 GUI 缩放；默认 `() => view.currentScale` |

绑定层不拥有任何浮动层：它把每个槽位元素注册到 document 的 `TooltipManager`（提供者为 `() => menu.describe(slotId)`），用 `menu.cursor` 附到 document 的引用计数 `CursorLayer` 上，并把 `menu.events.on('action')` 转发给 `onInteraction`。释放绑定会注销这些注册——共享浮动层会继续服务其他界面。

| 输入 | 意图 |
|---|---|
| 左键 | `menu.click(slot, { button: 'left' })` |
| 右键 | `menu.click(slot, { button: 'right' })` |
| 中键 | `menu.click(slot, { middle: true })` |
| Shift + 左键 | `menu.quickMove(slot)` |
| 双击（320 ms 内） | `menu.click(slot, { doubleClick: true })` |
| 按下 + 拖动 | `menu.beginDrag` → `dragOver` → `endDrag` |
| 槽位上按 `1`–`9` | `menu.swapWithHotbar(slot, n - 1)` |
| 槽位上按 `F` | `menu.swapOffhand(slot)` |
| `Q` / `Ctrl+Q` | 有悬停槽位时 `menu.dropSlot(slot, all)`，否则 `menu.dropCursor(all)` |
| 在可思索且已注册的物品上按住 `W` | `ponder.start(item.id, slotId)`；松开/离开时 `ponder.stop()` |

键盘处理限定在 `view.el` 获得焦点时，因此一个页面上的两个物品栏不会让 `Q` 产生歧义。`bindSlots(options)` 创建绑定并返回 `{ binding, dispose }`。

传入 `ponder` 后，绑定层拥有按键状态，`TooltipManager` 负责绘制：

1. 悬停槽位时，**只有**在该槽位的 `ponderable()` 为真且物品已注册时才调用 `ponder.lineFor(item.id)`；得到的“按 [W] 开始思索”行通过 `TooltipManager.setPrompt` 作为工具提示的附加行。
2. 在该槽位上按下 `W` 会启动提示（keydown；忽略 `event.repeat`），发出 `start` 并隐藏提示行。
3. 按住期间，`progress` 事件把提示行替换成同一工具提示里的分段进度条（`TooltipManager.setHold`）。工具提示边框通过 `data-accent="true"` 切换到强调色。
4. 完成时只发出 `registry.events.emit('complete', { itemId, slotId? })`；绑定层清除进度条和提示行，由宿主决定后续动作（打开链接、对话框，或什么都不做）。**完成会立即重置进度条**：下一次按住从 0 开始，而不是接着一次不可见的填充。提前松开不会立刻恢复提示行：进度条原地线性衰减并继续发 progress 事件，降到 0 时发出 `drained`——此时才把“按住 [W] 开始思索”恢复回来。**任何槽位变化都会重置手势**：悬停到别的槽位、拿起物品、放回、点击、物品栏变化都会清掉进度条并重新同步提示行，因此半衰减的条不会与恢复的提示行同时出现。离开视图也会重置；Escape 隐藏工具提示。

## 浮动层

手持物品和工具提示位于 GUI 之上，因此它们必须是 document 级单例：否则每个界面一个绑定就会创建一层手持物品。`CursorLayer` 和 `TooltipManager` 拥有这些单例，并对使用者做引用计数。

### 手持物品层（`CursorLayer`）

`CursorLayer` 拥有某个 document 唯一的 `.if-held-layer` 元素，并镜像当前活动的 `Cursor`。`CursorLayer.for(document)` 返回共享实例；`attach(cursor, iconFactory)` 声明使用它（引用计数）并返回一个 disposable：

```ts
import { CursorLayer } from '@itemframe/ui';

const layer = CursorLayer.for(document);
const attachment = layer.attach(menu.cursor, environment.createIcon);

layer.move(event.clientX, event.clientY);
layer.setScale(2);
layer.currentScale;         // 2
layer.visible;              // 携带东西时为 true

attachment.dispose();       // 释放这个绑定的声明
```

| 成员 | 含义 |
|---|---|
| `for(doc)` | 某个 document 的共享层（首次使用时创建） |
| `attach(cursor, factory)` | 镜像 `cursor`；引用计数，因此多个绑定可以共享一个光标；返回 `{ dispose() }` |
| `move(x, y)` | 跟随指针，单位为视口像素 |
| `setScale(scale)` | 匹配光标所属 GUI 的缩放 |
| `currentScale` | 当前缩放 |
| `visible` | 携带东西时为 `true` |
| `dispose()` | 移除元素；下次 `for()` 会创建新层 |

该层 fixed 定位在 `document.body` 上而不是界面里，因此可以跟着指针移动到 GUI 之外；它携带 `if-root` 类，因此能在任何界面根之外继承调色板变量；在 `count > 1` 时于 `if-held-count` 中显示数量（原版会隐藏 `1`）；数量元素是常驻子节点，因此即使宿主没有图标渲染器也能报告携带数量。

位置和缩放都是变量（`--if-held-x`、`--if-held-y`、`--if-held-scale`）：`move()` 和 `setScale()` 只写入它们，由样式表应用 `translate(...) scale(...)`。可见性是 `data-visible` 属性——`data-visible="false"` 由 CSS 规则隐藏，而不是内联 `display: none`。

它消除的 bug 很具体：旧的“每个物品栏一份”实现为每个绑定创建一个层，于是在熔炉覆盖层之上拿起物品会产生两个 `.if-held-layer` 元素——同一个堆叠被画了两遍。现在每个 document 恰好一层，第二个绑定会附到同一个光标上，而不是增加第二个镜像。

### 搜索框

`SearchInput` 是两个预设共用的单行搜索框组件。`<input>` 无法绘制 Minecraft 的分字体阴影（ASCII 1px、Unifont 0.5px），所以组件保留真实输入框负责焦点/光标/选区，把输入文字设为透明，并在其上方用镜像层绘制文字：

```ts
const search = new SearchInput({
  document, fonts: environment.fonts,
  className: presetClass('search'),   // 预设的定位类，加在外层
  x: 25, y: 13, width: 81, height: 14, // 写成 --if-x/y/w/h
  placeholder: '搜索...',
  onInput: (value) => model.setQuery(value),
  onEscape: () => model.setQuery(''),
});
book.append(search.field);
```

- `field` 是要定位的外层（边框、内边距、背景都在它上面）；`el` 是输入框，`value` 读写值，`focus()/blur()/setVisible()` 转发到输入框，`dispose()` 会移除外层与文档级测量节点。
- 每次输入都会重绘镜像（`.if-search-mirror`，为空时带 `.if-search-mirror-placeholder` 变灰），每个字体分段一个 span（`.if-search-run-ascii` / `.if-search-run-unicode`）；阴影宽度由样式表决定，宿主可主题化。
- 横向滚动同步：隐藏的 `.if-search-measure` 节点（按需创建、挂在 `document.body` 上，保证宽度是未缩放的 CSS 像素）测量前缀宽度，再与 `scrollLeft` 对齐。

### 工具提示（`TooltipManager`）

`TooltipManager` 是 `TooltipController` 之上面向控件的一层：每个 document 一个工具提示，每个元素一个注册，并且提供者在每次悬停时重新读取，因此槽位可以不重新注册就改变描述。

```ts
import { TooltipManager } from '@itemframe/ui';

const tooltips = TooltipManager.for(document, locale, environment);
const registration = tooltips.register(slotEl, () => menu.describe('destroy'), {
  scale: () => layer.scale,     // 每次悬停读取，不在注册时缓存
});

tooltips.setScale(2);       // 匹配 GUI 缩放
tooltips.hide();            // 例如按 Escape 时
registration.dispose();     // 注销
```

| 成员 | 含义 |
|---|---|
| `for(document, locale?, environment?)` | 某个 document 的共享实例；首次调用的 `locale`/`environment`（字体）生效，后续调用返回同一个 |
| `register(el, provider, { scale? })` | 悬停/聚焦注册；`scale` 是每次悬停时读取的 `() => number`，让工具提示使用**所属界面**的当前缩放；返回 `{ dispose() }`，因为控件会随标签页切换创建和销毁 |
| `unregister(el)` | 注销一个注册（幂等） |
| `setScale(scale)` | 让工具提示跟随活动 GUI 缩放 |
| `setCarrying(carrying)` | 告知管理器光标上正携带堆叠：物品工具提示隐藏，槽位描述保留 |
| `setPrompt(line \| null)` | 设置悬停槽位唯一由控件贡献的提示行（Ponder 行） |
| `setHold(segments \| null, accent?)` | 绘制分段进度条（并把边框切到强调色）或清除它 |
| `hide()` | 立即隐藏 |
| `dispose()` | 忘掉所有注册，释放控制器和元素 |

注册的提供者返回 `SlotTooltip`（`{ stack, description? }`），据此有两种显示方式：

- **有物品堆叠**：管理器先画物品工具提示，再把控件描述作为灰色提示行追加在下面，因此销毁槽在**玩家携带物品时**仍能解释自己——如果只是普通的按堆叠工具提示，携带的物品会把它盖住。
- **没有物品堆叠**（创造栏标签、配方书按钮、销毁槽本身）：描述就是提示框的**标题**，与其他标题一样是白色，而不是空物品名下的灰行。对应 `TooltipController.showContent(title, lines)`；空标题行会被省略，只有提示行的独立工具提示仍只占一行。描述在 locale 认识时是本地化键；内置销毁描述使用原版的 `inventory.binSlot` 键及其本地化文案（`Destroy Item` / `摧毁物品`）。因为只有一个控制器，悬停第二个槽位会复用同一个元素，而不是叠出第二个工具提示；控件在创建时注册、释放时注销，因此过期元素无法让工具提示继续存在。

缩放在悬停时从注册信息读取，而不是在控件创建时缓存：一个页面上不同缩放的多个界面共享同一个工具提示，关闭放大覆盖层后再悬停槽位不能继续沿用覆盖层的缩放。`SlotBinding` 传入 `{ scale: () => this.scale() }`，它跟随 `SlotBindingOptions.getScale`（放进 `GuiLayer` 的预设就是该图层的缩放）。

注册同时由悬停与**聚焦**驱动，且指针停在控件上时以悬停为准：按下按钮（同时会聚焦）既不能让提示框移动也不能让它消失；点击后焦点移到别处（搜索标签页会聚焦输入框）也保持悬停提示不变。只有**键盘**聚焦（`:focus-visible`）才接管提示框：锚定到元素框、指针离开也不消失、焦点再次移动时隐藏。悬停元素的描述在没有移动鼠标的情况下变化时（“只显示可合成”按钮翻转文案、轮换的配方槽位），调用 `tooltips.refresh()` 原地重读提供者并重绘。

点击后绑定会重读悬停槽位（`afterChange` → `refresh()`）：拿起物品时隐藏物品提示，放回时**无需移动鼠标就恢复提示框和思索行**。

`TooltipController.move` 会把提示框从锚点偏移 12px，并在会超出视口时翻到左/上方，因此鼠标不会被文字盖住。

宿主可以在同一个文档上挂多个界面（合成页 + 各种叠层）并给它们传同一个 `PonderPrompt`，此时绑定共享同一个手势。因此每个绑定会记录自己是否**拥有**当前手势：只有拥有者响应 `progress`/`drained`/`reset`/`complete`，空闲界面不会清掉活动界面刚恢复的提示行；无关的物品栏变化（如后台熔炉持续 tick）只在指针所在槽位的那个界面上重读提示。

Ponder 提示就是这些由控件贡献的附加行之一：`setPrompt` 发布它，`setHold` 把它换成进度条，因此两者都与物品工具提示出现在同一个框里。附加行是控制器内容键的一部分，所以同一堆叠被悬停时提示变化只会重绘一次，不会累积重复行。

## TooltipController

每个 document 一个控制器：单个元素被移动和重填，而不是每个槽位一个工具提示。内容顺序与原版一致：自定义名称或物品名称、可选的 id/数量行、耐久、lore，然后是宿主提供的额外行。id/数量行**默认关闭**（真正的工具提示显示名称，而不是 `minecraft:black_dye`）；传 `showItemId: true` 才会显示。

```ts
import { TooltipController, HoldPonder } from '@itemframe/ui';

const tooltip = new TooltipController({ locale, showItemId: false });

const hold = new HoldPonder(recipeButton, { holdMs: 1000, segments: 40 });
hold.events.on('progress', ({ segments }) => tooltip.setHold(segments));
hold.events.on('complete', () => openExplanation());
hold.events.on('interrupt', () => tooltip.setHold(null));

tooltip.show(stack, { x: event.clientX, y: event.clientY });
tooltip.setScale(2);                 // 匹配 GUI 的缩放
tooltip.setHold(null);               // 清除进度条
tooltip.hide();
```

| 成员 | 含义 |
|---|---|
| `show(stack, { x, y })` | 渲染并定位；对相同内容幂等，因此 `pointermove` 保持廉价 |
| `showContent(title, lines, { x, y })` | 任意组件（搜索结果、思索文字） |
| `move({ x, y })` / `hide()` / `isVisible` | 重新定位 / 隐藏 / 查询可见性 |
| `setScale(scale)` | 缩放整个工具提示；非有限/`<= 0` 变为 `1` |
| `setHold(segments \| null)` | 在内容下方按段绘制格子，或移除进度条 |
| `setAccent(on)` | 把边框切换到 Ponder 强调色（元素上的 `data-accent="true"`） |
| `dispose()` | 移除元素 |

构造选项（`TooltipOptions`）：

| 选项 | 含义 |
|---|---|
| `locale` | 物品名称和 `translatable` 内容的翻译 |
| `fonts` | 工具提示文字的 `FontStack`；默认原版字体对（见[字体](#字体)） |
| `iconFactory` | 设置 `showIcons` 时内联绘制物品图标 |
| `extraLines` | `(stack) => TextComponent[]`，追加到每个工具提示（宿主内容，例如 wiki 注记） |
| `maxWidth` | 最大宽度（CSS 像素），默认 `240` |
| `showIcons` | 以 16 px 内联绘制物品图标 |
| `showItemId` | 在名称下绘制原始 `id` / `id × count` 行；默认 `false` |

`setScale` 存在的原因是原版在 GUI 空间里绘制工具提示：4× 时文字真的会大四倍，而 64 px 槽位图标旁一个固定的 10 px 标签看起来就像 bug。`SlotBinding` 在悬停时按有效缩放调用它。控制器把 `--if-tooltip-x` / `--if-tooltip-y` / `--if-tooltip-scale` 写到 fixed 定位的元素上；`move()` 和 `setScale()` 从不自己写 `left`/`top`/`transform`，因此宿主可以用一条规则平移或缩放工具提示。可见性是 `data-visible`（`"false"` 时隐藏），同样不是内联 `display` 声明。

`setHold` 接收 `HoldPonderSegment[]`——即 `HoldPonder` 报告的 `{ index, filled }` 条目——绘制一行 flex 格子；已填充的段会带上 `if-tooltip-hold-cell-filled` 类，由样式表决定点亮的颜色。它放在工具提示上而不是单独元素，是因为它必须跟随与文字相同的锚点；是否显示由宿主决定。`setAccent(true)` 在工具提示元素上设置 `data-accent="true"`，样式表用 `--if-ponder-accent`（默认 `#b06cff`）绘制边框，因此主题只要声明该变量就能重设 Ponder 状态的颜色。

工具提示和手持层都挂在 `document.body` 上，位于任何界面根之外。因此它们的调色板变量来自 `--if-*` 的 `:root` 副本（以及它们携带的 `if-root` 类），这就是为什么在没有 `.if-screen` 祖先可继承时，工具提示仍然有背景。

## HoldPonder

`HoldPonder` 是 Create 思索覆盖层里的按住手势，被做成可测试的形式：指针在目标上停留一秒，跟踪 40 段进度条的填充；提前松开则衰减。它是底层原语；下文介绍的 `PonderPrompt` 是现成的“悬停 → 按住 → 完成”整合，多数宿主应直接用它，而不是自己接 `HoldPonder`。

```ts
import { HoldPonder } from '@itemframe/ui';

const hold = new HoldPonder(element, { holdMs: 1000, decayMs: 2000, segments: 40 });
hold.events.on('start', ({ segments }) => console.log(segments, 'segments'));
hold.events.on('progress', ({ value, segments }) => {});
hold.events.on('complete', () => {});
hold.events.on('interrupt', ({ value }) => {});

hold.begin();      // 程序化按下（触屏长按、测试）
hold.release();    // 从当前值开始衰减
hold.progress;     // 0..1
hold.segments;     // [{ index: 1, filled: true }, ...]
hold.dispose();
```

| 选项 | 默认值 | 含义 |
|---|---|---|
| `holdMs` | `1000` | 填满进度条需要的停留时间 |
| `decayMs` | `2000` | 松开后排空所需的时间 |
| `segments` | `40` | 报告的段数 |
| `onProgress` | 无 | `progress` 事件的快捷方式 |
| `document` | 全局 | 提供 `requestAnimationFrame`/`performance` 时钟的 document |

事件：`start({ segments })`、`progress({ value, segments })`、每次填满只发一次的 `complete({})`，以及填满前松开时发出的 `interrupt({ value })`。主键 `pointerdown` 开始手势；`pointerup`、`pointerleave` 和 `pointercancel` 结束它。这个类只报告进度而不绘制——把 `segments` 喂给工具提示的 `setHold`，或自己绘制进度条。它不捕获指针，因此同一元素上的点击监听仍然有效（点击 = 执行，按住 = 解释）。完成后循环会继续运行直到进度条排空；`dispose()` 会取消待处理的帧。

## Ponder（`PonderRegistry` + `PonderPrompt`）

Ponder 是 Create 的**工具提示**功能：悬停在已注册场景的物品上会显示“按 [W] 开始思索”，按住 `W` 会在同一个工具提示里填充分段进度条。填满本身**不会**打开窗口——它只发出事件，由宿主决定做什么（打开链接、显示对话框，或什么都不做）。分步说明对话框是另一个功能——见下文 InstructionPlayer。

与游戏一致，提示由两个条件共同控制：

- **槽位**必须可思索（`SlotWidget` 携带 `ponderable` 提供者），因此 wiki 可以让预览槽位即使物品有场景也不提示；
- **物品**必须注册在 `PonderRegistry` 中。

```ts
import { PonderPrompt, PonderRegistry, SlotBinding } from '@itemframe/ui';

const registry = new PonderRegistry();
registry.register('minecraft:chest', { title: 'Chest', /* … */ });  // 场景载荷不透明
registry.events.on('complete', ({ itemId, slotId }) => openScene(itemId, slotId));

const ponder = new PonderPrompt({ registry, keyLabel: 'W', holdMs: 1000, locale });
const binding = new SlotBinding({ view, menu, ponder });
```

### PonderRegistry

| 成员 | 含义 |
|---|---|
| `register(itemId, scene?)` | 注册（或替换）某个物品的不透明场景载荷；返回 `Disposable` |
| `has(itemId)` / `scene(itemId)` | 物品是否可思索 / 已注册的载荷 |
| `clear()` | 丢弃所有注册 |
| `events.on('complete', { itemId, slotId? })` | 唯一的结果：一次按住完成了 |
| `dispose()` | 清空并丢弃事件发射器 |

库从不解释 `PonderSceneData`（类型是 `unknown`）：宿主可以存 URL、JSON 动画或自己的类实例。

### PonderPrompt

`PonderPrompt` 拥有一次“悬停 → 按住 → 完成”的生命周期。绑定层从共享注册表创建一个，并转发输入；提示本身只通过事件说话，因此它从不决定场景如何展示。

| 选项 | 默认值 | 含义 |
|---|---|---|
| `registry` | — | 该提示所服务的 `PonderRegistry`（必需） |
| `keyLabel` | `'W'` | 提示行里显示的按键 |
| `holdMs` | `1000` | 完成所需的按住时长 |
| `segments` | `40` | 进度条格数 |
| `locale` | 无 | 为 “Hold [%s] to ponder” 选择英文/中文回退 |
| `document` | 全局 | 驱动按住的时钟所在的 document |

| 成员 / 事件 | 含义 |
|---|---|
| `lineFor(itemId)` | 提示行的 `TextComponent`，物品未注册时为 `null` |
| `start(itemId, slotId?)` | 开始按住；没有可思索物品或已有按住进行中时返回 `false` |
| `stop()` | 松开（取消；已经填满的进度条会先完成） |
| `active` | 按住期间为 `true` |
| `events` `start` / `progress` / `cancel` | `{ itemId }`、`{ itemId, value, segments }`、`{ itemId }` |
| `dispose()` | 停止按住并丢弃所有监听器 |

`SlotBinding` 的整合见 [SlotBinding](#slotbinding)；简而言之，悬停槽位的 `ponderable()` 和注册表都必须同意，按住 `W` 时提示行变成进度条，工具提示边框通过 `data-accent="true"` 切换到 `--if-ponder-accent`。进度条本身由工具提示控制器绘制，因此不用 `SlotBinding` 的宿主也可以自己接 `lineFor` / `start` / `stop`，并把进度事件喂给 `TooltipController.setHold` / `setAccent`。

## InstructionPlayer

引导（instruction）是**游戏内教程覆盖层**：一个小模态框，逐步播放动画说明，一次一个场景。它不是 Create 的思索 UI，配方书也不再打开它——由宿主显式打开，例如从“这台机器怎么用”的链接。该模块在提交 `c82b046` 之前叫 `ponder.ts`；导出改名为 `Instruction*`，以区分两个功能。

```ts
import { createInstructionScene, instruction } from '@itemframe/ui';

const scene = createInstructionScene({
  id: 'mymod:kiln',
  title: { text: 'Kiln' },
  inputs: [{ id: 'minecraft:iron_ore', count: 1 }],
  output: { id: 'minecraft:iron_ingot', count: 1 },
  station: { id: 'mymod:kiln', count: 1 },
});

const player = instruction(scene, { environment, scale: 2 });
player.events.on('complete', () => openStationScreen());
player.events.on('interrupt', ({ index }) => {});
```

| 导出 / 选项 | 含义 |
|---|---|
| `InstructionScene` | `{ id, title, subtitle?, steps }`；场景是标题加有序的 `InstructionStep` |
| `InstructionStep` | `{ text, items?, duration? }`——文字、可选的物品“演员”、可选的自动推进延迟（tick，50 ms） |
| `InstructionPlayerOptions` | `{ scene, environment?, onClose?, startStep?, scale? }` |
| `InstructionPlayer` | 播放器：`open()`、`next()`、`previous()`、`setStep(index)`、`close()`、`events`、`scene`、`dispose()` |
| `instruction(scene, options?)` | 构建播放器并一步打开 |
| `createInstructionScene({ id, title, inputs, output, station?, extraSteps? })` | 推导标准的“收集 → 在工作站使用 → 得到结果”步骤 |

事件为 `start`（`{ sceneId, stepCount }`）、`step`（`{ sceneId, index, count }`）、`complete`（`{ sceneId }`）和 `interrupt`（`{ sceneId, index }`）。自动推进使用 `step.duration` 个 tick，单步场景和 `prefers-reduced-motion` 下禁用；玩家随时可以用 `<` / `>` / `Done` 按钮。**访问过**最后一步就算完成，即使玩家随后在最后一步点“Done”；更早关闭则算中断，并携带当前步骤索引。`createInstructionScene` 发出 `itemframe.instruction.*` 翻译键（`collect`、`craft`、`result`）并带英文回退。

## 界面文案（i18n）

库自己的字符串不再硬编码：配方书的过滤/翻页/界面装饰文案和 Ponder 提示都来自一张带英文与简体中文回退的小表，按 locale 解析。

```ts
import { UI_TEXT, uiText } from '@itemframe/ui';

uiText(locale, UI_TEXT.ponderHold, ['W']);
// { translate: 'ponder.ui.hold_to_ponder', with: ['W'],
//   fallback: 'Hold [W] to ponder' }   或 zh_* 时为 '按 [W] 开始思索'
```

`UiTextSpec` 是 `{ key, en, zh }`，`UI_TEXT` 包含库自己的键：

| 条目 | 键 | 英文回退 |
|---|---|---|
| `ponderHold` | `ponder.ui.hold_to_ponder` | `Hold [%s] to ponder` |
| `recipeBookFilterOn` / `Off` | `itemframe.recipe_book.filter_on` / `filter_off` | `Showing craftable recipes only` / `Showing every recipe` |
| `recipeBookPrevious` / `Next` | `itemframe.recipe_book.previous_page` / `next_page` | `Previous page` / `Next page` |
| `destroyItem` | `inventory.binSlot`（原版销毁槽键） | `Destroy Item`（中文：`摧毁物品`） |

`uiText(locale, spec, values)` 返回一个 `translate` 组件，携带键、`%s` 替换值和与语言匹配的回退。解析顺序是**先查用户包翻译**，再按语言回退（`zh_*` → 中文，其他 → 英文）。要覆盖某个字符串，只需在包的 lang 文件里定义对应键——无需改代码——或者给自己宿主的文案调用 `uiText` 并传入自己的 `{ key, en, zh }`。Ponder 提示和配方书界面装饰通过 `textElement` / `plainTextOf` 渲染，因此用户包的键会生效；销毁槽的工具提示描述目前直接使用内置回退。

配方书自己的界面装饰还加入 `itemframe.recipe_book.*` 规格（标题、搜索占位符/标签、多配方数量行）以及原版 `gui.recipebook.moreRecipes` 提示，标签页名使用 `itemframe.recipe_book.category.*` 键，因此整个面板都是可翻译的。多配方工具提示是合成显示堆叠上的两行 lore：灰色 `itemframe.recipe_book.recipe_count`（`共 X 个配方`）在上，白色 `gui.recipebook.moreRecipes` 在下；单配方结果两行都不加。

## 模态框（Modal）

`Modal` 是引导场景和任意宿主详情视图背后的居中对话框。每个 document 只跟踪一个模态框，因此打开第二个会关闭第一个，而不是叠加背景；点击背景会关闭它（除非 `dismissable: false`），Escape 总是关闭它，焦点会恢复到之前活动的元素。

```ts
import { Modal } from '@itemframe/ui';

const modal = new Modal({
  title: { text: 'Recipe' },
  content: () => buildRecipePanel(),   // 或直接传元素
  scale: 2,                            // 只缩放面板；背景仍覆盖视口
  dismissable: true,
  onClose: () => {},
});
modal.close();
```

| 选项 | 含义 |
|---|---|
| `title` | 模态框标题栏中的 `TextComponent` |
| `content` | 元素，或构造期间调用的工厂函数 |
| `onClose` | 由 `close()` 调用 |
| `dismissable` | 点击背景关闭；默认 `true` |
| `scale` | 写入 `--if-modal-scale`；样式表对面板应用 `transform: scale()`，默认 `1`；背景始终覆盖视口 |
| `environment` | document 和 locale |

`close()` 是幂等的，并且不依赖全局 `HTMLElement`：焦点通过鸭子类型的 `focus()` 调用恢复，因此在定义了元素但没有 `HTMLElement` 构造函数的 DOM shim（以及测试）里也能关闭模态框。

## 字体

一个 Minecraft 字符串不是由单一字体绘制的。ASCII 走位图字体表，按一个字形像素对应一个 GUI 像素栅格化，因此得到原版固定的 1 像素阴影；位图缺少的一切——CJK、大部分 Unicode——落到 Unifont，它按每个字形像素**半个** GUI 像素栅格化，因此同样一个“字体像素”的阴影偏移只有 `0.5` GUI 像素。整串文字使用一个 CSS `text-shadow` 无法表达这一点。

`FontSpec` + `FontStack` 建模这个选择，文本会按字体切成同字体片段。**JS 层只负责分组**：每个 span 只写 `data-font="ascii"|"unicode"`，字体与阴影偏移由样式表（`itemframe.css`）决定：

```ts
import { VANILLA_FONT_STACK, resolveFont, segmentByFont, type FontStack } from '@itemframe/ui';

const fonts: FontStack = {
  fonts: [
    {
      id: 'ascii',
      family: 'var(--if-font)',
      matches: (codePoint) => codePoint < 0x80,
      shadow: 1,
    },
    // 没有 `matches` 表示“其余全部”：回退字体。
    { id: 'unicode', family: 'var(--if-font-unicode)', shadow: 0.5 },
  ],
};

segmentByFont(fonts, 'TNT矿车');
// [ { font: ascii, text: 'TNT' }, { font: unicode, text: '矿车' } ]
resolveFont(fonts, 0x77ff);  // unicode（'矿'）
```

| 类型 / 导出 | 含义 |
|---|---|
| `FontSpec` | `{ id, family, matches?, shadow?, scale? }`：一个 CSS 字体列表，声明自己负责的码点并拥有它们的阴影偏移（以及可选的字形额外缩放） |
| `FontStack` | `{ fonts, fallback? }`：有序的 spec 列表，第一条匹配胜出；`fallback`（或最后一个 spec）覆盖无人认领的码点 |
| `VANILLA_FONT_STACK` | 默认字体对：位图 ASCII 用 1 px 阴影，Unifont 用 0.5 px |
| `resolveFont(stack, codePoint)` | 渲染某个码点的 spec；栈为空时抛 `RangeError` |
| `segmentByFont(stack, text)` | 有序的 `{ font, text }` 片段；按码点迭代，因此增补平面（astral）字符不会被拆开 |

`UiEnvironment.fonts` 喂给视图拥有的每个渲染器（标题、标签、控件文字），`TextRenderOptions.fonts` 对 `textElement(component, { fonts })` / `textToFragment(component, { fonts })` 做同样的事，`TooltipOptions.fonts` 则用于工具提示。任何地方省略 `fonts` 都会使用 `VANILLA_FONT_STACK`，因此宿主升级后无需配置就能得到分字体阴影。

两个内置字体 id **完全由 CSS 定义**，不写任何内联样式：

```css
.if-text[data-font="ascii"]   { font-family: var(--if-font); text-shadow: 1px 1px var(--if-shadow); }
.if-text[data-font="unicode"] { font-family: var(--if-font-unicode); text-shadow: 0.5px 0.5px var(--if-shadow); }
```

宿主通过 `--if-font`、`--if-font-unicode`、`--if-shadow`（或覆盖规则）换肤；`text-plain` 仍由 CSS 关闭阴影。自定义 `FontStack`（id 不是 `ascii`/`unicode`）保留内联 `font-family`/`text-shadow`/`font-size`，因为这些值是样式表无法知道的运行时对象。每个生成的 span 仍带 `data-font="<id>"`，作为测试和宿主样式的稳定钩子。

## 加载样式表

界面和控件的规则是静态 CSS 文件，而不是运行时拼装的模板字符串：

| 文件 | 内容 |
|---|---|
| `@itemframe/render/style.css`（构建为 `dist/icons.css`） | 图标盒子和 CSS 3D 面；任何渲染图标的页面都需要 |
| `@itemframe/ui/style.css`（构建为 `dist/itemframe.css`） | `@itemframe/ui` 的全部规则：界面、槽位、图层、工具提示、模态框、调色板 |
| `@itemframe/presets/style.css`（构建为 `dist/presets.css`） | 创造模式物品栏与配方书的界面装饰，叠在 UI 样式表之上 |

`import '@itemframe/ui/style.css'`——再加上用于槽位内图标的 `@itemframe/render/style.css`，以及使用面板时的 `@itemframe/presets/style.css`——是打包器路径：每个包的 `exports` 映射都会把 `./style.css` 解析到构建产物。直接使用原生 ESM 的宿主则用 `<link>` 链接同样的文件，因为模块脚本不能 `import` CSS：

```html
<link rel="stylesheet" href="/node_modules/@itemframe/render/dist/icons.css" />
<link rel="stylesheet" href="/node_modules/@itemframe/ui/dist/itemframe.css" />
<link rel="stylesheet" href="/node_modules/@itemframe/presets/dist/presets.css" />
```

自行抓取或内嵌 CSS 文本的宿主用 `injectStylesheet(doc, cssText, key?)` 挂载它：每个 document 只追加一个 `<style data-itemframe-styles="key">`，重复调用无副作用；`removeStylesheet(doc, key?)` 再把它移除（测试、热重载、卸载）。

把 UI 的 CSS 作为真实文件发布带来三个好处：浏览器只缓存一次样式表，而不是反复执行负责拼装它的 JavaScript；CSS 只编写一次，运行时不做任何模板组装；宿主通过普通层叠即可覆盖它，因为规则位于 `@layer itemframe`（见下文）。包本身不导出任何 CSS 文本：文件就是唯一来源。

## 样式契约

静态样式表——`@itemframe/ui/style.css`、图标使用的 `@itemframe/render/style.css`，以及预设的 `@itemframe/presets/style.css`——是视觉规则唯一的所在。凡是页面可以改的东西——位置、尺寸、缩放、背景、可见性——运行时都不写内联*声明*：运行时只写**自定义属性**（只有它知道的取值：编写坐标、解析后的精灵 URL、GUI 缩放、进度比例）以及表示状态的**类 / data 属性**。样式表读取这些值：

| 运行时写入 | 样式表负责 |
|---|---|
| `style.setProperty('--if-x', '8px')` | `left: var(--if-x, 0px)` |
| `style.setProperty('--if-texture', 'url("…")')` | `background-image: var(--if-texture, none)` |
| `element.dataset.visible = 'false'` | `[data-visible="false"] { display: none }` |
| `element.classList.toggle('is-hover', on)` | `.is-hover > … { display: block }` |

样式表位于 `@layer itemframe`，每个类都带固定的 `if-` 前缀。前缀写进了静态选择器，因此它属于包的契约，而不是运行时设置：`getClassPrefix()` 返回常量 `'if-'`（`DEFAULT_CLASS_PREFIX` 和 `cls()` 使用同一个常量），而 `setClassPrefix` 已被移除。需要不同选择器命名空间的宿主必须在构建时后处理 `itemframe.css`。未分层的宿主 CSS 优先于所有分层规则，因此页面可以覆盖任何规则，既不用玩优先级，也不用 `!important`——这就是下面的覆盖方式。

### 变量表

每个运行时会变的值都是自定义属性。核心集合：

| 变量 | 写入方 | 读取为 |
|---|---|---|
| `--if-x`、`--if-y` | `SlotWidget`、`ScreenView` 的挂件、`GuiLayer.add`、预设界面装饰 | 编写像素的 `left`/`top` |
| `--if-w`、`--if-h` | 槽位/挂件/部件代码、预设界面装饰 | 编写宽高；同时也是 `background-size` 的裁剪框 |
| `--if-screen-w`、`--if-screen-h` | `ScreenView` 从 `ScreenDefinition.size` 取得（默认 `176`/`166`） | `.if-screen` 的占位和 `.if-gui` 的框 |
| `--if-scale` | `ScreenView`、`GuiLayer`、`Modal`、创造栏与配方书预设 | 唯一的变换倍率；同时是 `.if-screen`/`.if-layer` 占位计算里的倍率 |
| `--if-texture` | 界面背景、image/progress 挂件、预设界面装饰 | 背景、槽位、标签页或按钮的精灵 URL |
| `--if-texture-size` | `ScreenView` 从 `ScreenDefinition.textureSize` 取得，或从加载后的图片测量；预设默认 `256px 256px` | 裁剪前的源图集尺寸 |
| `--if-progress` | `ScreenView.setProgress` | 进度挂件的可见比例 `0…1`（无单位） |
| `--if-held-x`、`--if-held-y` | `CursorLayer.move` | 携带物品的 fixed 位置（视口像素） |
| `--if-held-scale` | `CursorLayer.setScale` | 携带物品的缩放 |
| `--if-tooltip-x`、`--if-tooltip-y` | `TooltipController.move` | 工具提示的 fixed 位置 |
| `--if-tooltip-scale` | `TooltipController.setScale` | 工具提示缩放 |
| `--if-ponder-accent` | 宿主 / 主题（样式表回退到 `#b06cff`） | Ponder 按住填充期间工具提示的边框色（`data-accent="true"`） |
| `--if-modal-scale` | `Modal` | 面板 `transform: scale()` |
| `--if-layer-w`、`--if-layer-h` | `GuiLayer` | 编写图层尺寸；其占位为 `calc(var(--if-layer-w) * var(--if-scale))` |
| `--if-icon-size` | `SlotWidget`（`options.size`，默认 `16`）和 `@itemframe/render` 的 `IconElement` | 图标框；也用于配方书的占位图标 |

预设样式表还会加入自己的变量：

| 变量 | 写入方 | 读取为 |
|---|---|---|
| `--if-scroller-top` | 创造栏预设 | 滚动条滑块在编写像素上的移动量 |
| `--if-tab-index` | 配方书预设 | 标签页索引 → `top: calc(3px + var(--if-tab-index) * 27px)` |
| `--if-filter-texture`、`--if-filter-texture-highlighted` | 配方书预设 | 仅可合成过滤按钮的图片，普通态和高亮态 |
| `--if-texture-selected` | 创造栏标签页、配方书标签页 | 选中态的精灵变体 |
| `--if-texture-hover`、`--if-texture-disabled`、`--if-texture-highlighted` | 创造栏翻页按钮/滚动条、配方书按钮 | 悬停、禁用和高亮精灵变体 |
| `--if-mini-scale` | 配方书预设 | 备选配方弹窗里 3×3 迷你图标的缩放 |

调色板是另一组变量（`--if-font`、`--if-shadow`、`--if-text`、`--if-text-dim`、`--if-gui-bg`、`--if-gui-border-top`、`--if-gui-border-bottom`、`--if-slot`、`--if-highlight`、`--if-tooltip-bg-1`、`--if-tooltip-bg-2`、`--if-tooltip-border`），同时声明在 `.if-root` 和 `:root` 上：前者让宿主给单个界面换肤，后者覆盖挂在 `document.body` 上的浮动层。

### 覆盖某个界面或预设

每个 `ScreenView` 根节点都带 `.if-root .if-screen .if-preset` 以及 `data-screen="<definition id>"`，因此可以只改一个站点而不影响另一个。运行时写的是自定义属性而不是 `left`/`width`/`background`，所以宿主规则直接在层叠中胜出：

```css
/* 给熔炉界面的槽位一个更大的盒子，并改暖标题色。 */
.if-preset[data-screen="minecraft:furnace"] .if-slot {
  width: 18px;
  height: 18px;
}
.if-preset[data-screen="minecraft:furnace"] .if-title {
  color: #f2d9a0;
}

/* 替换界面背景。运行时把 --if-texture 指向解析后的 URL；这条规则替换声明，
   没有内联 background-image 要对抗。 */
.if-preset[data-screen="minecraft:furnace"] .if-background {
  background-image: url("/packs/my-furnace.png");
}

/* 移动 GuiLayer 里的界面：图层用 --if-x/--if-y 定位，因此覆盖 left/top 不需要 !important。 */
.if-layer-part[data-screen="minecraft:furnace"] {
  left: 180px;
}
```

默认值从祖先继承的变量，在消费它的元素上声明即可覆盖。配方书的过滤器图片就是典型情况（见 [presets-ui.md](presets-ui.md#样式预设)）：预设把 `--if-filter-texture` 写在书根节点上，因此写在按钮本身上的声明会压过继承来的默认值。

```css
.if-preset-recipe-book__filter {
  --if-filter-texture: url("/packs/my-flame.png");
  --if-filter-texture-highlighted: url("/packs/my-flame-hovered.png");
}
```

运行时**写在同一个元素上**的自定义属性属于内联样式，样式表声明无法在不用 `!important` 的情况下压过它；这时改为覆盖规则计算出的属性（用 `width` 而不是 `--if-w`，用 `transform` 而不是 `--if-scale`）。这是层叠规则，不是库的限制：取值仍然只通过变量到达，而视觉决策（用哪个属性、哪个选择器、默认值是什么）仍然留在 CSS 里。

为什么这比旧模型好：当 JS 写 `style.left`、`style.width`、`style.backgroundImage` 时，宿主样式表在考虑优先级之前就已经输了——只有 `!important` 能赢，而它又会压过*所有*规则，包括页面想保留的那些。现在同样的值通过自定义属性传递：页面覆盖一条选择器即可，两个页面可以把同一个界面样式成不同样子，而且不用打补丁或 fork JS。

### 缩放后的占位

缩放后的界面仍然要占据它实际绘制的空间。`.if-screen`（以及 `GuiLayer` 的 `.if-layer`）这样计算外层盒子：

```css
width: calc(var(--if-screen-w, 176px) * var(--if-scale, 1));
height: calc(var(--if-screen-h, 166px) * var(--if-scale, 1));
```

内层 `.if-gui` 保留编写尺寸的框，并以 `transform-origin: 0 0` 应用 `transform: scale(var(--if-scale, 1))`。CSS 变换不会改变元素的布局尺寸，因此没有这段 calc，界面会按 1× 参与布局，缩放一旦大于 1 就会和后面的内容重叠。有了它，预设可以在任意缩放下参与普通文档流：两个界面可以堆叠，界面放在段落后能保持距离，容器也能用普通 CSS 居中。`ScreenView.setScale` 只写 `--if-scale`；几何由样式表推导。

### 状态钩子

状态用类和 data 属性表达，而不是内联样式，因此 CSS 也能表达浏览器更擅长的状态：

| 钩子 | 使用者 |
|---|---|
| `data-visible="true" \| "false"` | 手持层、工具提示、创造栏的网格/主物品栏/搜索/滚动条/标签页、配方书弹窗 |
| `data-accent="true"` | Ponder 按住填充期间的工具提示边框（`--if-ponder-accent`） |
| `aria-selected="true"` | 标签页（选择精灵变体） |
| `data-locked`、`data-enabled`、`data-hovered`、`data-highlight`、`data-border`、`data-frame`、`data-sprite` | 预设界面装饰 |
| `[disabled]`、`:hover`、`:focus-visible` | 原生交互状态 |
| `.is-hover` | 创造栏槽位上的显式悬停钩子 |

隐藏浮动层是由 `data-visible="false"` 触发的样式表规则，而不是控制器写入的 `display: none`。

### 预设样式表

预设沿用同一契约，而不是内联声明。它们的规则全部位于第二张静态文件 `@itemframe/presets/style.css` 中，仍在 `@layer itemframe` 内，每个面板一个 BEM 块（`.if-preset-creative__*`、`.if-preset-recipe-book__*`）。与 render 和 UI 样式表一起导入或链接一次即可；预设本身不再在运行时注入任何东西——不再有 `injectPresetStyles` / `removePresetStyles`、`ensureCreativeStyles` / `ensureRecipeBookStyles`、`creativeCss` / `recipeBookCss` 或 `*_STYLES_KEY` 导出。变量和示例见 [presets-ui.md](presets-ui.md#样式预设)。

### 仍然内联的部分

少数内容级写入刻意没有变量化：文本片段带有内联 `font-family` / `text-shadow`（以及组件要求的 `color`），因为字体栈按码点选择（见[字体](#字体)）；没有宿主 `IconFactory` 时的占位图标会内联设置自身尺寸，`SearchBox` 的配置宽度和 `TabBar` 的换行也是如此。这些是渲染器/内容内部实现，而不是 `ScreenDefinition` 或预设面板定义的界面装饰——后者的位置、尺寸、缩放、精灵和可见性全部来自样式表。还有两处界面级兜底是内联的：`custom` 挂件的元素（内容归宿主所有，因此运行时用 `style.position`/`left`/`top` 定位它），以及界面未声明 `texture` 时绘制的纯灰网格（给它一个纹理，就能通过 `--if-texture` 重设背景）。

## 释放

样式表不属于控件的生命周期：导入或链接的 CSS 文件会一直保留到 document 结束。只有宿主自己通过 `injectStylesheet(doc, cssText, key?)` 挂载的样式表才需要释放——用 `removeStylesheet(doc, key?)` 移除，用于测试、热重载或卸载。

| 对象 | `dispose()` 效果 |
|---|---|
| `ScreenView` | 移除 `el`，释放每个槽位控件/图标 |
| `GuiLayer` | 移除外层 `el`；部件归调用方所有 |
| `SlotBinding` | 移除监听器和工具提示注册，释放它在 `CursorLayer` 上的声明 |
| `CursorLayer` | 移除手持层并丢弃所有光标订阅 |
| `TooltipManager` | 注销所有元素并释放工具提示 |
| `TooltipController` | 移除工具提示元素 |
| `HoldPonder` | 移除指针监听器并取消待处理的帧 |
| `PonderPrompt` | 停止按住、丢弃进度订阅和提示发射器 |
| `PonderRegistry` | 清空所有注册并丢弃 `complete` 发射器 |
| `InstructionPlayer` | 清理定时器、释放图标和模态框 |
| `Modal` | 移除背景、恢复焦点、调用 `onClose` |

## 另见

- [预设界面](presets.md) —— `ScreenDefinition`、原版界面、共享物品栏
- [UI 预设](presets-ui.md) —— 创造模式物品栏与配方书面板
- [物品栏](inventory.md) —— 绑定层驱动的点击矩阵；`Menu`、`Cursor`
