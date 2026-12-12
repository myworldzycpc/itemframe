# UI 预设：创造模式物品栏与配方书

`@itemframe/presets` 里有两个预设是完整的、自包含的 DOM 面板，而不是界面工厂：**创造模式物品栏**（`createCreativeInventoryPreset`）和**配方书**（`createRecipeBookPreset`）。两者都建立在无 DOM 的数据模型（`CreativeInventoryModel`、`RecipeBookModel`）之上，都以固定 GUI 像素编写并作为一个整体缩放，而且都是**可交互的**：点击经由 `Menu`（来自 `@itemframe/inventory`）路由，携带的堆叠位于 `Cursor` 上，所有工具提示都走 document 级的 `TooltipManager`。

因此它们不再只是通过回调报告意图。创造模式目录的拾取会落在光标上；生存物品栏和快捷栏行是真正绑定的槽位；配方书可以把配方放进真实物品栏。回调（`onPick`、`onFill`）仍然存在，但它们是音效、分析和宿主自己镜像的接缝，而不是唯一能生效的方式。

数据模型见 [presets.md](presets.md)；它们下面的基础构件（槽位控件、工具提示、菜单、光标、字体）见 [ui.md](ui.md) 和 [inventory.md](inventory.md)。

## 创造模式物品栏预设

`createCreativeInventoryPreset(options)` 把原站的创造菜单重建为一个自包含控件：五上五下物品标签页的标签条、为**标签条**翻页的 NeoForge 风格翻页按钮、按**整行**滚动物品网格的右侧可拖动滚动条、生存/快捷栏槽位行、带内阴影斜面的搜索框、持久标签页和销毁槽。可选的解锁模式加入原站的“只显示已有物品”过滤，并通过 `isUnlocked` 限制拾取。

```ts
import { createCreativeInventoryPreset } from '@itemframe/presets';

const creative = createCreativeInventoryPreset({
  tabs: [
    { id: 'building_blocks', title: { text: 'Building Blocks' }, items: ['minecraft:stone'] },
    { id: 'tools', title: { text: 'Tools' }, icon: 'minecraft:iron_pickaxe', items: ['minecraft:diamond_pickaxe'] },
  ],
  environment: { createIcon, resolveImageUrl, locale },
  inventory: playerInventory,                 // 可选；共享堆叠和光标
  unlockable: true,                           // 加入“只显示已有物品”开关
  isUnlocked: (id) => unlockedItems.has(id),  // 解锁列表由宿主拥有
  onPick: (stack, action) => {
    if (action === 'take') playPickSound();   // 点击已经作用到光标上了
    else playDestroySound();
  },
});

document.body.append(creative.el);
creative.fitTo(container);
creative.menu.cursor.stack;                   // 玩家携带的东西
creative.scrollByRows(1);                     // 按行滚动目录
```

### 选项

| 选项 | 含义 |
|---|---|
| `tabs` | 按显示顺序排列的物品标签页（`CreativeTab`：`id`、`title`、`icon?`、`items`）；先填顶行，再填底行。`icon` 优先于第一个物品 |
| `environment` | `UiEnvironment`；`createIcon` 回退到文字占位，缺少 `resolveImageUrl` 表示没有精灵图 |
| `mode` | 旧接口：`'all'`（默认）或 `'unlocked'`（照常绘制，但按 `isUnlocked` 限制拾取） |
| `isUnlocked` | `(id) => boolean`，默认“一切已解锁”；仅在预设 `unlockable`（或旧接口 `mode: 'unlocked'`）时生效 |
| `unlockable` | `true` 加入“只显示已有物品”复选框，并让 `isUnlocked` 拒绝的物品不可拾取；默认 `false`（原版创造模式） |
| `columns` / `rows` | 物品网格形状；默认编写的 `9` / `5`。行数计算为 `ceil(itemCount / columns) - rows` |
| `showPersistentTabs` | 要显示的持久标签页 id；默认全部显示，但 `admin` 只有在规范标签数据包含 `op` 物品时才布局 |
| `inventory` | 快捷栏行和生存物品栏标签页绑定的玩家 `InventoryState`；省略时预设拥有一个使用标准 `main.0…26` / `hotbar.0…8` id 的空状态 |
| `onPick` | `(stack \| null, 'take' \| 'destroy') => void`，在目录或销毁槽动作已作用到光标后触发 |
| `scale` | 初始缩放；默认 `environment.scale ?? 1` |
| `persistentTabs` | 整体替换四个内置持久标签页 |

`inventory` 必须暴露标准的 `main.N` / `hotbar.N` id（玩家物品栏布局辅助函数会生成它们）；该物品栏没有定义的 id 只会渲染为永久空槽位。传入场景的状态，才能让这些行与其他界面共享堆叠**和光标**。

`unlockable` / `showOnlyUnlocked` 状态是预设本地的，初始关闭：跨多次打开复用同一个预设的宿主应调用 `setShowOnlyUnlocked(false)`（或者重建预设，本来也会重置）。只传 `isUnlocked` 不会限制任何东西——`unlockable` 开关才是选项。

### 标签页数据

预设只接收 `CreativeTab[]`，自己不读取任何数据文件。规范创造标签清单是包里的 `index/creative-tabs.json`，由 `itemframe-cli pack build` 写出（可选地通过 `--creative-tabs <file>` 从精选的 `data/creative-tabs.json` 生成）。条目是 `{ id, title?, icon?, items }`，宿主把它映射成预设的运行时 `CreativeTab`：

| 索引字段 | `CreativeTab` 字段 |
|---|---|
| `id` | `id` |
| `title`——翻译键，默认 `itemGroup.<id>` | `title`，作为 `{ translate: title, fallback: <人性化 id> }` |
| `icon`——物品 id，默认标签页第一个物品 | `icon`（物品 id；省略时回退到第一个物品） |
| `items`——物品 id | `items` |

CLI 会规范化整份清单，因此无论精选还是启发式分类，索引格式都一致：

- **数组顺序就是显示顺序。** 预设先填顶行、再填底行，溢出部分由标签条翻页器分页。不再有 row/column 或 `alignedRight` 字段。
- **`title` 默认 `itemGroup.<id>`**，**`icon` 默认标签页第一个物品**；裸物品 id 会规范化为 `minecraft:`。
- **`op` 是保留 id。** CLI 把所有管理员物品（`isOpItem`：命令方块、屏障、光源、结构方块/空结构方块、拼图方块、调试棒和测试方块）收集进 `op` 标签页，从其他标签页移除，并把该标签页追加到最后。预设把它映射成固定的“管理员用品”管理员持久标签页，只有规范数据里存在 op 物品时才布局该标签页；运行时侧 `admin` 可作为 `op` 的别名。
- **搜索标签页搜索所有玩家标签页的并集**，按标签页顺序去重（预设的 `searchPool()`）。管理员/op 目录不属于该并集。
- **未知物品 id 和空标签页会被丢弃**（包括空的 `op` 标签页）。

不传 `--creative-tabs` 时 CLI 的模式分类器运行并输出同一套规范形状，因此没有精选清单的包保持相同索引格式；它的桶 id 和默认值只是分类器的近似，不代表原版代码内的标签页。

### 返回值

| 成员 | 含义 |
|---|---|
| `el` | 根元素；CSS 按 `--if-scale` 预留 `195×216 × --if-scale` 的占位 |
| `model` | `CreativeInventoryModel`；可用 `tab`、`page`、`setTab`、`setPage`、`setQuery` |
| `menu` | 决定每次点击含义的 `Menu`；用 `menu.cursor` 读取携带的堆叠 |
| `inventory` | 快捷栏/生存行背后的玩家物品栏（传入时为宿主实例） |
| `scrollRow` / `maxScrollRow` | 首个可见物品行（0 起）及其最大值；全部放得下时 `maxScrollRow` 为 0 |
| `scrollByRows(rows)` | 按整行滚动；会夹紧，负数向上。切换标签页/查询时重置为 0 |
| `showOnlyUnlocked` | “只显示已有物品”过滤生效时为 `true` |
| `setShowOnlyUnlocked(on)` | 设置过滤（同步复选框；非 `unlockable` 时是空操作） |
| `setScale(scale)` | 缩放整个控件；非法值被忽略 |
| `fitTo(container, maxScale = 4)` | 适配 `195×216`，夹紧到 `0.5 … maxScale`；返回实际使用的缩放 |
| `refresh()` | 从当前模型状态重绘（例如 `isUnlocked` 变化后） |
| `dispose()` | 移除 DOM，释放图标、工具提示、模型和自有物品栏（幂等） |

### 布局

`CREATIVE_LAYOUT`（以模块 `LAYOUT` 的别名导出）就是原 `styles.css` 里的精确网格，每一组都注明了来源规则；下面每个数字都是 scale 1 下的编写像素。运行时把这些数字作为每个部件的自定义属性发布（`--if-x`、`--if-y`、`--if-w`、`--if-h`、`--if-texture`）；盒子本身位于静态 `@itemframe/presets/style.css` 的 `.if-preset-creative__*` 规则中。

| 部件 | 几何 |
|---|---|
| 外壳 | `195 × 216` = 顶部 `195×24` 的翻页条 + `195×192` 的舞台 |
| 面板 | `195 × 136`，位于 `(0, 28)` |
| 标题 / 搜索 | 标题 `(8, 6)`；搜索框 `(82, 6)`，`80 × 9` |
| 物品网格 | 9×5，位于 `(9, 18)`，间距 18 px，16×16 格子 |
| 生存物品栏 | 9×3，位于 `(9, 54)` |
| 快捷栏 | 9×1，位于 `(9, 112)` |
| 滚动条 | 轨道 `(175, 18)`，`12 × 112`；滑块是原生 **12×15** 精灵且绝不拉伸——只有 `top` 在它未占用的 97 px 内移动 |
| 销毁槽 | `(173, 112)`，`16 × 16` |
| 标签页 | `26 × 32`，间距 27 px；顶行 `y = 0`，底行 `y = 160` |
| 标签图标 | 顶行 `(5, 9)`，底行 `(5, 7)` |
| 槽位装饰 | 18×18 精灵偏移 −1，24×24 高亮偏移 −4 |
| 面板图集 | 256×256，画面在左上角 |

### 标签页

- **物品标签页按条翻页。** 一次可见十个物品标签页；舞台上方的翻页按钮翻动标签条（`n / m` 标签，到两端时禁用），标签条本身不会被滚轮滚动。
- **标签页按钮悬停显示名称。** 每个物品标签页和常驻标签页都把自己的翻译名注册到文档的 `TooltipManager`，悬停时显示被隐藏的标签名（标签按钮本身只画图标）。
- **只有一页时隐藏翻页条。** 所有物品标签页放得下一页时，翻页条（`n / m` 与箭头）整体隐藏，而不是显示无用的 `1 / 1`。
- **每个标签页绘制自己的 `icon`。** 规范数据的 `icon` 字段（物品 id）优先于标签页的第一个目录物品；没有时回退到第一个物品。图标以一个槽位尺寸构建，并放在标签按钮内部。
- **持久标签页是预设自带的界面装饰。** 四个内置标签页位于 `DEFAULT_PERSISTENT_TABS`：`hotbar`（顶行第 5 列）、`search`（顶行第 6 列）、`admin`（底行第 5 列）和 `inventory`（底行第 6 列）。标题是可翻译的（`itemframe.creative.*`，回退到原来的中文）。它们不参与翻页：只要被配置，就会在固定槽位中被布局（`display: block`）。`showPersistentTabs` 选择启用哪些；默认四个都会布局，只有 `admin` 例外——它仅在规范标签数据包含 `op` 目录时出现（原站在 commit `79a6341` 中移除了写死的管理员标签页；现在由数据决定）。
- **搜索标签页**显示共享的 `SearchInput` 输入框（镜像层绘制 Minecraft 分字体阴影，进入时聚焦，Escape 清空），并在一个由所有**玩家**标签页物品并集（排除管理员/`op`）构成的合成目录上复用 `CreativeInventoryModel`，按标签页顺序去重，因此排序（前缀优先于子串）、行窗口和变更事件都是模型的，而不是第二套实现。
- **生存物品栏标签页**显示 `tab_inventory` 面板图集、27 个 `main.*` 槽位、始终可见的快捷栏行和销毁槽；标题为空，因为原版图集本身带有标题。
- **“已保存的快捷栏”标签页**显示 `tab_items` 图集和始终可见的快捷栏行，隐藏网格和主物品栏层。它没有自己的已保存快捷栏数据源（见[尚存的缺口](#尚存的缺口)）。
- **管理员标签页**是规范 `op` 标签页的归宿：只有数据里有 op 物品时才布局，是没有可滚动内容时滚动条禁用的 9×5 选择槽网格。op 目录目前只决定该标签页是否显示；选择槽网格本身还没有管理员物品池（和之前的缺口一样）。
- **销毁槽保持为空。** 原版图集已经画了 X，因此预设包装了图标环境，让对 `null` 绘制回退图的工厂也无法在槽里放入物品；点击它仍会丢弃携带的堆叠。

### 逐行滚动

物品网格按整行滚动，与原页面完全一致——没有物品翻页器。`scrollRow` 是首个可见行，网格从 `scrollRow * columns` 开始的窗口渲染。行数跟随当前视图的物品列表（活动标签页、搜索并集或仅已解锁过滤）：

```
maxScrollRow = max(0, ceil(itemCount / columns) - rows)
```

因此最后一行不完整时也能到达，滚轮/滚动条会在两端夹紧。API 是 `scrollByRows(n)`（滚轮每格滚一行）；切换标签页或查询会把行重置为 0。滚动条滑块保持原生 12×15 尺寸：只有 `--if-scroller-top` 在滑块未占用的 97 px 内移动，`maxScrollRow` 为 0 时使用 `scroller_disabled`。`columns`/`rows` 让使用不同面板图集形状的宿主也能保持计算正确。

### 解锁模式

`unlockable: true` 复刻原页面的“只显示已有物品”过滤。解锁列表由宿主通过 `isUnlocked(id)` 提供；预设会：

- 给谓词拒绝的物品加上变暗的 `__lock` 覆盖层（`data-locked="true"`、`is-locked`），并拒绝它们在所有拾取路径上的操作（左键、右键、中键、Shift 和数字键）；
- 在界面装饰中加入复选框（标题左侧；搜索标签页上移到搜索框旁），勾选后把锁定物品整个从网格中隐藏；
- 过滤变化时把行重置为 0，并通过 `showOnlyUnlocked` / `setShowOnlyUnlocked` 报告状态（后者同步复选框，非 unlockable 时是空操作）。

`unlockable` 为 false 时从不查询 `isUnlocked`；旧接口 `mode: 'unlocked'` 隐含同样的拾取限制（但没有复选框）。

### 点击语义

每个目录槽在菜单里都是 `picker` 槽，每个生存/快捷栏槽都是绑定的 `slot`，销毁槽是 `destroy` 槽。菜单实现原版创造模式规则：

| 携带的光标 | 输入 | 结果 |
|---|---|---|
| 空 | 左键 / 右键 | 取一个 |
| 空 | 中键 / Shift + 左键 | 取一整堆，不做路由 |
| 相同物品 | 左键 | 光标加一个（上限 64） |
| 相同物品 | 右键 | 从光标销毁一个 |
| 不同物品 | 左键 | 销毁整个光标堆叠 |
| 不同物品 | 右键 | 从光标销毁一个 |
| 任意 | 在选择槽上按数字键 `1`–`9` | 把该快捷栏槽位设为选择槽物品的一整堆 |
| 任意 | 点击销毁槽 | 丢弃携带的堆叠 |

目录永远不会被消耗。`onPick` 在点击**已经作用之后**触发：拾取为 `'take'`，销毁为 `'destroy'`；宿主用它播放音效、做分析，以及自己镜像光标。

`unlockable` 开启时，显示锁定物品的选择槽是惰性的：所有拾取路径（左键、右键、中键、Shift、数字键）都会被拒绝，直到 `isUnlocked` 接受该物品。双击绑定的生存/快捷栏槽位会像原版一样收集匹配的玩家堆叠；虚拟结果/输出槽位被排除在扫描之外，选择槽也不是物品栏槽位，因此不会凭空生成任何东西。

### 按标签页的快速移动

Shift 点击行为取决于当前标签页，这正是 `Menu.setQuickMove` 存在的理由——菜单在其整个生命周期内保留同一组槽位，而预设在标签页切换时替换提供者（`syncMenu`）：

| 活动标签页 | 快速移动的槽位 | 结果 |
|---|---|---|
| 生存物品栏 | 快捷栏物品 | 移入 `main.*` |
| 生存物品栏 | 主物品栏物品 | 移入 `hotbar.*` |
| 其他所有标签页 | 快捷栏 / 主物品栏物品 | 销毁（背后没有生存物品栏） |
| 所有标签页 | 目录选择槽 | 一整堆放到光标上，不做路由 |

预设从不向宿主的物品栏安装快速移动规则：堆叠 id 属于宿主，但策略（“生存标签页移动，其他标签页删除”）是创造界面的，因此它留在菜单里。

### 工具提示

每个槽位——选择槽、绑定槽、销毁槽——都向 document 的 `TooltipManager` 注册 `() => menu.describe(slotId)`，因此整个页面只有一个工具提示，销毁槽在玩家携带物品时仍能解释自己。GUI 缩放变化时，预设会调用 `tooltips.setScale(next)`。

### 尚存的缺口

本页上一版把整套交互模型都列为缺失，那已不再成立。仍然为真的部分是：

- **没有已保存快捷栏的数据源。** `hotbar` 持久标签页没有可读写的已保存快捷栏组，因此它只渲染面板图集、标题和始终可见的快捷栏行，没有已保存快捷栏的网格。（`hotbar.N` 槽位是实时玩家快捷栏，与生存标签页共享。）
- **没有管理员物品池。** 管理员标签页被显示时，是一个空的 9×5 选择槽网格。
- **预设本身不镜像光标。** 预设把拾取作用到 `menu.cursor` 并通过 `onPick` 报告，但不绘制手持物品层。想要原版手持物品的宿主，为同一个光标挂上 document 的 `CursorLayer`（或使用 `SlotBinding`）；`onPick` 仍然是给自绘宿主的钩子。
- **生存行有多满，取决于你给的物品栏。** 不传 `inventory` 时预设拥有一个空状态，因此这些行一开始是空的。
- **解锁列表是宿主数据。** 预设中没有持久化的解锁存储；`isUnlocked` 是你拥有的谓词，而仅显示过滤是预设本地的会话状态。
- 管理员图标是 `barrier`，因为原版的 `command_block` 不在 26.4 物品目录里。

## 配方书预设

`createRecipeBookPreset(options)` 把原版配方书做成与宿主无关的面板：147×166 的书、五个挂在左侧的分类标签页、81×14 搜索框、仅可合成开关、5×4 网格、翻页器，以及“该结果的其他配方”弹窗。

```ts
import { createRecipeBookPreset } from '@itemframe/presets';

const book = createRecipeBookPreset({
  index: app.recipes.index,
  environment: { createIcon, resolveImageUrl, locale: app.locale },
  station: 'minecraft:crafting_table',
  canCraft: (recipe) => canCraftFromInventory(recipe),
  // 没有 inventory/gridSlots：placement 默认是 'host'，由 onFill 执行填充。
  onFill: (recipe) => book.model.placeInto(inventory, gridSlots),
});
document.body.append(book.el);
book.fitTo(container);
```

或者让预设自己应用原站的放置策略——同时提供 `inventory` **和** `gridSlots` 就会默认选中 `placement: 'preset'`，不必显式写出：

```ts
const book = createRecipeBookPreset({
  index: app.recipes.index,
  environment,
  inventory,
  gridSlots: ['craft.0', 'craft.1', 'craft.2', 'craft.3', 'craft.4',
    'craft.5', 'craft.6', 'craft.7', 'craft.8'],
});
```

### 选项

| 选项 | 默认值 | 含义 |
|---|---|---|
| `index` | — | 要浏览的 `RecipeIndex`（必需） |
| `environment` | — | `UiEnvironment`（必需）；图标回退到文字，缺少 `resolveImageUrl` 表示没有精灵图 |
| `station` | `'minecraft:crafting_table'` | 显示其配方的站点；熔炉/烟熏炉站点使用火焰版过滤精灵 |
| `columns` / `rows` | `5` / `4` | 可见网格；更大的网格保留编写原点与 25 px 间距，会溢出 147 px 的画面 |
| `tags` | `index.tags` | 用于原料匹配和预设放置策略的标签展开 |
| `filter` | 无 | 在分页之前应用的额外谓词 |
| `canCraft` | 恒为 `true` | 驱动仅可合成开关、槽位边框和不可合成虚影；不传时每个配方都算可合成 |
| `onFill(recipe)` | 无 | 放置回调：`'host'` 模式每次点击都调用，`'preset'` 模式每个成功周期调用一次 |
| `showCounts` | `false` | 在配方图标上绘制结果数量角标；原版书只显示图标，所以这是可选项 |
| `placement` | 提供 `inventory` 和至少一个 `gridSlots` id 时 `'preset'`，否则 `'host'` | 由谁应用放置策略，见下 |
| `inventory` | — | `'preset'` 策略读写所用的物品栏；与 `gridSlots` 一起提供时会选中 `'preset'` |
| `gridSlots` | — | `'preset'` 策略使用的行优先合成网格槽位 id；长度决定形状（4 → 2×2，9 → 3×3） |
| `storageSlots` | 玩家物品栏槽位 | 在归还被顶替的网格物品、统计原料时算作存储的槽位 |
| `stackLimit` | 物品栏的 resolver | 向已占用网格格子再添加一套时的按物品堆叠上限 |
| `onOpenFurnace()` | 无 | 为兼容性接受；预设**不渲染熔炉快捷按钮**（打开熔炉是宿主的职责） |
| `scale` | `environment.scale ?? 1` | 初始统一缩放 |
| `tabs` | `DEFAULT_RECIPE_BOOK_TABS` | 五个分类标签页，通过 `itemframe.recipe_book.category.*` 键命名；保持五个，标签条放不下更多 |

书的文案通过 [`uiText`](ui.md#界面文案i18n) 本地化：过滤和翻页字符串来自库的 `UI_TEXT` 表，书名、搜索框和多配方数量行来自它自己的 `itemframe.recipe_book.*` 规格，另加原版 `gui.recipebook.moreRecipes` 提示，五个默认标签页名来自 `itemframe.recipe_book.category.*`（英文/中文回退；资源包可以覆盖任意键）。宿主传入自己的 `tabs` 时可以直接给纯文本标签，此时会原样使用。

### 返回值

| 成员 | 含义 |
|---|---|
| `el` | 根元素；由 CSS 预留缩放后的 `147×166` 占位（`calc(147px * var(--if-scale))`），内层 `__book` 元素持有变换 |
| `model` | `RecipeBookModel`；用它来 `placeInto`、`select`、`setCategory`、`setQuery` |
| `setScale(scale)` | 重新缩放；忽略非有限/非正值 |
| `fitTo(container, maxScale = 4)` | 适配书，夹紧到 `0.25 … maxScale` |
| `setCraftableOnly(on)` | 切换仅可合成过滤（绿色对勾）；默认**开启** |
| `craftableOnly` | 当前开关状态 |
| `refresh()` | 重新运行 `canCraft`（经由 `model.invalidateFilters()`）并重绘 |
| `dispose()` | 丢弃监听器、工具提示注册、图标、定时器和根元素；模型被封存 |

### 布局

每个编写坐标都在私有的 `LAYOUT` 表里，并注明它来自原 CSS 规则或 `recipe-book-view.js` 的哪一行，因此这个移植版可以与源页面逐项对比，而不是靠信任。与创造菜单一样，运行时把几何数据发布为自定义属性（`--if-x`、`--if-y`、`--if-w`、`--if-h`、`--if-tab-index`、`--if-texture`、`--if-filter-texture` 等），由 `.if-preset-recipe-book__*` 规则负责具体像素。

| 部件 | 几何 | 来源 |
|---|---|---|
| 书 | `147 × 166` | `.recipe-book` |
| 标签页 | `35 × 27`，首个 `y = 3`，间距 27 px，`x = -30`（选中 `-32`） | `.recipe-tab(.selected)`、`recipe-book-view.js:89` |
| 标签图标 | 16×16，`y = 5`；单图标居中于 `x = 9`，双图标在 `3` 与 `14` | `.recipe-tab-icon(.single/.left/.right)` |
| 搜索 | `(25, 13)`，`81 × 14`，内边距 3/1，边框 1 px | `.recipe-search` |
| 仅可合成开关 | `(110, 12)`，`26 × 16`（原生精灵尺寸，绝不拉伸） | `.recipe-filter` |
| 网格 | `(11, 31)`，间距 25 px，格子 25×25，图标 `(4, 4)` 16×16 | `.recipe-button`、`.recipe-icon.front`、`recipe-book-view.js:117-118` |
| 翻页器 | 上一页 `x = 38`，下一页 `x = 93`，`y = 137`，12×17；页码 `y = 141`，宽 147 | `.recipe-page-button(.previous/.next)`、`.recipe-page-number` |
| 备选配方弹窗 | 24×24 按钮，间距 25 px，内边距 8 px，九宫格边框 4 px，4 列（超过 16 条时 5 列）；每个按钮是一个 3×3 原料预览（迷你间距 7 px，图标缩放 0.375） | `.recipe-overlay(-button)`、`recipe-book-view.js:498-515`、`appendMiniIcon` |

根元素有 `overflow: visible`，因为分类标签页挂在左边缘之外；`el` 是 `role="dialog"` 且带 `data-preset="recipe-book"`。

### 行为

- **标签页。** 五个默认值：搜索、装备、建筑方块、杂项、红石（`DEFAULT_RECIPE_BOOK_TABS`）。它们以模型的分类 id 为键；全配方标签页（`category: null`）清除分类并聚焦搜索框。点击该站点没有的分类会被拒绝，上一个标签页保持选中。默认标签名通过 `uiText()` 从 `itemframe.recipe_book.category.*` 键解析（英文/中文回退，资源包可覆盖），因此原站只有中文的标签现在只是 `zh` 回退；传入 `tabs` 可以整体替换标签条。悬停使用亮度滤镜，因为 26.4 资源包有 `tab`/`tab_selected` 但没有 `tab_highlighted` 精灵。
- **搜索。** 通过模型（`setQuery`）在配方 id、组、分类以及输出/副产物 id 上过滤。
- **仅可合成开关。** 调用 `model.setFilter`（清空缓存、回到第 0 页并重新分页），并切换 `filter_enabled` / `filter_disabled`（熔炉/烟熏炉站点用 `furnace_filter_*` 变体）。悬停时使用 26.4 的 `filter_enabled_highlighted` / `filter_disabled_highlighted` 精灵，资源包缺少它们时回退到 `brightness(1.12)` 滤镜。它根据 `canCraft` 为每个配方显示绿色对勾 / 灰色叉的槽位边框。
- **翻页器。** 标签为 `page+1 / maxPage+1`；到两端时箭头隐藏，单页时标签隐藏。悬停切换为 `page_forward_highlighted` / `page_backward_highlighted`，同样带亮度回退。
- **所有工具提示都走 document 的 `TooltipManager`。** 标签名、上一页/下一页按钮、仅可合成开关、配方格子和备选配方选项都向共享管理器注册提供者，因此它们画出的框与物品槽位一致，而不是第二个私有工具提示。由多个配方产出的结果会多出两行 lore：灰色 `itemframe.recipe_book.recipe_count`（`共 X 个配方`）和白色 `gui.recipebook.moreRecipes` 提示。单配方结果两行都不显示。备选配方弹窗的选项描述同一个结果，也带同样两行。
- **不可合成的配方在列表里变暗，真正的虚影在格子里。** 仅可合成过滤关闭时，`canCraft` 为 `false` 的格子仍然可见并带静态的 `__recipe-uncraftable` 类（`data-craftable="false"`），样式表把它调暗——这只是提示。真正的虚影预览（原页面的 `showGhost`）发生在点击时：材料不足导致放置失败，预设会调用 `onGhostRecipe(placements)`，传入配方的槽位/物品列表（网格槽 + `resultSlot`）；之后放置成功或需要撤销时传 `null`。宿主用 `ScreenPreset.showGhostRecipe` 把它画出来（内部是 `ScreenView.setDisplayStack(...)`）：槽位保留真实物品、显示预览物品并带上 `.if-slot.is-ghost`（红+白半透明覆盖）。在屏幕任意位置按下指针都会清除全部虚影（`clearGhostRecipe`）。
- **点击即放置。** 左键选中配方（预设调用 `model.select`），然后要么调用 `onFill(recipe)`（宿主放置），要么执行放置策略（预设放置）。**没有长按手势**，也没有思索计时器：按住指针不会发生任何事，点击立即放置。解释配方是宿主的职责（例如打开 `InstructionPlayer`）。
- **数量角标是可选项。** `showCounts: false`（默认）时配方格子只显示结果图标，与原页面完全一致；格子工具提示仍会报告堆叠数量。`showCounts: true` 会添加 `__recipe-count` 角标，其他行为不变。
- **备选配方弹窗。** 右键配方会列出所有产出相同结果的配方，可合成的在前，每个都是 24×24 按钮。每个按钮是一个 **3×3 原料网格预览**：有序配方裁剪到非空包围盒，并且只在小于网格一半时居中（因此 2×2 靠左上，与原版一致）；无序/烹饪配方按顺序摆放原料，每个原料画一个迷你图标。按钮背景是 `crafting_overlay` 精灵，烹饪变体用 `furnace_overlay`（资源包缺少时用灰色平面）。弹窗被夹紧在面板内，可用时使用 `overlay_recipe` 九宫格边框，并拥有自己的图标和工具提示注册，直到关闭（选择变体、点击外部、Escape 或下一次渲染）。
- **物品栏变化后刷新。** 模型缓存过滤后的列表；移动物品后调用 `refresh()`，让仅可合成视图重新求值。

### 放置策略

同时提供 `inventory` 和至少一个 `gridSlots` id 时，`placement` 默认是 **`'preset'`**，开箱即复现原页面的行为；否则默认是 **`'host'`**（没有网格就没有可放置的目标）。

`placement: 'host'` 保留原契约：书选中配方并调用 `onFill(recipe)`；宿主填充自己的网格，通常用 `model.placeInto`。

`placement: 'preset'` 把原站的合成网格策略移进预设。它需要 `inventory` 和 `gridSlots`（否则构造时抛异常），按以下顺序工作：

1. **网格里已经是这个配方** → 再添加**一套**：每个已占用的格子加一，每格从存储中取一个该格自己的物品。若任一格子达到堆叠上限或存储不足，点击会在**改动任何东西之前**被拒绝，因此重复点击意味着“每格准备两次合成”，而不是空操作。
2. **网格里是别的配方** → 先把每个网格堆叠放回存储，再填入一套新配方。
3. **新填充在原料不足时是全有或全无。** 在 `placeInto` 执行**之前**会先对照存储检查 `canPlaceRecipe`；原料不足时网格里不会放入任何东西（被顶替的物品留在存储中）。
4. `onFill(recipe)` **每个成功周期触发一次**，绝不按内部步骤触发。

归还网格是尽力而为：已经移入存储的物品会留在那里；如果某个被顶替的堆叠放不下，这一轮会失败，但不会丢失任何东西。结果槽、输出槽和网格本身永远不会被用作存储。

### 偏差

- **熔炉快捷按钮已移除。** 旧重写版在面板右下角画了一个 24×24 按钮；原站没有这条规则，因此预设不再渲染它。`onOpenFurnace` 仅为 API 兼容而接受——打开熔炉现在是宿主的职责。
- **悬停精灵取决于资源包。** 预设优先使用真正的 26.4 `*_highlighted` 精灵，旧资源包上回退到 `brightness()`；标签页悬停从来没有高亮精灵，始终使用亮度滤镜。
- **长按手势已移除。** 旧重写版在 900 ms 停留后触发 `onPonder` 并抑制随后的点击。原页面只在点击时放置配方，因此预设不再有计时器，也没有 `onPonder` / `ponderHoldMs` 选项；如果需要解释，从宿主打开一个 `InstructionPlayer`。
- **默认标签名是翻译过的。** 原来的中文标签现在是 `itemframe.recipe_book.category.*` 键的 `zh` 回退；传入 `tabs` 可以换成别的标签条。

## 样式预设

所有预设规则都在一张静态样式表 `@itemframe/presets/style.css` 中。规则沿用 `@itemframe/ui` 的同一契约（见[样式契约](ui.md#样式契约)）：视觉规则位于 `@layer itemframe`，JS 提供只有它知道的取值的自定义属性（坐标、解析后的精灵 URL、滚动条移动量、标签页翻页），并用类/data 属性表示状态（`data-visible`、`aria-selected`、`[disabled]`、`data-locked`、`data-hovered`、`data-highlight` 等）。旧的 `style.left` / `style.width` / `style.backgroundImage` 内联写入已经移除，因此页面只要在库之后加载一张样式表，就能重设或换肤任何部件。

### 加载样式表

预设不再注入 CSS：两个面板的全部规则都位于 `@itemframe/presets/style.css`（由 `src/presets.css` 构建为 `dist/presets.css`）。与 render 和 UI 样式表一起、每个 document 加载一次：

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
```

原生 ESM 宿主用 `<link rel="stylesheet">` 链接 `dist/presets.css`（模块脚本不能 import CSS）；自行抓取 CSS 文本的宿主调用 `@itemframe/ui` 的 `injectStylesheet(document, cssText)` 挂载，用 `removeStylesheet` 移除。

不再有任何预设样式导出：`injectPresetStyles`、`removePresetStyles`、`ensureCreativeStyles`、`ensureRecipeBookStyles`、`creativeCss`、`recipeBookCss`、`CREATIVE_STYLES_KEY` 和 `RECIPE_BOOK_STYLES_KEY` 都随运行时组装一起移除了。由于文件是静态的，热重载意味着换掉链接的样式表——如果文本是你自己挂载的，则先调用 `removeStylesheet` 再调用 `injectStylesheet`。也没有类前缀钩子需要在此之后重新注入：前缀固定为 `if-`。

### 类命名

每个面板一个 BEM 块，所有选择器都限定在块内：

| 块 | 部件 |
|---|---|
| `.if-preset-creative` | `__layer`、`__shell`、`__pager`、`__page-label`、`__page-button`、`__stage`、`__panel`、`__title`、`__search`、`__grid`、`__main`、`__hotbar`、`__tab`、`__tab-icon`、`__scroller`、`__scroller-handle`、`__slot`、`__slot-highlight`、`__lock`、`__destroy`、`__only-toggle`、`__only-label`、`__only-input` |
| `.if-preset-recipe-book` | `__book`、`__background`、`__icon-fallback`、`__tabs`、`__tab`、`__tab-icon`、`__search`、`__filter`、`__grid`、`__recipe`、`__recipe-icon`、`__recipe-count`、`__recipe-uncraftable`、`__pager`、`__page-button`、`__page-label`、`__alternatives`、`__alternatives-option`、`__alternatives-grid`、`__alternatives-cell` |

创造栏搜索框的凹陷斜面是静态 `box-shadow: inset …` 规则（`:focus` 时更强），不是内联样式，因此宿主可以移除或换主题。解锁复选框/开关同样由 CSS 定尺寸和定位（`data-mode` 把它移到搜索框旁），JS 只拥有 `checked` / `data-visible` 状态。

两个根节点还带有共享的 `.if-preset` 标记类；配方书设置 `data-preset="recipe-book"`，创造栏根节点是 `.if-preset-creative`。创造栏的部件规则是两级类（`.if-preset-creative .if-preset-creative__panel`），因此能压过共享 UI 样式表的单类规则；配方书部件则是各自块内唯一命名的单类元素。

### 覆盖

```css
/* 替换仅可合成过滤按钮的图片。预设把默认 URL 作为自定义属性写在书根节点上；
   在按钮上声明会压过继承来的值，不需要 !important。 */
.if-preset-recipe-book__filter {
  --if-filter-texture: url("/packs/my-flame.png");
  --if-filter-texture-highlighted: url("/packs/my-flame-hovered.png");
}

/* 替换创造栏面板图集。URL 通过 --if-texture 到达；这条规则替换声明，保留变量默认值。 */
.if-preset-creative__panel {
  background-image: url("/packs/my-panel.png");
  background-size: 512px 512px;
}

/* 移动配方书标签页。运行时写的是 --if-x，不是 left，因此 left 会胜出。 */
.if-preset-recipe-book__tab {
  left: -24px;
}
```

运行时用 `--if-x`/`--if-y` 定位部件、用 `--if-w`/`--if-h` 设置尺寸。当这类变量内联写在同一个元素上时，覆盖规则计算出的属性（`left`、`width`、`background-image`）而不是变量——页面设置的变量压不过内联自定义属性。同理，缩放应通过 JS 驱动（`scale` 选项、`setScale`、`fitTo`），而不是 CSS。

## 另见

- [预设](presets.md) —— `ScreenDefinition`、熔炉模拟、数据模型
- [GUI 系统](ui.md) —— `ScreenView`、`SlotWidget`、`TooltipManager`、`CursorLayer`、字体
- [物品栏](inventory.md) —— `Menu`、`Cursor`、点击矩阵
