# @itemframe/presets

[English](README.md)

ItemFrame 中可玩的界面：`src/definitions.ts` 里的 16 个原版 GUI 定义，以及让它们工作的行为——熔炉模拟、创造模式物品栏、配方书、合成计算器和无 DOM 的界面工厂。运行时依赖：`@itemframe/core`、`@itemframe/inventory`、`@itemframe/recipes` 和 `@itemframe/ui`。

## 模块

| 模块 | 作用 | DOM |
| --- | --- | --- |
| `definitions.ts` | 原版 `ScreenDefinition` 数据（坐标、槽位、快速移动） | 否 |
| `furnace.ts` | 燃料表、熔炼查询和 `FurnaceSimulation` tick 循环 | 否 |
| `creative.ts` | `CreativeInventoryModel`：标签页、9×5 分页、排序搜索 | 否 |
| `recipe-book.ts` | `RecipeBookModel`：分类、搜索、分页、`placeInto` | 否 |
| `calculator.ts` | `CalculatorModel`：目标 + 库存 → 方案、摘要、表格行 | 否 |
| `screens.ts` | `createScreenModel`（状态）和 `createScreenPreset`（状态 + 视图 + 菜单） | 仅预设 |
| `creative-inventory.ts` | `createCreativeInventoryPreset`：195×216 的创造菜单 | 是 |
| `recipe-book-preset.ts` | `createRecipeBookPreset`：147×166 的配方书 | 是 |
| `presets.css` | 两个面板的静态样式表（发布为 `@itemframe/presets/style.css`） | 否 |

## 用法

面板的视觉规则是静态 CSS：使用打包器时，把 `@itemframe/presets/style.css` 与 render 和 UI 样式表一起导入（见[样式](#样式)）。

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
```

```ts
import { createFurnacePreset, createScreenModel, furnaceScreen } from '@itemframe/presets';

// 浏览器：一个由配方索引驱动的已渲染、可点击的熔炉
const furnace = createFurnacePreset('furnace', { recipeIndex });
document.body.append(furnace.view.el);
setInterval(() => furnace.tick(1), 50);

// Node / 测试：完全没有 DOM 的相同屏幕
const model = createScreenModel(furnaceScreen('furnace'), { recipeIndex });
model.inventory.set('furnace.input', ['minecraft:iron_ore', 3]);
model.inventory.set('furnace.fuel', ['minecraft:coal', 1]);
model.tick(200);
model.inventory.get('furnace.output'); // { id: 'minecraft:iron_ingot', count: 1 }
```

## 熔炉规则

一个 tick 消耗一个 tick 的燃料；只有燃烧时才推进烹饪。燃料只在熔炉空闲**且**存在输入物品时消耗，并给出完整的燃烧时间。一块煤（1600 tick）正好熔炼八个 200 tick 的物品；最后一个输入物品消失后燃烧仍继续。输出槽位无法接收结果时，烹饪暂停（不是重置）。岩浆桶会在燃料槽留下空桶；传 `fuelResidue` 可以改变这一点。

## 界面工厂

`createScreenModel` 为声明了 `flags.crafting` 的定义安装结果提供者：结果槽位由网格内容通过 `findRecipes` 计算，取走它会从每个非空网格格子消耗一个物品（原版有序配方规则）。熔炉定义得到一个实时的 `FurnaceSimulation`，其输入/燃料槽位在每次 `tick()` 时与物品栏同步，燃烧/烹饪比例会填充 `furnace.lit` / `furnace.cook` 进度挂件。`createPlayerInventoryPreset`、`createCraftingTablePreset` 和 `createFurnacePreset` 是 `createScreenPreset` 的薄封装。

`createScreenPreset` 再叠加交互层：`ScreenView`、`Menu`（或通过 `options.menu` 传入的那个）以及 `SlotBinding`。选择槽/销毁槽和快速移动都在 `preset.menu` 上；`options.onToggleRecipeBook` 会在容器左上角加上原版 20×18 配方书开关，`preset.setRecipeBookOpen(open)` 反映它的打开状态。

有引擎的界面可以**借用**物品栏而不是自己构建：模型会检查状态包含定义声明的每个槽位，并通过 `setResultProvider` 安装自己的结果提供者。用 `createSharedInventory(definitions)` 构建共享状态（多个界面槽位的并集）。共享状态构建时不带快速移动规则：每个预设的默认 `Menu` 只在一次 Shift 点击期间安装本屏的 `definition.quickMove` 规则，因此路由跟随活动界面，无需重新安装规则。不经过预设菜单、直接调用 `inventory.quickMove` 的宿主仍需为活动界面调用 `inventory.setQuickMoveRules(preset.quickMoveRules)`。活动容器变化时切换 `inventory.setResultProvider(preset.resultProvider)`。共享状态只有**一个光标**，因此每个界面显示同一个携带堆叠。`getScale` 和 `onInteraction` 会转发给 `SlotBinding`（当 `GuiLayer` 缩放界面时用 `getScale: () => layer.scale`），`options.ponder` 转发共享的 `PonderPrompt`。

## 创造模式物品栏与配方书预设

`createCreativeInventoryPreset({ tabs, environment, inventory?, unlockable?, onPick, ... })` 和 `createRecipeBookPreset({ index, environment, canCraft, onFill, showCounts?, placement?, ... })` 是建立在上述模型之上的自包含、可交互 DOM 面板。点击经由带共享 `Cursor` 的 `Menu` 路由，槽位是 `SlotWidget`，工具提示来自 document 级的 `TooltipManager`。创造菜单重建原站的 195×216 布局（可翻页标签条、按行滚动的物品网格、固定尺寸滚动条滑块、持久标签页、可绑定的生存/快捷栏行、创造模式选择槽点击矩阵、按标签页切换的快速移动提供者、销毁槽，以及可选的解锁模式和“只显示已有物品”过滤）；配方书重建 147×166 的书（五个分类标签页、5×4 网格、带高亮精灵与不可合成虚影的仅可合成开关、3×3 原料预览与两行多配方工具提示的备选配方弹窗、点击放置，以及同时提供 `inventory` + `gridSlots` 时默认 `'preset'` 的自我放置策略）。配方书没有长按手势：点击即选中并放置，所有文案（包括通过 `itemframe.recipe_book.category.*` 命名的标签页和原版 `gui.recipebook.moreRecipes` 提示）都走 `uiText`；数量角标通过 `showCounts` 选择加入（原页面不显示数量）。

创造预设只接收 `CreativeTab[]`，自己不读取数据文件。运行时的规范来源是包里的 `index/creative-tabs.json`（`{ id, title?, icon?, items }`，由 CLI 从精选的 `data/creative-tabs.json` 或启发式分类器写出）；把每个条目映射为 `{ id, title: { translate: title }, icon, items }`。`title` 是翻译键，默认 `itemGroup.<id>`；`icon` 默认第一个物品；`op` 是保留的管理员目录；数组顺序就是显示顺序。完整文档：`docs/zh-Hans/presets-ui.md`。

## 配方书与计算器

```ts
const book = new RecipeBookModel({ index, station: 'minecraft:crafting_table' });
book.select('minecraft:crafting_table');
const result = book.placeInto(state, ['craft.0', /* … */ 'craft.8']);
if (!result.placed) showMissing(result.missing); // 确切的“需要多 N 个 X”

const calc = new CalculatorModel({ index, targets: ['minecraft:stick'] });
calc.setStock('minecraft:oak_planks', 4);
calc.run();
calc.summary; // steps / crafts / base / missing / leftovers
calc.toRows(); // 给表格的行：step, base, missing, leftover, unresolved
```

物品只从存储槽位取；编辑目标或库存会让方案失效，直到再次调用 `run()`。

## 样式

创造模式物品栏和配方书的视觉规则都在一张静态样式表 `@itemframe/presets/style.css`（由 `src/presets.css` 构建）中。它们不内联 `left`/`width`/`background-image`，也不在运行时注入 CSS。与 render 和 UI 样式表一起加载一次即可：

```ts
import '@itemframe/render/style.css';
import '@itemframe/ui/style.css';
import '@itemframe/presets/style.css';
```

原生 ESM 宿主用 `<link rel="stylesheet">` 链接 `dist/presets.css`（模块脚本不能 import CSS）；自行抓取文本的宿主可以调用 `@itemframe/ui` 的 `injectStylesheet(document, cssText)`，并用 `removeStylesheet(document)` 移除。规则位于 `@layer itemframe`，JS 用自定义属性提供动态取值（坐标、解析后的精灵 URL、滚动条移动量、标签页翻页），用类/data 属性表示状态。

类命名是每个面板一个 BEM 块：`.if-preset-creative__panel`、
`.if-preset-creative__tab`、`.if-preset-recipe-book__filter`、
`.if-preset-recipe-book__grid` 等（两个根节点还带有 `.if-preset`）。

```css
/* 替换仅可合成过滤按钮的图片。预设把默认 URL 作为自定义属性写在书根节点上，
   因此在按钮上声明会赢得层叠。 */
.if-preset-recipe-book__filter {
  --if-filter-texture: url("/packs/my-flame.png");
  --if-filter-texture-highlighted: url("/packs/my-flame-hovered.png");
}

/* 替换创造栏面板图集。 */
.if-preset-creative__panel {
  background-image: url("/packs/my-panel.png");
  background-size: 512px 512px;
}
```

热重载意味着换掉链接的样式表——如果文本是你自己挂载的，则先 `removeStylesheet` 再 `injectStylesheet`。不再有内置的 ensure/重新注入辅助函数，中间也没有 `setClassPrefix` 步骤：前缀固定为 `if-`。完整变量表、类清单和覆盖注意事项见 `docs/zh-Hans/presets-ui.md#样式预设`。

## 限制

- 配方的 `duration` 被信任；默认值是 200 / 100 / 100 / 600 tick。
- 数量 `count > 1` 的无序原料不受逐格消耗规则建模。
- 盔甲/副手槽位接受任何物品；装备谓词需要物品数据。
- 有引擎的界面可以借用物品栏，但它必须包含定义声明的每个槽位，否则构造会抛出 `ItemFrameError`（`core/invalid-argument`）。用 `createSharedInventory` 构建并集。
- 创造模式物品栏预设的“已保存的快捷栏”标签页没有已保存快捷栏数据源（只显示始终可见的快捷栏行），管理员标签页是空的选择槽网格，而且预设只把拾取作用到 `menu.cursor`、不绘制手持物品层（挂上它的 `CursorLayer` 或使用 `onPick`）。见 `docs/zh-Hans/presets-ui.md`。
