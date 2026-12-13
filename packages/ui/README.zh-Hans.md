# @itemframe/ui

[English](README.md)

[ItemFrame](../../README.md) 的声明式界面、控件、工具提示和输入绑定。

这个包**不绑定特定渲染器**：它通过注入的 `IconFactory` 绘制物品图标，通过 `ImageUrlResolver` 读取 GUI 背景。这让它的测试套件不必依赖 canvas 和包，也让同一个界面可以跑在 Canvas、CSS 3D、预渲染图像或测试中的桩上。

```bash
npm install @itemframe/ui @itemframe/inventory
```

视觉规则以一张独立的静态样式表发布；在宿主中导入一次即可（打包器会把子路径解析到 `dist/itemframe.css`）：

```ts
import '@itemframe/ui/style.css';
```

原生 ESM 宿主用 `<link rel="stylesheet">` 链接 `dist/itemframe.css`——模块脚本不能 import CSS——或者抓取文本后调用 `injectStylesheet(document, cssText)`；该函数是幂等的，`removeStylesheet(document)` 负责移除。图标由 `@itemframe/render` 绘制，它自己的样式表（`@itemframe/render/style.css`）负责图标盒子——也要导入；预设还有第三张：`@itemframe/presets/style.css`。

## 示例

```ts
import { ScreenView, SlotBinding } from '@itemframe/ui';
import { Menu } from '@itemframe/inventory';

const view = new ScreenView({
  definition,                       // 一个 ScreenDefinition（见下）
  environment: { createIcon },      // 来自 @itemframe/render
  getStack: (slotId) => menu.get(slotId),
});

// 菜单拥有槽位语义（绑定 / 选择 / 销毁、快速移动）。
const menu = new Menu({ slots: definition.slots.map(({ id }) => ({ id })), inventory });
const binding = new SlotBinding({ view, menu });
document.body.append(view.el);

// 后续
binding.dispose();
view.dispose();
```

## 槽位控件

槽位首先是一个控件，其次才是物品栏。`SlotWidget` 拥有图标、数量标签、悬停高亮和工具提示；不依赖 DOM 的 `Menu` 决定点击的含义。两个子类覆盖原版的非容器情况：`ItemPickerSlotWidget`（假的、无限的目录物品）和 `DestroyItemSlotWidget`（空槽，自我描述）。

```ts
import { SlotWidget, ItemPickerSlotWidget, DestroyItemSlotWidget } from '@itemframe/ui';

const slot = new SlotWidget({
  id: 'main.0', x: 8, y: 8, environment,
  tooltip: () => ({ stack: inventory.get('main.0') }),   // 每次悬停都读取
});
slot.setStack(inventory.get('main.0'));
slot.setHighlight(true);
slot.tooltip();
```

`ScreenView` 会替你构建它们，也接受 `widgetFactory`；`widgetFor(slotId)` 读回一个，`tooltipFor` 提供工具提示提供者。`options.ponderable`（以及 `setPonderable(provider)`）让槽位独立于物品注册表选择加入或退出 Ponder 提示。空槽位初始使用占位图标（或工厂对 `null` 的图标）；第一次拿到真实堆叠时换成宿主图标，之后的 `setStack` 复用该图标，这正是回收式滚动网格能显示真实物品图的原因。完整接口见 `docs/zh-Hans/ui.md` 的槽位控件一节。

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

坐标是以原版 176×166 网格编写的 GUI 像素，因此无论宿主缩放多少，槽位叠加层都能与 GUI 纹理逐像素对齐：整个网格作为一个单位缩放。`size` 和可选的 `textureSize` 会发布为 CSS 变量（`--if-screen-w`/`--if-screen-h` 和 `--if-texture-size`）；省略 `textureSize` 时会在图集加载后测量。

## 组合多个界面

`GuiLayer` / `createGuiLayer({ width, height, scale?, parts? })` 把若干元素按编写的 GUI 像素定位，并作为整体缩放。外层元素预留缩放后的占位（`calc(var(--if-layer-w) * var(--if-scale))`），因此图层参与普通文档流。放进图层里的界面必须以 scale 1 创建，它们的 `SlotBinding` 需要 `getScale: () => layer.scale`，才能让浮动的手持物品和工具提示跟随外层缩放。

```ts
const layer = createGuiLayer({ width: 352, height: 166, scale: 2 });
const screen = createCraftingTablePreset({ inventory, getScale: () => layer.scale });
layer.add({ el: screen.view.el, x: 0, y: 0 });
layer.fitTo(container);
```

`add/remove/setScale/setSize/fitTo/dispose` 就是全部接口；`el` 是外层定尺寸元素，`layer` 是编写尺寸的层，`scale` 是当前统一缩放。`setSize(width, height)` 调整编写组合区域的大小（例如配方书关闭后），在 `fitTo` 之前调用，让剩余界面作为整体保持居中。

## 进度挂件

`ScreenDefinition.widgets` 包含 `{ type: 'progress', id, x, y, width, height, texture, direction: 'right' | 'up' }`，即熔炉火焰、烹饪箭头这类裁剪精灵进度条。用 `view.setProgress(id, 0..1)` 更新（会夹紧，非有限值 → 0），用 `view.progress(id)` 读取；`view.widget(id)` 返回元素。`setProgress` 写入 `--if-progress`，`direction` 变成 `data-direction`，样式表用 `clip-path: inset(...)` 裁剪**整张精灵**——`right` 去掉右侧部分，`up` 从底部显露——因此编写的框永远不会改变尺寸，图也不会被拉伸。宿主仍可自行在挂件元素上驱动 `--if-progress`（0..1）；样式表会消费该变量。

## 输入绑定

`SlotBinding` 是唯一同时了解 DOM 事件和菜单意图的地方。传给它一个 `Menu`（首选）；`inventory` 选项是便捷用法，会在该状态上构建一个“每个定义一个槽位”的普通菜单。

| 输入 | 意图 |
|---|---|
| 左键 | `menu.click(slot, { button: 'left' })` |
| 右键 | `menu.click(slot, { button: 'right' })` |
| 中键 | `menu.click(slot, { middle: true })`（选择槽：一整堆） |
| Shift + 左键 | `menu.quickMove(slot)` |
| 双击 | `menu.click(slot, { doubleClick: true })` |
| 按下 + 拖动 | `beginDrag` → `dragOver` → `endDrag` |
| 在槽位上按 `1`–`9` | `menu.swapWithHotbar(slot, n - 1)` |
| 在槽位上按 `F` | `menu.swapOffhand(slot)` |
| `Q` / `Ctrl+Q` | `menu.dropSlot` / `menu.dropCursor` |
| 在可思索且已注册的物品上按住 `W` | `PonderPrompt.start` / `stop` |

键盘处理只在界面元素获得焦点时作用于它，因此同一页面的两个物品栏不会让 `Q` 变得有歧义。绑定层不拥有任何浮动层：它把每个槽位注册到 document 的 `TooltipManager`，并附到 `CursorLayer` 上，因此多个界面共享一个工具提示和一个手持物品。

把 `PonderPrompt` 作为 `ponder` 传入即可启用 Create 风格的工具提示功能：悬停槽位的 `ponderable()` 和共享的 `PonderRegistry` 都必须接受该物品，悬停时显示“按 [W] 开始思索”，按住 `W` 在同一个工具提示里填充分段进度条（边框切换到 `--if-ponder-accent`）。完成时只发出 `registry.events.on('complete', { itemId, slotId? })`；由宿主决定打开什么。

## 浮动层

无论挂载多少个绑定，每个 document 只有一个手持物品层和一个工具提示元素：

- `CursorLayer.for(document)` 镜像一个 `Cursor`，并做引用计数：`attach(cursor, iconFactory)` 返回一个 disposable。这消除了“每个绑定各建一个 `.if-held-layer`”导致的手持物品重复 bug。`move(x, y)` 跟随指针，`setScale(scale)` 通过写入 `--if-held-x`/`--if-held-y`/`--if-held-scale` 匹配当前 GUI；显示和隐藏通过 `data-visible` 完成，由 CSS 转成 `display`。
- `TooltipManager.for(document, locale?, environment)` 返回共享工具提示；`register(el, provider)` 返回 disposable，因此会随标签页创建/销毁的控件不会留下过期注册。提供者在每次悬停时重新读取，控件的描述行在携带物品时仍然可见（销毁槽）。位置、缩放和可见性通过 `--if-tooltip-x`、`--if-tooltip-y`、`--if-tooltip-scale` 和 `data-visible` 传递。

## 控件

| 控件 | 说明 |
|---|---|
| `SearchBox` | 防抖，`Escape` 清空，`Enter` 立即提交 |
| `Pagination` | 钳制而不是循环；暴露 `page`/`maxPage` |
| `TabBar` | 支持创造模式物品栏的第二行 |
| `Modal` | 每个 document 一个；`scale` 缩放面板而背景覆盖视口；关闭时恢复焦点 |
| `InstructionPlayer` | 分步说明对话框（`InstructionScene`/`InstructionStep`、`createInstructionScene`、`instruction()`）；按 tick 自动推进；`start`/`step`/`complete`/`interrupt` 事件；由宿主显式打开（配方书不会打开它） |
| `PonderRegistry` | 物品 id → 不透明场景载荷（`register`/`has`/`scene`/`clear`）；`events.on('complete', { itemId, slotId? })` |
| `PonderPrompt` | 注册表之上的“悬停 → 按住 → 完成”提示：`lineFor`、`start`/`stop`、`active`、`start`/`progress`/`cancel` 事件；选项 `keyLabel`（W）、`holdMs`（1000）、`segments`、`locale`、`document` |
| `HoldPonder` | 默认按住 1000 ms，40 段，松开后衰减；`start`/`progress`/`complete`/`interrupt` |
| `createButton` | 原版双色边框 |

## 工具提示

`TooltipController` 是每个 document 一个元素，移动并重新填充它，而不是每个槽位一个：否则快速移动指针会造成 DOM 抖动，界面卸载时还会留下孤儿节点。内容顺序与原版一致：自定义名称或物品名称、可选的 id/数量行、耐久、lore，最后是宿主提供的额外行。id/数量行默认关闭——wiki/调试场景传 `showItemId: true`；控件仍可以通过 `extraLines` 或管理器的 `setPrompt`/`setExtraLines` 加自己的行。

`setScale(scale)` 让工具提示匹配 GUI 的缩放（原版在 GUI 空间里绘制工具提示），`setHold(segments | null)` 在内容下方绘制分段的按住思索进度条——填充格带 `if-tooltip-hold-cell-filled`。`setAccent(on)` 通过 `data-accent="true"` 把边框切换到 `--if-ponder-accent`（可从 CSS 换主题），管理器的 `setPrompt(line)` 发布唯一由控件贡献的 Ponder 行。`TooltipOptions.fonts` 让工具提示文字使用与界面其余部分相同的字体栈。工具提示和手持物品都挂在 `document.body` 上、位于任何界面根之外，因此调色板同时声明在 `:root` 和 `.if-root` 上，保证它们的背景仍能绘制。

控件通过 `TooltipManager` 走工具提示（每个 document 一个共享工具提示，每个元素一个注册）；`SlotBinding` 用 `() => menu.describe(slotId)` 和 `{ scale: () => this.scale() }` 注册每个槽位，让工具提示在悬停时使用**所属界面**的缩放（关闭放大覆盖层后再悬停，不会继续沿用覆盖层的缩放）。手持物品由 `CursorLayer` 而不是绑定层镜像，因此多个界面共享一层。外层 `GuiLayer` 拥有缩放时传入 `getScale`。

## 界面文案

库加到界面上的字符串不是硬编码的。`UiTextSpec` 是 `{ key, en, zh }`，`UI_TEXT` 保存内置表（`ponderHold` = `ponder.ui.hold_to_ponder`、`recipeBookFilterOn`/`Off`、`recipeBookPrevious`/`Next`、`destroyItem` = `inventory.binSlot`），`uiText(locale, spec, values)` 返回带 `%s` 替换的 `translate` 组件：

```ts
import { UI_TEXT, uiText } from '@itemframe/ui';

uiText(locale, UI_TEXT.ponderHold, ['W']);
// { translate: 'ponder.ui.hold_to_ponder', with: ['W'], fallback: 'Hold [W] to ponder' }
```

解析顺序是**先查用户包翻译**，再按语言回退（`zh_*` → 中文，其他 → 英文）。要覆盖字符串，只需在包的 lang 文件里定义对应键——无需改代码——或者给自己宿主的文案调用 `uiText` 并传入自己的 `{ key, en, zh }`。

## 样式

每个类都带固定的 `if-` 前缀，`@itemframe/ui/style.css` 中的每条规则都在 `@layer itemframe` 中，每个动态取值都是自定义属性（`--if-x`、`--if-w`、`--if-scale`、`--if-texture`、`--if-progress` 等）。对界面装饰而言，运行时只设置自定义属性以及类/data 属性，不内联写布局或背景声明。因此未分层的宿主 CSS 无需 `!important` 就能压过库的规则：

```css
/* 放大所有槽位；运行时写的是 --if-w，不是 width。 */
.if-slot { width: 18px; height: 18px; }

/* 替换界面背景；URL 通过 --if-texture 到达。 */
.if-background { background-image: url("/packs/my-furnace.png"); }

/* 只重设一个站点：它的根节点带 data-screen。 */
.if-preset[data-screen="minecraft:furnace"] .if-title { color: #f2d9a0; }
```

`.if-screen` 和 `.if-layer` 用 `calc(var(--if-screen-w) * var(--if-scale))` 预留缩放后的占位，因此缩放后的界面仍处于普通文档流中。完整变量表——界面/图层占位、手持物品、工具提示、模态框、预设钩子——以及覆盖时的注意事项见[样式契约](../../docs/zh-Hans/ui.md#样式契约)（英文：[docs/en/ui.md](../../docs/en/ui.md#styling-the-css-contract)）。`getClassPrefix()` 返回常量 `'if-'`（`DEFAULT_CLASS_PREFIX`）；`setClassPrefix` 已被移除，因为静态选择器依赖这个前缀——需要不同命名空间的宿主必须在构建时后处理 `itemframe.css`。

## 字体

`UiEnvironment.fonts` 为文本提供字体栈，栈中的每个字体各自携带阴影偏移——这正是混合名称看起来像原版的原因。位图 ASCII 字体每个字形像素对应一个 GUI 像素，阴影为 1px；Unifont 字形只有一半分辨率，阴影为 0.5px。`textElement()` 会按字体切分字符串并为每个片段生成带 `data-font` 的 span，因此 "TNT矿车" 的 "TNT" 是清晰的 1px 阴影，"矿车" 则是更细的 0.5px 阴影。

两个内置 id（`ascii`、`unicode`）的样式**完全由 CSS 定义**：`itemframe.css` 通过 `[data-font]` 规则使用 `--if-font`、`--if-font-unicode`、`--if-shadow` 决定字体与阴影，JS 不写任何内联样式，宿主可用 CSS 换肤。自定义字体栈条目（其它 id）仍写内联声明，因为它们的值是运行时对象。

```ts
import { ScreenView, type FontStack } from '@itemframe/ui';

const fonts: FontStack = {
  fonts: [
    {
      id: 'minecraft',
      family: '"Minecraft", ui-monospace, monospace',
      matches: (codePoint) => codePoint < 0x80,
      shadow: 1,
    },
    { id: 'unifont', family: '"Unifont", monospace', shadow: 0.5 },
  ],
};

new ScreenView({ definition, environment: { fonts } });
```

`fonts` 在所有地方都是可选的：省略时使用 `VANILLA_FONT_STACK`。同一个字体栈也可以传给 `textElement(component, { fonts })` / `textToFragment(component, { fonts })`；`resolveFont` / `segmentByFont` 也导出了，方便宿主自行处理切分。默认的 ASCII 字体指向 `--if-font`，阴影颜色仍是 `--if-shadow`，因此已有的主题继续生效。

## 许可

MIT。不包含 Minecraft 资产。
