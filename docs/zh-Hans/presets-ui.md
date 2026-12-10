# UI 预设：创造模式物品栏与配方书

`@itemframe/presets` 里有两个预置是完整、独立的 DOM 面板，而不是界面工厂：**创造模式物品栏**（`createCreativeInventoryPreset`）和**配方书**（`createRecipeBookPreset`）。两者都建立在无 DOM 的模型（`CreativeInventoryModel`、`RecipeBookModel`）之上，都按固定的 GUI 像素编写并作为整体缩放，而且都不导入 `@itemframe/inventory`——它们通过回调报告用户选了什么，由宿主决定这代表什么。

数据模型见 [presets.md](presets.md)；它们之下的基础件（图标、工具提示、长按手势、模态框）见 [ui.md](ui.md)。

## 创造模式物品栏预设

`createCreativeInventoryPreset(options)` 把原站点的创造菜单重建为一个自包含挂件：顶部 5 个 + 底部 5 个物品标签页、用于**标签条**的 NeoForge 风格翻页按钮、用于**物品网格**的右侧可拖动滚动条、生存/快捷栏槽位行、搜索框和销毁槽。

```ts
import { createCreativeInventoryPreset } from '@itemframe/presets';

const creative = createCreativeInventoryPreset({
  tabs: [
    { id: 'building_blocks', title: { text: 'Building Blocks' }, items: ['minecraft:stone'] },
    { id: 'tools', title: { text: 'Tools' }, items: ['minecraft:diamond_pickaxe'] },
  ],
  environment: { createIcon, resolveImageUrl, locale },
  mode: 'all',
  onPick: (stack, action) => {
    if (action === 'take') give(stack!);       // 目录本身永远不会被消耗
    else clearHeld();                          // Shift 点击 / 销毁槽
  },
});

document.body.append(creative.el);
creative.fitTo(container);
```

### 选项

| 选项 | 含义 |
|---|---|
| `tabs` | 按显示顺序排列的物品标签页（`CreativeTab`：`id`、`title`、`icon?`、`items`）；先填满顶行，再填底行 |
| `environment` | `UiEnvironment`；`createIcon` 回退到文字占位，缺少 `resolveImageUrl` 表示没有精灵 |
| `mode` | `'all'`（默认，原版创造模式）或 `'unlocked'`（绘制所有物品，但只允许拾取 `isUnlocked` 的物品） |
| `isUnlocked` | `mode: 'unlocked'` 的谓词；默认“所有物品都已解锁” |
| `showPersistentTabs` | 要显示的持久标签页 id；默认除 `admin` 外的全部 |
| `onPick` | `(stack \| null, 'take' \| 'destroy') => void`，用于目录槽或销毁槽 |
| `scale` | 初始缩放；默认 `environment.scale ?? 1` |
| `persistentTabs` | 整体替换四个内置持久标签页 |

### 返回值

| 成员 | 含义 |
|---|---|
| `el` | 根元素，已按当前缩放设定尺寸 |
| `model` | `CreativeInventoryModel`；`tab`、`page`、`setTab`、`setPage`、`setQuery` 都可用 |
| `setScale(scale)` | 缩放整个挂件；非法值被忽略 |
| `fitTo(container, maxScale = 4)` | 适配 `195×216`，夹紧到 `0.5 … maxScale`；返回实际使用的缩放 |
| `refresh()` | 按当前模型状态重绘（例如 `isUnlocked` 变化后） |
| `dispose()` | 移除 DOM、释放图标和两个模型（幂等） |

### 布局

`CREATIVE_LAYOUT`（模块内 `LAYOUT` 的导出别名）就是原版 `styles.css` 里的精确网格，每组数字都标注了它来自哪条规则；下面所有数值都是 scale 1 下的编写像素。

| 部件 | 几何 |
|---|---|
| 外壳 | `195 × 216` = 顶部 `195×24` 的翻页条 + `195×192` 的舞台 |
| 面板 | `195 × 136`，位于 `(0, 28)` |
| 标题 / 搜索框 | 标题 `(8, 6)`；搜索框 `(82, 6)`，`80 × 9` |
| 物品网格 | 9×5，位于 `(9, 18)`，间距 18 px，格子 16×16 |
| 生存物品栏 | 9×3，位于 `(9, 54)` |
| 快捷栏 | 9×1，位于 `(9, 112)` |
| 滚动条 | 轨道 `(175, 18)`，`12 × 112`；滑块 12×15，长度按比例 |
| 销毁槽 | `(173, 112)`，`16 × 16` |
| 标签页 | `26 × 32`，间距 27 px；顶行 `y = 0`，底行 `y = 160` |
| 标签图标 | 顶行 `(5, 9)`，底行 `(5, 7)` |
| 槽位装饰 | 18×18 精灵偏移 −1，24×24 高亮偏移 −4 |
| 面板图集 | 256×256，画面在左上角 |

### 行为

- **标签页按“条”翻页。** 一次可见 10 个物品标签页；舞台上方的翻页按钮翻动标签条（`n / m` 标签，两端禁用）。滚动条和鼠标滚轮则翻动当前物品标签页的内容。
- **持久标签页。** 四个内置标签页是预设自带的装饰（`DEFAULT_PERSISTENT_TABS`）：`hotbar`（顶行第 5 列）、`search`（顶行第 6 列）、`admin`（底行第 5 列）和 `inventory`（底行第 6 列）。标题是可翻译组件（`itemframe.creative.*`，带原始中文回退）。`admin` 默认隐藏——原站在提交 `79a6341` 中移除了它——`showPersistentTabs` 可以把它找回来。
- **搜索标签页。** 显示搜索框（Escape 清空），并通过 `CreativeInventoryModel` 过滤由所有给定标签页中的物品组成的池，因此“前缀优先、然后子串”的排序来自模型，而不是第二套实现。
- **点击语义。** 左键取整组（`max_stack_size` 或 64），右键取一个，Shift + 点击为 `'destroy'`；目录本身永远不会被消耗。
- **`mode: 'unlocked'`。** 所有目录物品仍会绘制，但锁定物品会带锁定覆盖层，并且不报告拾取。
- **销毁槽。** 只在生存物品栏标签页渲染；点击它调用 `onPick(null, 'destroy')`。
- **刻意偏差。** 生存物品栏和快捷栏行是空的、不可交互的占位槽位：预设没有可读取的玩家物品栏。`admin` 标签页是空网格。槽位带有供无障碍使用的 `aria-label`，但**没有悬停工具提示**，也**没有手持物品或拖拽**——拾取通过 `onPick` 报告，而不是画在光标上。目录是无限的，原版的 `command_block` 管理员图标换成了 `barrier`，因为 26.4 的物品目录里没有 `command_block`。

## 配方书预设

`createRecipeBookPreset(options)` 把原版配方书做成与宿主无关的面板：147×166 的书、五个挂在左侧的分类标签页、81×14 搜索框、仅可合成开关、5×4 网格、翻页器，以及“该结果的其他配方”弹窗。

```ts
import { createRecipeBookPreset } from '@itemframe/presets';

const book = createRecipeBookPreset({
  index: app.recipes.index,
  environment: { createIcon, resolveImageUrl, locale: app.locale },
  station: 'minecraft:crafting_table',
  canCraft: (recipe) => canCraftFromInventory(recipe),
  // 调用时预设已经执行过 model.select(recipe)。
  onFill: (recipe) => book.model.placeInto(inventory, gridSlots),
  onPonder: (recipe) => ponder.open(recipe),
});

document.body.append(book.el);
book.fitTo(container);
```

### 选项

| 选项 | 默认值 | 含义 |
|---|---|---|
| `index` | — | 要浏览的 `RecipeIndex`（必需） |
| `environment` | — | `UiEnvironment`（必需）；图标回退到文字，缺少 `resolveImageUrl` 表示没有精灵 |
| `station` | `'minecraft:crafting_table'` | 显示哪个工作站的配方 |
| `columns` / `rows` | `5` / `4` | 可见网格；更大的网格保留编写原点与 25 px 间距，会溢出 147 px 的画面 |
| `tags` | — | 接受但刻意不读取；`placeInto` 已经默认使用 `index.tags` |
| `filter` | 无 | 分页之前应用的额外谓词 |
| `canCraft` | 永远 `true` | 驱动仅可合成开关和槽位边框；不传时每个配方都算可合成 |
| `onFill(recipe)` | 无 | 点击回调，在 `model.select(recipe)` 之后调用 |
| `onPonder(recipe)` | 无 | 指针停留回调 |
| `onOpenFurnace()` | 无 | 提供时渲染重写版特有的熔炉快捷按钮 |
| `scale` | `environment.scale ?? 1` | 初始整体缩放 |
| `tabs` | `DEFAULT_RECIPE_BOOK_TABS` | 五个分类标签页；保持五个，标签条放不下更多 |
| `ponderHoldMs` | `900` | 触发 `onPonder` 的停留时间 |

### 返回值

| 成员 | 含义 |
|---|---|
| `el` | 根元素，编写尺寸 147×166，作为一个整体 `transform: scale()` |
| `model` | `RecipeBookModel`；用它调用 `placeInto`、`select`、`setCategory`、`setQuery` |
| `setScale(scale)` | 重新缩放；忽略非有限/非正值 |
| `fitTo(container, maxScale = 4)` | 适配书本，夹紧到 `0.25 … maxScale` |
| `setCraftableOnly(on)` | 切换仅可合成过滤（绿色对勾）；默认**开启** |
| `craftableOnly` | 当前开关状态 |
| `refresh()` | 重新运行 `canCraft`（通过 `model.invalidateFilters()`）并重绘 |
| `dispose()` | 清理监听器、图标、定时器和根元素；模型被封闭 |

### 布局

每个编写坐标都在一个私有 `LAYOUT` 表里，并注明了它来自哪条原始 CSS 规则或 `recipe-book-view.js` 行号，因此移植结果可以与源页面逐项对比，而不是靠信任。

| 部件 | 几何 | 来源 |
|---|---|---|
| 书 | `147 × 166` | `.recipe-book` |
| 标签页 | `35 × 27`，首个 `y = 3`，间距 27 px，`x = -30`（选中 `-32`） | `.recipe-tab(.selected)`、`recipe-book-view.js:89` |
| 标签图标 | 16×16，`y = 5`；单个居中于 `x = 9`，两个分别位于 `3` 和 `14` | `.recipe-tab-icon(.single/.left/.right)` |
| 搜索框 | `(25, 13)`，`81 × 14`，内边距 3/1，边框 1 px | `.recipe-search` |
| 仅可合成开关 | `(110, 12)`，`26 × 16`（原生精灵尺寸，绝不拉伸） | `.recipe-filter` |
| 网格 | `(11, 31)`，间距 25 px，格子 25×25，图标 `(4, 4)` 16×16 | `.recipe-button`、`.recipe-icon.front`、`recipe-book-view.js:117-118` |
| 翻页器 | 上一页 `x = 38`，下一页 `x = 93`，`y = 137`，12×17；页码 `y = 141`，宽 147 | `.recipe-page-button(.previous/.next)`、`.recipe-page-number` |
| 备选配方弹窗 | 24×24 按钮，间距 25 px，内边距 8 px，九宫格边框 4 px，4 列（≥16 条时 5 列） | `.recipe-overlay(-button)`、`recipe-book-view.js:498-515` |
| 熔炉快捷按钮 | `(119, 137)`，24×24 | **重写版特有，不是原版几何** |

根元素带有 `overflow: visible`，因为分类标签页挂在它的左边缘之外；`el` 是 `role="dialog"`，并带 `data-preset="recipe-book"`。

### 行为

- **标签页。** 默认五个：搜索、装备、建筑方块、杂项、红石（`DEFAULT_RECIPE_BOOK_TABS`）。它们以模型的分类 id 为键；全配方标签页（`category: null`）清空分类并聚焦搜索框。点击当前工作站没有的分类会被拒绝，之前的标签页保持选中。标签保持中文，因为原站是参考实现，而库没有标签名的翻译——传 `tabs` 可重新命名。
- **搜索。** 通过模型（`setQuery`）过滤配方 id、组、分类以及输出/副产物 id。
- **仅可合成开关。** 调用 `model.setFilter`（清空缓存、回到第 0 页并重新分页），并切换 `filter_enabled` / `filter_disabled`（熔炉/烟熏炉工作站用 `furnace_filter_*` 变体）。每个配方的绿色对勾/灰色叉槽位边框来自 `canCraft`。
- **翻页器。** 标签为 `page+1 / maxPage+1`；两端箭头隐藏，只有一页时页码隐藏。
- **填充与思索。** 左键选中配方（预设调用 `model.select`）然后调用 `onFill(recipe)`；预设自己从不放置物品。指针停留 `ponderHoldMs`（900 ms）会调用 `onPonder(recipe)`，并抑制随后本应触发的点击。
- **备选配方弹窗。** 右键配方可列出同一结果的其他配方；选中一个会选中它并调用 `onFill`。弹窗自己拥有并释放图标，集合变化时关闭。
- **熔炉快捷按钮。** `onOpenFurnace` 会在面板右下角渲染一个 24×24 覆盖按钮；它是重写版添加的便利入口，不是原版几何。
- **物品栏变化后刷新。** 模型缓存过滤后的列表；移动物品后调用 `refresh()`，以便“仅可合成”视图重新求值。

## 另见

- [预设界面](presets.md) —— `ScreenDefinition`、熔炉模拟、数据模型
- [GUI 系统](ui.md) —— `ScreenView`、`GuiLayer`、工具提示、长按手势、模态框
- [物品栏](inventory.md) —— 宿主填充和读取的状态
