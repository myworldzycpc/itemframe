# @itemframe/recipes

[English](README.md)

ItemFrame 的配方数据与合成数学：把数据包解析成规范化索引，将配方与合成网格匹配，填充网格，检查物品依赖图，并求解确定性的合成方案。

- ESM，零运行时依赖（只有 `@itemframe/core`）。
- 对普通数据的纯函数：没有 DOM、没有时钟、没有随机数。
- 源码与 `dist` 一起发布，通过 `source` 条件使用。

## 把包解析成索引

```ts
import { buildRecipeIndex } from '@itemframe/recipes';

const index = buildRecipeIndex({
  recipes: {
    'recipe/oak_planks.json': {
      type: 'minecraft:crafting_shapeless',
      ingredients: ['#minecraft:oak_logs'],
      result: { id: 'minecraft:oak_planks', count: 4 },
    },
  },
  tags: { 'minecraft:oak_logs': ['minecraft:oak_log', 'minecraft:oak_wood'] },
});

index.byOutput.get('minecraft:oak_planks'); // 生产物品的配方
```

配方 id 来自文件路径，因此 `recipe/oak_planks.json` 变成 `minecraft:oak_planks`。支持有序、无序、烹饪、切石、锻造和 `crafting_special_*` 配方；未知类型变成 `custom`。

## 匹配与放置

```ts
import { findRecipes, placeRecipe } from '@itemframe/recipes';

const grid = { width: 3, height: 3, slots: [/* (string | null)[][] */] };
const matches = findRecipes(index, grid); // [{ recipe, mirrored }]

const result = placeRecipe({
  recipe: matches[0].recipe,
  grid: { width: 3, height: 3 },
  getStack: (x, y) => null, // stack | null
  setStack: (x, y, stack) => {}, // 写回
  tags: index.tags,
  consume: (id, count) => count, // 实际拿了多少
});
result.missing; // [{ option: 'minecraft:oak_planks', count: 3 }]
```

`matchRecipe` 匹配单个配方，`canPlaceRecipe` 在不修改的情况下检查，`maxCrafts` 限定配方在当前库存下能放多少次。

## 依赖图

```ts
import { buildRecipeGraph } from '@itemframe/recipes/graph';

const graph = buildRecipeGraph(index);
graph.findCycles();                         // Tarjan SCC，确定性的
graph.reachableFrom(['minecraft:oak_log']); // 可以从种子物品合成
graph.classify('minecraft:wooden_pickaxe'); // 可合成 | 无配方 | 环 | 不可获得
graph.topologicalOrder();                   // 依赖靠前
```

## 规划器

```ts
import { planCrafting, formatPlan } from '@itemframe/recipes/planner';

const plan = planCrafting(index, {
  targets: [{ id: 'minecraft:wooden_pickaxe', count: 1 }],
  stock: new Map([['minecraft:oak_log', 2]]),
  chooseRecipe: (item, recipes) => undefined, // optional override
});

plan.steps;     // 拓扑序：木板 → 木棍 → 镐
plan.base;      // 总的基本材料（在库存之前）
plan.missing;   // 基本减去库存
plan.leftovers; // 生产过剩，默认后续步骤重用
formatPlan(plan); // 确定性、人类可读的文本
```

## 补丁

`applyRecipePatches(index, [{ id, name, enabled, priority, data }])` 对索引应用有序的 upsert/delete（`null` 删除），返回 `{ index, applied, errors, warnings }`；引入无法解决的环的补丁会被拒绝。

## 许可证

MIT。
