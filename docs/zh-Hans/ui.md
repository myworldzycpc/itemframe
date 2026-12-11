# GUI 系统

`@itemframe/ui` 把 `ScreenDefinition` 渲染成 DOM，把指针和键盘输入绑定到 `Menu`（简单界面也可以直接绑定 `InventoryState`），并拥有界面之上所有浮动内容：光标镜像、工具提示、长按思索手势、对话框和思索场景。它自己既不渲染物品图标也不读取资源包——这些通过一个小型 `UiEnvironment` 注入——因此同一个界面可以跑在 Canvas、CSS 3D、静态图片或测试替身上。

分层方式与原版一致：`@itemframe/inventory` 的 `Menu` 决定点击*意味着什么*（包括物品选择槽和销毁槽），这个包决定它*看起来怎样*。槽位是控件，不是物品栏访问器；浮动层是 document 级单例，而不是每个绑定各一份。

界面即数据；`ScreenDefinition` 的词汇表和原版界面见 [presets.md](presets.md)。本页讲组合与交互：多个界面共用一套缩放、槽位控件、进度挂件、共享浮动层、字体、思索/模态框挂件，以及每个视觉取值都要经过的 CSS 契约。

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
| `widgetFor(slotId)` | 某个槽位 id 对应的 `SlotWidget`（未知 id 返回 `undefined`） |
| `slotFromEvent(event)` | 事件目标下的槽位 id |
| `placement(id)` / `widget(id)` | 编写好的槽位元数据 / 挂件元素 |
| `setProgress(id, value)` / `progress(id)` | 见下文 |
| `setIconFactory(factory)` | 切换图标后端而不重建 DOM |
| `dispose()` | 移除 `el` 并释放每个图标 |

`ScreenViewOptions` 为 `{ definition, environment?, getStack?, scale?, widgetFactory?, tooltipFor? }`。`widgetFactory` 必须返回 `SlotWidget`（或其子类）；`tooltipFor` 是交给默认控件的工具提示提供者，因此没有 `SlotBinding` 的宿主仍可以把 `view.widgetFor(id)?.tooltip()` 注册到自己的管理器上。

### 进度挂件（progress）

`progress` 挂件是一条裁剪精灵进度条——内置使用者是熔炉火焰和烹饪箭头。原版是**裁剪**这些精灵而不是拉伸它们，因此编写的框保持不变，只有可见的那一片在变。填充量是 CSS 变量，而不是 JS 写入的 width/height：`setProgress` 写入 `--if-progress`（`0…1`，无单位），挂件带有 `data-direction`，由样式表计算可见切片——`right` 用 `width: calc(var(--if-progress, 0) * var(--if-w, 16px))`，`up` 用 `height: calc(var(--if-progress, 0) * var(--if-h, 16px))` 并配合 `background-position: 0 100%`。修改编写的 `--if-w`/`--if-h` 仍然会移动这个框；精灵是裁剪，绝不缩放。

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
view.setProgress('kiln.lit', 0.5);   // 半团火焰，锚定在底部
view.progress('kiln.cook');          // 0（初始值；未知 id 返回 null）
```

| 字段 | 含义 |
|---|---|
| `id` | `setProgress` / `progress` / `widget` 查找用 |
| `x`、`y`、`width`、`height` | 编写的框；精灵按这个尺寸绘制 |
| `texture` | 通过 `resolveImageUrl` 解析的精灵 id；缺失时产生 `ui/missing-background` |
| `direction` | 写入 `data-direction`：`'up'` 从底部生长（可见高度为 `--if-progress × height`，锚定底部）；`'right'` 从左侧生长（可见宽度为 `--if-progress × width`） |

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
| `el` | 定位好的元素：图标、数量标签、悬停高亮、`role="button"` |
| `setStack(stack)` / `setHighlight(on)` | 重绘图标与数量 / 悬停 |
| `setTooltip(provider)` | 替换工具提示提供者 |
| `tooltip()` | 当前工具提示（回退到显示的堆叠） |
| `setIconFactory(factory)` | 切换图标后端而不重建槽位 |
| `dispose()` | 停止绘制并移除元素 |

子类 `ItemPickerSlotWidget` 增加 `setItem(stack)` / `getItemId()` 用于目录（“假物品”）；`DestroyItemSlotWidget` 渲染一个空槽位，其工具提示是销毁说明。两者都没有点击处理器：界面把指针事件交给它的菜单，语义就在那里。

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

// 两个界面共用一个物品栏：一个光标，快速移动路由由当前活动菜单拥有。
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
| `fitTo(container, maxScale = 4)` | 适配编写的框，夹紧到 `0.25 … maxScale` |
| `dispose()` | 移除外层元素；不释放部件 |

图层在外层元素上写入 `--if-layer-w`、`--if-layer-h` 和 `--if-scale`；样式表据此同时得到缩放后的占位和内层 `transform: scale()`，因此在普通文档流里，图层占据的正是它实际绘制的面积。`setScale` 只更新变量。

三条规则让组合表现得像一个 GUI：

1. **处处是编写像素。** 部件保留 176×166 风格的坐标。图层持有唯一的 `scale()`，添加部件永远不必重算其他部件；外层占位由 CSS 按 `--if-layer-w/h × --if-scale` 计算，因此图层仍然参与普通文档流。
2. **界面以 scale 1 创建。** 在 2× 图层里创建一个 scale 3 的 `ScreenView` 会得到 6×。省略 environment/preset 选项里的 `scale`，交给图层缩放 `view.el`。
3. **把外层缩放告诉绑定层。** 手持物品和工具提示是视口定位的，因此 `SlotBindingOptions.getScale`（由 `ScreenPresetOptions.getScale` 转发）把 `layer.scale` 喂给它们。没有它，它们会停留在视图自己的（1×）缩放，显得很小。

由于共享物品栏只有一个光标和一套快速移动规则，而规则属于当前活动的菜单，宿主在活动容器变化时切换的是菜单（或按默认委托方式切换状态规则）：

```ts
inventory.setQuickMoveRules(furnace.quickMoveRules);
inventory.setResultProvider(furnace.resultProvider);
// 关闭熔炉时：恢复工作台的规则和提供者
inventory.setQuickMoveRules(crafting.quickMoveRules);
inventory.setResultProvider(crafting.resultProvider);
```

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

键盘处理限定在 `view.el` 获得焦点时，因此一个页面上的两个物品栏不会让 `Q` 产生歧义。`bindSlots(options)` 创建绑定并返回 `{ binding, dispose }`。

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

### 工具提示（`TooltipManager`）

`TooltipManager` 是 `TooltipController` 之上面向控件的一层：每个 document 一个工具提示，每个元素一个注册，并且提供者在每次悬停时重新读取，因此槽位可以不重新注册就改变描述。

```ts
import { TooltipManager } from '@itemframe/ui';

const tooltips = TooltipManager.for(document, locale, fonts);
const registration = tooltips.register(slotEl, () => menu.describe('destroy'));

tooltips.setScale(2);       // 匹配 GUI 缩放
tooltips.hide();            // 例如按 Escape 时
registration.dispose();     // 注销
```

| 成员 | 含义 |
|---|---|
| `for(document, locale?, fonts?)` | 某个 document 的共享实例；首次调用的 `locale`/`fonts` 生效，后续调用返回同一个 |
| `register(el, provider)` | 悬停/聚焦注册；返回 `{ dispose() }`，因为控件会随标签页切换创建和销毁 |
| `unregister(el)` | 注销一个注册（幂等） |
| `setScale(scale)` | 让工具提示跟随活动 GUI 缩放 |
| `hide()` | 立即隐藏 |
| `dispose()` | 忘掉所有注册，释放控制器和元素 |

注册的提供者返回 `SlotTooltip`（`{ stack, description? }`）。管理器先画物品工具提示，再追加控件自己的描述行，因此销毁槽在**玩家携带物品时**仍能解释自己——如果只是普通的按堆叠工具提示，携带的物品会把它盖住。描述在 locale 认识时是本地化键，否则使用内置回退表（`destroy` → 销毁物品）。因为只有一个控制器，悬停第二个槽位会复用同一个元素，而不是叠出第二个工具提示；控件在创建时注册、释放时注销，因此过期元素无法让工具提示继续存在。

## TooltipController

每个 document 一个控制器：单个元素被移动和重填，而不是每个槽位一个工具提示。内容顺序与原版一致：自定义名称或物品名称、id/数量行、耐久、lore，然后是宿主提供的额外行。

```ts
import { TooltipController, HoldPonder } from '@itemframe/ui';

const tooltip = new TooltipController({ locale, extraLines: (stack) => [{ text: stack.id }] });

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
| `show(stack, { x, y })` | 渲染并定位；对同一堆叠幂等，因此 `pointermove` 保持廉价 |
| `showContent(title, lines, { x, y })` | 任意组件（搜索结果、思索文字） |
| `move({ x, y })` / `hide()` / `isVisible` | 重新定位 / 隐藏 / 查询可见性 |
| `setScale(scale)` | 缩放整个工具提示；非有限/`<= 0` 变为 `1` |
| `setHold(segments \| null)` | 在内容下方按段绘制格子，或移除进度条 |
| `dispose()` | 移除元素 |

构造选项（`TooltipOptions`）：

| 选项 | 含义 |
|---|---|
| `locale` | 物品名称和 `translatable` 内容的翻译 |
| `fonts` | 工具提示文字的 `FontStack`；默认原版字体对（见[字体](#字体)） |
| `iconFactory` | 设置 `showIcons` 时内联绘制物品图标 |
| `extraLines` | `(stack) => TextComponent[]`，追加到每个工具提示（例如 id） |
| `maxWidth` | 最大宽度（CSS 像素），默认 `240` |
| `showIcons` | 以 16 px 内联绘制物品图标 |

`setScale` 存在的原因是原版在 GUI 空间里绘制工具提示：4× 时文字真的会大四倍，而 64 px 槽位图标旁一个固定的 10 px 标签看起来就像 bug。`SlotBinding` 在悬停时按有效缩放调用它。控制器把 `--if-tooltip-x` / `--if-tooltip-y` / `--if-tooltip-scale` 写到 fixed 定位的元素上；`move()` 和 `setScale()` 从不自己写 `left`/`top`/`transform`，因此宿主可以用一条规则平移或缩放工具提示。可见性是 `data-visible`（`"false"` 时隐藏），同样不是内联 `display` 声明。

`setHold` 接收 `HoldPonder` 给出的 `HoldPonderSegment[]`（或任意 `{ index, filled }[]`），绘制一行 flex 格子；已填充的段会带上 `filled` 类。它放在工具提示上而不是单独元素，是因为它必须跟随与文字相同的锚点；是否显示由宿主决定。

工具提示和手持层都挂在 `document.body` 上，位于任何界面根之外。因此它们的调色板变量来自 `--if-*` 的 `:root` 副本（以及它们携带的 `if-root` 类），这就是为什么在没有 `.if-screen` 祖先可继承时，工具提示仍然有背景。

## HoldPonder

`HoldPonder` 是 Create 思索覆盖层里的按住手势，被做成可测试的形式：指针在目标上停留一秒，跟踪 40 段进度条的填充；提前松开则衰减。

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

## PonderPlayer

思索是一个小模态框，逐步播放动画解释。场景是数据：标题、可选副标题，以及若干有序步骤（文字、物品“演员”、可选的自动推进延迟）。

```ts
import { createPonderScene, ponder } from '@itemframe/ui';

const scene = createPonderScene({
  id: 'mymod:kiln',
  title: { text: 'Kiln' },
  inputs: [{ id: 'minecraft:iron_ore', count: 1 }],
  output: { id: 'minecraft:iron_ingot', count: 1 },
  station: { id: 'mymod:kiln', count: 1 },
});

const player = ponder(scene, { environment, scale: 2 });
player.events.on('complete', () => openStationScreen());
player.events.on('interrupt', ({ index }) => {});
```

| 选项 | 含义 |
|---|---|
| `scene` | `PonderScene`（`id`、`title`、`subtitle?`、`steps`） |
| `environment` | `UiEnvironment`，用于文字、图标和模态框 |
| `onClose` | 模态框关闭后调用 |
| `startStep` | 起始步骤，默认 `0` |
| `scale` | 缩放对话框面板；背景仍然覆盖整个视口 |

| 方法 / 成员 | 含义 |
|---|---|
| `open()` | 打开模态框（可安全地只调用一次） |
| `next()` / `previous()` | 前进/后退，循环 |
| `setStep(index)` | 跳转，循环夹紧到范围内 |
| `close()` / `dispose()` | 关闭 / 释放定时器、图标和模态框 |
| `scene` | 正在播放的场景 |
| `events` | 下面四个事件的类型化发射器（`PonderEventMap`） |

| 事件 | 载荷 |
|---|---|
| `start` | `{ sceneId, stepCount }` |
| `step` | `{ sceneId, index, count }`，每渲染一步都发出 |
| `complete` | `{ sceneId }`——到达最后一步 |
| `interrupt` | `{ sceneId, index }`——在最后一步之前关闭 |

自动推进使用 `step.duration` 个 tick（50 ms），单步场景和 `prefers-reduced-motion` 下禁用；玩家随时可以用 `<` / `>` / `Done` 按钮。**访问过**最后一步就算完成，即使玩家随后在最后一步点“Done”；更早关闭则算中断，并携带当前步骤索引。`createPonderScene` 构建标准的“收集 → 在工作站使用 → 得到结果”步骤（使用 `itemframe.ponder.*` 翻译键和回退文本）。

## 模态框（Modal）

`Modal` 是思索场景和任意宿主详情视图背后的居中对话框。每个 document 只跟踪一个模态框，因此打开第二个会关闭第一个，而不是叠加背景；点击背景会关闭它（除非 `dismissable: false`），Escape 总是关闭它，焦点会恢复到之前活动的元素。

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

`FontSpec` + `FontStack` 建模这个选择，文本会按字体切成同字体片段，让每段拿到自己的内联阴影：

```ts
import { VANILLA_FONT_STACK, resolveFont, segmentByFont, type FontStack } from '@itemframe/ui';

const fonts: FontStack = {
  fonts: [
    {
      id: 'minecraft',
      family: 'var(--if-font)',
      matches: (codePoint) => codePoint < 0x80,
      shadow: 1,
    },
    // 没有 `matches` 表示“其余全部”：回退字体。
    { id: 'unifont', family: '"Unifont", "Unifont Upper", var(--if-font)', shadow: 0.5 },
  ],
};

segmentByFont(fonts, 'TNT矿车');
// [ { font: minecraft, text: 'TNT' }, { font: unifont, text: '矿车' } ]
resolveFont(fonts, 0x77ff);  // unifont（'矿'）
```

| 类型 / 导出 | 含义 |
|---|---|
| `FontSpec` | `{ id, family, matches?, shadow?, scale? }`：一个 CSS 字体列表，声明自己负责的码点并拥有它们的阴影偏移（以及可选的字形额外缩放） |
| `FontStack` | `{ fonts, fallback? }`：有序的 spec 列表，第一条匹配胜出；`fallback`（或最后一个 spec）覆盖无人认领的码点 |
| `VANILLA_FONT_STACK` | 默认字体对：位图 ASCII 用 1 px 阴影，Unifont 用 0.5 px |
| `resolveFont(stack, codePoint)` | 渲染某个码点的 spec；栈为空时抛 `RangeError` |
| `segmentByFont(stack, text)` | 有序的 `{ font, text }` 片段；按码点迭代，因此增补平面（astral）字符不会被拆开 |

`UiEnvironment.fonts` 喂给视图拥有的每个渲染器（标题、标签、控件文字），`TextRenderOptions.fonts` 对 `textElement(component, { fonts })` / `textToFragment(component, { fonts })` 做同样的事，`TooltipOptions.fonts` 则用于工具提示。任何地方省略 `fonts` 都会使用 `VANILLA_FONT_STACK`，因此宿主升级后无需配置就能得到分字体阴影。默认 ASCII spec 的 `family` 是 `var(--if-font)` 而不是字面字体列表，因此已有的 `--if-font` 主题继续生效；阴影颜色是 `--if-shadow`。每个生成的 span 还会带上 `data-font="<id>"`，作为测试和宿主样式的稳定钩子。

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
| `PonderPlayer` | 清理定时器、释放图标和模态框 |
| `Modal` | 移除背景、恢复焦点、调用 `onClose` |

## 另见

- [预设界面](presets.md) —— `ScreenDefinition`、原版界面、共享物品栏
- [UI 预设](presets-ui.md) —— 创造模式物品栏与配方书面板
- [物品栏](inventory.md) —— 绑定层驱动的点击矩阵；`Menu`、`Cursor`
