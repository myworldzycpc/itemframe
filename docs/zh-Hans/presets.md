# 预设界面（Presets）

`@itemframe/presets` 包含原版界面、熔炉模拟、创造模式物品栏、配方书和合成计算器。几何数据位于 `src/definitions.ts`，是普通的 `ScreenDefinition` 数据；行为位于 `screens.ts` 和四个模型里。创造模式物品栏和配方书还各有一个完整的 DOM 面板（`creative-inventory.ts`、`recipe-book-preset.ts`），见 [presets-ui.md](presets-ui.md)；它们的界面装饰是静态 CSS，位于 `@itemframe/presets/style.css`（由 `src/presets.css` 构建）。

两条规则塑造了这个包：

- **数据优先。** 每个界面都是 `ScreenDefinition` 对象，因此宿主可以给界面换皮或扩展它，而无需继承任何东西。
- **模型不碰 DOM。** 数据模型和 `createScreenModel` 从不接触 DOM；`createScreenPreset` 和具体预设工厂在它们之上叠加 `ScreenView` + `Menu` + `SlotBinding`。

## 内置界面

`builtinScreens()` 返回全部十六个定义；下表的槽位数在带玩家物品栏的界面里包含那 36 个槽位。

| `id` | `texture` | 槽位 | 显著行为 |
|---|---|---|---|
| `minecraft:inventory` | `minecraft:gui/container/inventory` | 46 | 盔甲列、2×2 网格 + 结果、副手；带合成提供者 |
| `minecraft:crafting_table` | `minecraft:gui/container/crafting_table` | 46 | 3×3 网格 + 结果；带合成提供者 |
| `minecraft:furnace` | `minecraft:gui/container/furnace` | 39 | 输入/燃料/输出；熔炉模拟（`smelting`），火焰/进度条两个进度挂件 |
| `minecraft:blast_furnace` | `minecraft:gui/container/blast_furnace` | 39 | 熔炉模拟（`blasting`） |
| `minecraft:smoker` | `minecraft:gui/container/smoker` | 39 | 熔炉模拟（`smoking`） |
| `minecraft:stonecutter` | `minecraft:gui/container/stonecutter` | 38 | 一个输入、一个结果；无提供者 |
| `minecraft:smithing` | `minecraft:gui/container/smithing` | 40 | 模板/基础/附加/结果；无提供者 |
| `minecraft:anvil` | `minecraft:gui/container/anvil` | 39 | 两个输入、一个结果；未建模经验消耗 |
| `minecraft:grindstone` | `minecraft:gui/container/grindstone` | 39 | 两个输入、一个结果；无提供者 |
| `minecraft:loom` | `minecraft:gui/container/loom` | 40 | 旗帜/染料/图案/结果；无提供者 |
| `minecraft:cartography_table` | `minecraft:gui/container/cartography_table` | 39 | 地图/纸/结果；无提供者 |
| `minecraft:brewing_stand` | `minecraft:gui/container/brewing_stand` | 41 | 燃料/原料 + 3 个瓶子；没有酿造模拟 |
| `minecraft:dispenser` | `minecraft:gui/container/dispenser` | 45 | 3×3 工作站网格 |
| `minecraft:shulker_box` | `minecraft:gui/container/shulker_box` | 45 | 3×3 工作站网格 |
| `minecraft:hopper` | `minecraft:gui/container/hopper` | 41 | 5 个槽位；`size` 是 `[176, 133]` |
| `minecraft:chest` | `minecraft:gui/container/generic_54` | 90 | `rows` 参数（默认 6），`size` 为 `[176, 114 + rows*18]` |

几何数据按原版 176×166 的 GUI 网格（`GUI_W`、`GUI_H`）编写，槽距为原版的 18 px，这正是预设槽位能与真实 GUI 纹理逐像素对齐的原因。界面标题和 GUI 内标签都是基于原版 `container.*` 键（带英文回退）的 `translate` 组件，因此 `zh_cn` 包会显示中文标题，而不是写死的英文字符串。全部十六个内置定义都设置了 `titleHidden: true`，因为原版把站点名作为 label 挂件画在 GUI **内部**；否则 `ScreenView` 也会在面板上方再画一次名字——“合成”出现两次正是这样来的。`title` 仍然保留：它既是无障碍名称，也供自绘标题栏的宿主使用。内置定义都不声明 `textureSize`，因此每个图集在加载时测量；知道自己资源包的宿主可以声明它来跳过解码。熔炉家族定义还声明两个裁剪精灵进度挂件：`furnace.lit`（火焰，向上生长）和 `furnace.cook`（箭头，向右生长）；`createFurnacePreset` 会在每次 tick 时通过 `--if-progress` 从模拟中填充它们。

**没有引擎的界面上，结果槽位只用于显示**：`createScreenModel` 只为合成网格和熔炉家族界面安装结果提供者，因此例如铁砧的结果槽位会一直为空，除非你自己提供行为。

定义还导出 `playerSlots()`、`buildGrid()`、`defaultQuickMove()`、`MAIN_SLOT_IDS`、`HOTBAR_SLOT_IDS`、`ARMOR_SLOT_IDS`，以及十六个界面工厂：`playerInventoryScreen()`、`craftingTableScreen()`、`furnaceScreen(kind)`、`stonecutterScreen()`、`smithingScreen()`、`anvilScreen()`、`grindstoneScreen()`、`loomScreen()`、`cartographyScreen()`、`brewingScreen()`、`dispenserScreen(texture)`、`shulkerScreen()`、`hopperScreen()` 和 `chestScreen(rows)`，外加 `builtinScreens()`。

## 组合预设

`createScreenModel(definition, options)` 是不碰 DOM 的那一半：它从定义构建 `InventoryState`（以及适用时的 `FurnaceSimulation`）。`createScreenPreset(definition, options)` 再叠加交互层：`ScreenView`、物品栏之上的 `Menu`（或 `options.menu`）以及 `SlotBinding`：

```ts
import { craftingTableScreen, createScreenPreset } from '@itemframe/presets';

const preset = createScreenPreset(craftingTableScreen(), {
  recipeIndex: index,        // enables the crafting result provider
});

document.body.append(preset.view.el);
const changed = preset.tick(1);   // no-op for static screens
preset.inventory.set('craft.0', ['minecraft:oak_planks', 3]);
preset.dispose();                  // disposes binding, view and owned inventory
```

`ScreenPresetOptions`：

| 选项 | 含义 |
|---|---|
| `inventory` | 复用已有状态而不是构建一个（见下文） |
| `items` | 新建物品栏的初始内容 |
| `limits` | 新建物品栏的 `StackLimitResolver` |
| `recipeIndex` | 合成结果和熔炉熔炼所用的配方数据 |
| `fuel` / `smelt` / `furnaceStackLimit` / `fuelResidue` | 覆盖熔炉查询、输出上限和燃料容器 |
| `environment` | `UiEnvironment`（document、图标工厂、URL 解析器、locale、缩放、字体） |
| `getScale` | 浮动层使用的有效 GUI 缩放；由 `GuiLayer` 缩放界面时转发给 `SlotBinding` |
| `menu` | 用这个 `Menu` 代替默认的普通菜单来绑定 |
| `ponder` | 转发给 `SlotBinding` 的共享 `PonderPrompt`（悬停提示 + 按住思索进度条） |
| `onToggleRecipeBook` | 在容器左上角显示原版配方书开关，按下时调用它 |
| `onInteraction` | 每次用户交互后以 `{ slotId?, kind }` 调用 |

`menu` 选项是“槽位并非全部绑定到容器”的界面的接缝：传入带 `picker`/`destroy`
槽位的 `Menu`（见 [inventory.md](inventory.md#菜单槽位物品选择槽与销毁槽)），预设会原样绑定它，包括它的快速移动提供者。不传 `menu` 时，预设会在
`model.inventory` 之上构建一个“每个定义一个槽位”的普通菜单，并且该菜单的快速移动提供者会**在每次 Shift 点击期间临时把本屏自己的 `definition.quickMove` 规则安装到物品栏上**，调用结束后恢复原有规则。这就是为什么一个没有规则的共享物品栏仍然能按玩家当前查看的界面来路由。视图仍然从 `model.inventory.get` 读取槽位堆叠，因此自定义菜单的选择槽虽然可交互，但预设不会绘制它们——给视图一个 `widgetFactory`、由宿主刷新它们，或者对目录类界面使用独立面板（`createCreativeInventoryPreset`）。

`onToggleRecipeBook` 刻意是可选项：没有关联配方书的工作台不该显示一个死按钮。按钮是原版 20×18 精灵，位于编写网格的 `(5, 5)`，悬停时切换到
`recipe_book/button_highlighted`，而 `preset.setRecipeBookOpen(open)` 会翻转 `aria-pressed`，并在书打开时把它下移一个像素。

当 `readCraftingGrid(definition)` 或 `readFurnaceIo(definition)` 找到网格/槽位时，界面就算“有引擎支撑”。有引擎支撑的界面**可以借用已有物品栏**：`createScreenModel` 会检查该状态包含定义声明的每个槽位（否则抛出 `ItemFrameError`，code 为 `core/invalid-argument`，消息里列出缺失的 id），并通过 `setResultProvider` 挂上自己的结果提供者——堆叠留在原地，不发生复制。静态界面同样可以借用物品栏，但只读取其中的堆叠。

借用有两点容易忽略的后果：

- **快速移动路由跟随当前界面。** 使用默认预设菜单时，预设只在每次 Shift 点击前后临时安装本屏的 `definition.quickMove` 规则，然后恢复之前的规则，因此没有规则集的共享物品栏仍会按玩家当前查看的界面路由。用自定义 `menu` 创建的界面则使用那个菜单的提供者；不经过预设菜单、直接调用 `inventory.quickMove` 的宿主仍需为活动界面设置状态规则。
- **提供者是“安装”而非“推送”。** 在同一个状态上打开第二个有引擎的界面会覆盖第一个的提供者。关闭时用 `inventory.setResultProvider(preset.resultProvider)` 恢复。

路由和提供者都暴露在每个预设上：

| 成员 | 含义 |
|---|---|
| `view` | 渲染出的 `ScreenView` |
| `binding` | 把指针/键盘输入接到 `menu` 上的 `SlotBinding` |
| `menu` | 绑定层驱动的 `Menu`（通过 `options.menu` 自定义，否则是默认菜单） |
| `setRecipeBookOpen(open)` | 在开关按钮上反映关联配方书的打开状态（没有 `onToggleRecipeBook` 时是空操作） |
| `quickMoveRules` | `definition.quickMove` 的规范化、冻结副本（没有时为 `[]`） |
| `resultProvider` | 本界面安装的结果提供者；静态界面为 `undefined` |

`createScreenModel`（不依赖 DOM 的那一半）暴露 `definition`、`inventory`、
`furnace`、`quickMoveRules`、`resultProvider`、`tick` 和 `dispose`；它没有
`menu`，因为菜单属于交互层。

`tick(ticks)` 推进熔炉，把输入/燃料堆叠同步回物品栏，并在有可见变化时返回 `true`；即使只有输出槽位变化，预设也会刷新视图和进度挂件。

## 在多个界面间共享一个物品栏

`createSharedInventory(definitions, options?)` 构建一个 `InventoryState`，其槽位是多个界面槽位的**并集**，因此工作台和熔炉覆盖层共享的玩家物品栏是同一个状态——在一个界面移动物品，另一个界面立刻可见。

```ts
import {
  createFurnacePreset,
  createCraftingTablePreset,
  createSharedInventory,
  craftingTableScreen,
  furnaceScreen,
} from '@itemframe/presets';

const inventory = createSharedInventory([craftingTableScreen(), furnaceScreen('furnace')], {
  items: { 'main.0': ['minecraft:oak_planks', 32] },
});

const crafting = createCraftingTablePreset({ inventory, recipeIndex });
const furnace = createFurnacePreset('furnace', { inventory, recipeIndex });

// 激活熔炉覆盖层：它的菜单按熔炉自己的规则路由 Shift 点击，
// 并且它的结果提供者被安装到共享状态上。
inventory.setResultProvider(furnace.resultProvider);

// 关闭时恢复工作台界面的提供者。默认预设菜单不需要切换规则——
// 每次点击时它们会自己安装本屏的规则。
inventory.setResultProvider(crafting.resultProvider);
```

共享状态拥有**一个光标**，因此无论同时挂载多少个界面，玩家恰好携带一个堆叠。两个预设都绑定到它（`menu.cursor === inventory.cursor`），document 的 `CursorLayer` 只镜像一次；打开覆盖层永远不会产生第二个手持物品。快速移动不同：共享状态构建时不带规则，每个预设的默认 `Menu` 只在一次 Shift 点击期间安装本屏的 `definition.quickMove` 规则（结束后恢复之前的规则）。因此切换活动界面就切换了路由，无需重新安装。为每个界面构建自定义 `Menu` 并通过 `options.menu` 传入的宿主，提供的是那个菜单的 `quickMove`；直接调用 `inventory.quickMove` 的宿主则需为活动界面设置状态规则。

选项：`items`（初始内容）、`limits`、`hotbar`（槽位 id；默认是各定义 hotbar 槽位的并集）、`offhand`（默认取第一个声明了副手槽的定义）。重复槽位 id 保留第一次出现的 container/role。共享状态构建时**不带快速移动规则**——预设的默认菜单会在每次 Shift 点击时提供各屏自己的规则——也不带结果提供者，宿主仍需按活动的有引擎界面安装它。`setQuickMoveRules`、`setResultProvider` 以及 `Cursor`/`Menu` 模型的细节见 [inventory.md](inventory.md)。

## 合成结果提供者

结果槽位是虚拟的。`createCraftingProvider` 根据 `flags.crafting`（或 `craft.*` id）构建它：

- `get(resultSlot)` 在每次读取时重新运行 `findRecipes(recipeIndex, grid, { kinds: ['shaped', 'shapeless'], limit: 1 })`，因此结果总是与当前网格匹配，而无需订阅事件。
- `consume(resultSlot)` 从**每个非空的网格格子**移除一个单位。
- 多数量原料的无序配方没有被建模：消耗规则是每个被占用的格子消耗一个物品。

没有 `recipeIndex` 时，提供者返回 `null`，结果槽位保持为空。

## 熔炉模拟

`FurnaceSimulation` 是一个由 tick 驱动的状态机。它拥有三个堆叠（`input`、`fuel`、`output`），以及 `burnTime`、`burnTotal`、`cookProgress`、`cookTotal` 和 `experience`；`lit` 和 `canSmelt` 是派生的 getter。

时间规则：

- 一个 tick 消耗一个 tick 的燃料，烹饪在每个燃烧 tick 中恰好推进一个 tick——一块煤（`1600` tick）正好完成八次 `200` tick 的熔炼；
- 燃料只在空闲时、且存在输入物品时才消耗；没有配方的输入仍然会点燃燃料；
- 当前燃料耗尽时，剩余的燃烧时间就没了（不结转）；最后一个输入物品被消耗后，燃烧仍会继续；
- 输出槽位无法接收结果时（物品不同，或已达堆叠上限），烹饪会暂停，而不是产出后丢失；
- `tick(ticks)` 对数量向下取整，忽略负数/非有限值；燃料残留会返回一个容器（岩浆桶 → 默认返回桶）。

燃料和熔炼数据都是注入的，因此该包保持独立于包数据：

```ts
import { FurnaceSimulation, createFuelLookup, createSmeltLookup } from '@itemframe/presets';
```

`createFuelLookup(options?)` 按优先级解析燃烧时间：显式 `overrides` → 精确的原版表（煤/木炭 1600、岩浆桶 20000、烈焰棒 2400、木棍 100、干海带块 4001）→ `#minecraft:coals`（1600）/ `#minecraft:logs_that_burn`（300）→ 路径启发式（`*_planks`/`*_log`/`*_wood` 300，五种 `wooden_*` 工具 200）→ `0`。传入 `tagMembers` 可把真实的包标签合并到内置的 `DEFAULT_FUEL_TAGS` 之上。

`createSmeltLookup(index, { kinds?, station? })` 为烹饪配方注册每个具体的原料选项（标签已展开）；某个输入的第一个配方胜出。默认值是 `COOK_TIMES`：熔炼 200、高炉 100、烟熏 100、营火 600 tick。

`createFurnacePreset(kind, options)` 构建一个熔炉界面并断言其模拟；熔炼查询通过 `cookingKindsFor(kind)` 限定。

熔炉定义声明了 [ui.md](ui.md) 中介绍的两个裁剪精灵 `progress` 挂件：`furnace.lit`（火焰）和 `furnace.cook`（箭头）。预设会在每次 `tick` 时更新它们，即使堆叠没有变化——`furnace.lit` 为 `burnTime / burnTotal`（空闲时为 0），`furnace.cook` 为 `cookProgress / cookTotal`——因此视觉状态总是跟随模拟。

## 创造模式物品栏

`CreativeInventoryModel({ tabs, locale?, initialTab? })` 是一个标签条加上 9×5 分页、可搜索的目录。`CREATIVE_COLUMNS = 9`、`CREATIVE_ROWS = 5`、`CREATIVE_PAGE_SIZE = 45`；`tabs[i].items` 可以是 id 或堆叠，每个条目都会规范化为单个单位。对应的 DOM 面板是 `createCreativeInventoryPreset`，见 [presets-ui.md](presets-ui.md)。

**规范**创造标签数据是包里的 `index/creative-tabs.json`（`{ id, title?, icon?, items }`）；`data/creative-tabs.json` 只是 `itemframe-cli pack build --creative-tabs <file>` 的可选构建时输入，形状相同。`title` 是翻译键，默认 `itemGroup.<id>`；`icon` 默认标签页首个物品；`items` 是物品 id；数组顺序就是显示顺序。`op` 保留给管理员物品并追加在最后；预设把它映射到管理员持久标签页。预设本身接收 `CreativeTab[]`（运行时类型的 `title` 是 `TextComponent`、`items` 是 `string | ItemStack`），因此宿主把 `title` → `{ translate: title }`、`icon` → 物品 id、`items` → id 列表。见[创造模式物品栏预设](presets-ui.md#创造模式物品栏预设)。

```ts
import { CreativeInventoryModel } from '@itemframe/presets';

const model = new CreativeInventoryModel({
  tabs: [{ id: 'building_blocks', title: { text: 'Building Blocks' }, items: ['minecraft:stone'] }],
  locale: app.locale,
});
model.events.on('changed', ({ reason, page, itemCount }) => render(model.items, model.maxPage));
model.setQuery('dia');       // prefix matches first, then substring
model.setTab('building_blocks');
model.nextPage();
model.dispose();
```

搜索对物品 id、其路径和本地化名称不区分大小写；前缀匹配排在子串匹配之前，过滤在标签页内是稳定的。`setQuery` 重置到第 0 页，`setPage` 夹紧，`setTab` 接受 id 或索引，`iconFor(tab)` 返回标签页的图标（或它的第一个物品）。`changed` 携带 `reason: 'tab' | 'query' | 'page'`、`tabId`、`page`、`query` 和 `itemCount`。

DOM 预设不对目录分页：它从 `filteredItems` 渲染一个*行窗口*（`scrollRow`/`scrollByRows`），让滚动条和滚轮每次揭示一行。模型的 page API 仍可供想要分页渲染的宿主使用，但 `createCreativeInventoryPreset` 使用的是行窗口。

## 配方书

`RecipeBookModel({ index, station?, columns = 4, rows = 5, initialCategory?, initialQuery?, filter? })` 是 `RecipeIndex` 之上一个经过过滤、分页的浏览器。对应的 DOM 面板是 `createRecipeBookPreset`，见 [presets-ui.md](presets-ui.md)。

- 分类派生自 `categoryOfRecipe(recipe)`：`category` → `group` → 工作站路径。标签是 `categoryTitle(id)`（`itemframe.category.<id>`，回退到人性化的路径）。
- 搜索文本包含配方 id、组、分类以及输出/副产物 id——刻意不包含原料 id。
- `filter` 是调用方提供的谓词，在**分页之前**应用；模型不拥有物品栏，所以“玩家能不能合成这个”属于这里。`setFilter(predicate | null)` 替换它（清空缓存并回到第 0 页），`invalidateFilters()` 重新运行它而不改变页码，并把越界的页码夹紧——宿主物品栏变化后用它。
- `select(recipe | id | null)`、`setPage`/`nextPage`/`previousPage`、`setStation`、`setCategory`、`setQuery`；`grid`、`pageRecipes`、`recipeCount`、`categories` 和 `selected` 是可读状态。
- `placeInto(inventory, gridSlots, { tags?, stackLimit?, allowReplace? })` 用 `placeRecipe` 放置选中的配方并返回其 `PlaceResult`（没有选中时返回 `null`）。网格形状由槽位数量推断（方形，否则一行）。物品只从存储槽位取——绝不从网格本身，也绝不从 `result`/`output` 槽位取。
- `changed` 携带 `reason: 'station' | 'category' | 'query' | 'page' | 'select' | 'filter'`、过滤器、页、`recipeCount` 和 `selectedId`；`dispose()` 丢弃监听器，之后模型会抛异常。

## 计算器模型

`CalculatorModel` 是 `planCrafting` 之上一个有状态的壳：它保存目标和库存，并把方案暴露为摘要和扁平表格行。

```ts
import { CalculatorModel } from '@itemframe/presets';

const calc = new CalculatorModel({
  index,
  targets: ['minecraft:wooden_pickaxe'],
  stock: { 'minecraft:oak_log': 3 },
});
calc.add('minecraft:stick', 4);
const plan = calc.run();
render(calc.toRows(), calc.summary);
```

修改方法有 `add`、`remove`、`setCount`（`0` 表示移除）、`setTargets`、`clearTargets`、`setStock`（`number` 或 `'infinite'`；`0` 表示移除）、`removeStock`、`clearStock`。任何编辑都会让方案失效：`plan` 变为 `null`，`summary` 在再次调用 `run()` 之前保持 `null`——这是刻意的，因为给用户已经改过的输入显示旧数字，比什么都不显示更糟。

`toRows()` 以稳定顺序返回 `CalculatorRow`：先是 `step`（带 `recipeId`、`crafts`、`outputs`），然后 `base`、`missing`、`leftover`、`unresolved`；每组内的材料 id 都排序。`summary` 包含 `steps`、`crafts`、`base`、`leftovers`、`missing`、`unresolved` 以及逐物品映射。`changed` 携带 `reason: 'target' | 'stock' | 'run' | 'reset'`、目标快照和 `hasPlan`。

## 添加你自己的界面

界面即数据。在 `@itemframe/ui` 中，`ScreenDefinition` 是：

```ts
interface ScreenDefinition {
  id: string;                    // namespace:path
  title?: TextComponent;
  titleHidden?: boolean;         // 跳过自动窗口标题（GUI 内 label 已命名）
  texture?: string;              // GUI background texture id
  size?: readonly [number, number];        // authored pixels, default 176×166
  textureSize?: readonly [number, number]; // source sheet size, measured when omitted
  slotOrigin?: readonly [number, number];
  slots: readonly SlotPlacement[];    // { id, x, y, role?, container?, readOnly? }
  widgets?: readonly WidgetDefinition[]; // label | image | button | custom | progress
  quickMove?: readonly { sources: string[]; targets: string[][] }[];
  flags?: Readonly<Record<string, unknown>>; // crafting / furnace / host tags
}
```

`titleHidden: true` 会跳过 `ScreenView` 原本要画在面板上方的自动窗口标题。原版把站点名作为 label 挂件放在 GUI 内部，因此每个内置定义都设置了它；没有这个 label 的自定义界面可以让标题保持可见。无论是否隐藏，`title` 都仍然有用——它是对话框的无障碍名称。

三个背景字段是交给 CSS 的输入，而不是 JS 写入的声明：`texture` 变成 `--if-texture`，`size` 变成 `--if-screen-w` / `--if-screen-h`（缩放后占位与 `.if-gui` 的框），`textureSize` 变成 `--if-texture-size`。容器图集是 256×256、GUI 画面在左上角，因此背景是**裁剪**而不是拉伸；`textureSize` 是可选的——省略时会从加载后的图片测量（多一次解码），声明它可以跳过这次解码。完整契约见 [ui.md](ui.md#样式契约)。

```ts
import type { ScreenDefinition } from '@itemframe/ui';
import { createItemFrame, buildGrid, defaultQuickMove } from 'itemframe';

const custom: ScreenDefinition = {
  id: 'mymod:crusher',
  title: { text: 'Crusher' },
  texture: 'mymod:gui/container/crusher',
  size: [176, 166],
  slots: [
    { id: 'crusher.input', x: 56, y: 17, role: 'input', container: 'station' },
    { id: 'crusher.output', x: 116, y: 31, role: 'result', readOnly: true, container: 'station' },
    ...buildGrid('main', 9, 3, 8, 84),
    ...buildGrid('hotbar', 9, 1, 8, 142),
  ],
  quickMove: defaultQuickMove(['crusher.input'], 'crusher.output'),
};

const app = await createItemFrame({ packs, screens: [custom] });
app.registerScreen(custom);                    // or register later
document.body.append(app.openScreen('mymod:crusher').el);
```

预设层只有在定义声明了 `flags.crafting`（`{ width, height, slots, result }`）或 `flags.furnace`（`{ input, fuel, output, kind }`）时，才把该定义视为有引擎支撑——对于手工构建的定义，等价的 `craft.*` id / 槽位角色也可以。没有这些，界面就是静态槽位布局：手势仍然有效，但不会出现结果。要无 DOM 模型，用 `createScreenModel(definition, options)`；要完整渲染，用带 `UiEnvironment` 的 `createScreenPreset`。

## 覆盖原版界面

用同一个 id 注册定义：应用的注册表以 `duplicatePolicy: 'replace'` 创建，因此最后注册的胜出。展开内置定义以保留其几何数据，只改一个字段：

```ts
import { craftingTableScreen } from '@itemframe/presets';

app.registerScreen({ ...craftingTableScreen(), texture: 'mymod:gui/container/crafting_table_dark' });
```

每个工厂都返回新对象，因此修改返回的定义永远不会影响其他界面。如果覆盖移除了 `flags.crafting`，界面就失去结果提供者（变成静态）；如果重命名了槽位，通过 `openScreen(..., { inventory })` 借用的物品栏必须已经包含这些新 id，否则构造会抛异常。

## 释放

`ScreenModel.dispose()` 释放它自己创建的物品栏，宿主提供的则不动；安装在被借用物品栏上的结果提供者会保留，因此在丢弃预设前先恢复上一个界面的提供者。`ScreenPreset.dispose()` 按 binding、view、model 的顺序释放；预设从不释放 `preset.menu`，因为宿主可能通过 `options.menu` 传入并继续使用它。`CreativeInventoryModel`、`RecipeBookModel` 和 `CalculatorModel` 都有 `dispose()` 用于释放各自的事件发射器；每个模型在释放后都会抛异常，而不是静默无操作。DOM 预设（`createCreativeInventoryPreset`、`createRecipeBookPreset`）还会释放它们的图标、工具提示、定时器、内嵌模型，以及创造菜单的 `Menu`。
