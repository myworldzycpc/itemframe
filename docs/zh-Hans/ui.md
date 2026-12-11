# GUI 系统

`@itemframe/ui` 把 `ScreenDefinition` 渲染成 DOM，把指针和键盘输入绑定到 `Menu`（简单界面也可以直接绑定 `InventoryState`），并拥有界面之上所有浮动内容：光标镜像、工具提示、长按思索手势、对话框和思索场景。它自己既不渲染物品图标也不读取资源包——这些通过一个小型 `UiEnvironment` 注入——因此同一个界面可以跑在 Canvas、CSS 3D、静态图片或测试替身上。

分层方式与原版一致：`@itemframe/inventory` 的 `Menu` 决定点击*意味着什么*（包括物品选择槽和销毁槽），这个包决定它*看起来怎样*。槽位是控件，不是物品栏访问器；浮动层是 document 级单例，而不是每个绑定各一份。

界面即数据；`ScreenDefinition` 的词汇表和原版界面见 [presets.md](presets.md)。本页讲组合与交互：多个界面共用一套缩放、槽位控件、进度挂件、共享浮动层、字体，以及思索/模态框挂件。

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

`ScreenView` 把定义变成 `el`：尺寸为 `width × scale` 乘 `height × scale`，编写尺寸的 176×166 网格在 `gui` 中，每个槽位和挂件都按 GUI 像素定位。它从不修改物品栏状态：`getStack` 在每次 `refresh()` 时读取。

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
| `el` / `gui` | 外框（`width × scale`）和编写尺寸层（`width × height`） |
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

`progress` 挂件是一条裁剪精灵进度条——内置使用者是熔炉火焰和烹饪箭头。原版是**裁剪**这些精灵而不是拉伸它们，因此编写的框保持不变，只有可见的那一片在变。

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
| `direction` | `'up'` 从底部生长（高度变小、顶部下移）；`'right'` 从左侧生长（宽度变小） |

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
| `el` | 外层元素，尺寸为 `width × scale` 乘 `height × scale` |
| `layer` | 内层编写层，`width × height`，由 `scale` 变换 |
| `scale`（getter） | 当前统一缩放 |
| `add({ el, x, y })` | 绝对定位；对同一元素再次 add 会移动它 |
| `remove(el)` | 摘掉一个部件，保留图层 |
| `setScale(scale)` | 整体缩放所有部件；非法值被忽略 |
| `fitTo(container, maxScale = 4)` | 适配编写的框，夹紧到 `0.25 … maxScale` |
| `dispose()` | 移除外层元素；不释放部件 |

三条规则让组合表现得像一个 GUI：

1. **处处是编写像素。** 部件保留 176×166 风格的坐标。图层持有唯一的 `scale()`，添加部件永远不必重算其他部件。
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

`setScale` 存在的原因是原版在 GUI 空间里绘制工具提示：4× 时文字真的会大四倍，而 64 px 槽位图标旁一个固定的 10 px 标签看起来就像 bug。`SlotBinding` 在悬停时按有效缩放调用它。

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
| `scale` | 面板上的 `transform: scale()`，默认 `1`；背景始终覆盖视口 |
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

## 样式与释放

`ensureStyles(document)` 每个 document 只注入一次样式表到 `@layer itemframe`；每个类都带 `if-` 前缀（`setClassPrefix` 可在创建第一个元素前修改），每个自定义属性都是 `--if-*`。调色板同时声明在 `.if-root` 和 `:root` 上：前者让宿主给单个界面换肤，后者覆盖挂在 `document.body` 上的浮动层。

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
