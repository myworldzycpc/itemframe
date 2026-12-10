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
| `screens.ts` | `createScreenModel`（状态）和 `createScreenPreset`（状态 + 视图） | 仅预设 |

## 用法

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

`createScreenModel` 为声明了 `flags.crafting` 的定义安装结果提供者：结果槽位由网格内容通过 `findRecipes` 计算，取走它会从每个非空网格格子消耗一个物品（原版有序配方规则）。熔炉定义得到一个实时的 `FurnaceSimulation`，其输入/燃料槽位在每次 `tick()` 时与物品栏同步。`createPlayerInventoryPreset`、`createCraftingTablePreset` 和 `createFurnacePreset` 是 `createScreenPreset` 的薄封装。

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

## 限制

- 配方的 `duration` 被信任；默认值是 200 / 100 / 100 / 600 tick。
- 数量 `count > 1` 的无序原料不受逐格消耗规则建模。
- 盔甲/副手槽位接受任何物品；装备谓词需要物品数据。
- 有引擎支撑的界面必须自己构建物品栏；传入 `inventory` 会抛异常。
