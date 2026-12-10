# GUI 系统

`@itemframe/ui` 把 `ScreenDefinition` 渲染成 DOM，把指针和键盘输入绑定到 `InventoryState`，并拥有界面之上所有浮动内容：手持物品、工具提示、长按思索手势、对话框和思索场景。它自己既不渲染物品图标也不读取资源包——这些通过一个小型 `UiEnvironment` 注入——因此同一个界面可以跑在 Canvas、CSS 3D、静态图片或测试替身上。

界面即数据；`ScreenDefinition` 的词汇表和原版界面见 [presets.md](presets.md)。本页讲组合与交互：多个界面共用一套缩放、进度挂件、共享浮动层，以及思索/模态框挂件。

## UiEnvironment

每个字段都有安全的默认值，因此 `new ScreenView({ definition })` 只凭一个 `document` 就能工作。

| 字段 | 含义 |
|---|---|
| `createIcon` | `IconFactory`，`(stack, { size?, context?, className? }) => IconHandle`；默认是文字占位图标 |
| `resolveImageUrl` | 异步 `textureId => url \| null`，用于 GUI 背景和精灵；默认无背景 |
| `locale` | `translatable` 组件（标题、标签、工具提示）的翻译 |
| `document` | 创建节点所用的 document；默认全局 document |
| `scale` | 基础 GUI 缩放；乘到每个编写像素上，默认 `1` |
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
| `slotFromEvent(event)` | 事件目标下的槽位 id |
| `placement(id)` / `widget(id)` | 编写好的槽位元数据 / 挂件元素 |
| `setProgress(id, value)` / `progress(id)` | 见下文 |
| `setIconFactory(factory)` | 切换图标后端而不重建 DOM |
| `dispose()` | 移除 `el` 并释放每个图标 |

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

// 两个界面共用一个物品栏；宿主按活动界面切换快速移动规则。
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

由于共享物品栏只能持有一套快速移动规则和一个结果提供者，宿主在活动容器变化时切换：

```ts
inventory.setQuickMoveRules(furnace.quickMoveRules);
inventory.setResultProvider(furnace.resultProvider);
// 关闭熔炉时：恢复工作台的规则和提供者
inventory.setQuickMoveRules(crafting.quickMoveRules);
inventory.setResultProvider(crafting.resultProvider);
```

`createSharedInventory`、借用物品栏规则以及 `ScreenPreset.quickMoveRules` / `.resultProvider` 的细节见 [presets.md](presets.md)。

## SlotBinding

`SlotBinding` 是唯一同时了解 DOM 事件和物品栏意图的模块，并负责让渲染出的槽位保持同步。

```ts
import { SlotBinding } from '@itemframe/ui';

const binding = new SlotBinding({
  view,
  inventory,
  getScale: () => layer.scale,   // 可选；默认 view.currentScale
  onInteraction: ({ slotId, kind }) => playClickSound(kind),
});
```

| 选项 | 含义 |
|---|---|
| `view` / `inventory` | 要绑定的界面与要驱动的状态 |
| `tooltip` | 共享的 `TooltipController`；省略时创建（并拥有）一个 |
| `keyboard` | 启用 1–9、F、Q 快捷键；默认 `true` |
| `onInteraction` | 每次用户交互后以 `{ slotId?, kind }` 调用 |
| `getScale` | 浮动层使用的有效 GUI 缩放；默认 `() => view.currentScale` |

| 输入 | 意图 |
|---|---|
| 左键 | `click(slot, { button: 'left' })` |
| 右键 | `click(slot, { button: 'right' })` |
| Shift + 左键 | `quickMove(slot)` |
| 双击（320 ms 内） | `click(slot, { doubleClick: true })` |
| 按下 + 拖动 | `beginDrag` → `dragOver` → `endDrag` |
| 槽位上按 `1`–`9` | `swapWithHotbar(slot, n - 1)` |
| 槽位上按 `F` | `swapOffhand(slot)` |
| `Q` / `Ctrl+Q` | 丢弃一个 / 整组；没有悬停槽位时用 `dropHeld` |

键盘处理限定在 `view.el` 获得焦点时，因此一个页面上的两个物品栏不会让 `Q` 产生歧义。`bindSlots(options)` 创建绑定并返回 `{ binding, dispose }`。

### 手持物品

手持堆叠是一个 fixed 定位层，挂在 `document.body` 上而不是界面里，因此可以跟着指针移动到 GUI 之外。有了 `getScale`（或视图自身的缩放），它会：

- 定位在指针处，并按与 GUI 相同的倍率缩放；
- 在 `count > 1` 时于 `if-held-count` 中显示数量（原版会隐藏 `1`）；
- 携带 `if-root` 类，因此在任何界面根之外也能继承调色板变量；
- 在手持堆叠变空时释放并移除。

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

## 样式与释放

`ensureStyles(document)` 每个 document 只注入一次样式表到 `@layer itemframe`；每个类都带 `if-` 前缀（`setClassPrefix` 可在创建第一个元素前修改），每个自定义属性都是 `--if-*`。调色板同时声明在 `.if-root` 和 `:root` 上：前者让宿主给单个界面换肤，后者覆盖挂在 `document.body` 上的浮动层。

| 对象 | `dispose()` 效果 |
|---|---|
| `ScreenView` | 移除 `el`，释放每个图标 |
| `GuiLayer` | 移除外层 `el`；部件归调用方所有 |
| `SlotBinding` | 移除监听器、手持层和内部创建的工具提示 |
| `TooltipController` | 移除工具提示元素 |
| `HoldPonder` | 移除指针监听器并取消待处理的帧 |
| `PonderPlayer` | 清理定时器、释放图标和模态框 |
| `Modal` | 移除背景、恢复焦点、调用 `onClose` |

## 另见

- [预设界面](presets.md) —— `ScreenDefinition`、原版界面、共享物品栏
- [UI 预设](presets-ui.md) —— 创造模式物品栏与配方书面板
- [物品栏](inventory.md) —— 绑定层驱动的点击矩阵
