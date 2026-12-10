# 配方与规划器（Recipes and the planner）

`@itemframe/recipes` 把配方数据解析成一种规范形状，匹配并填充合成网格，构建物品依赖图，并应用运行时补丁。`@itemframe/recipes/planner`（从根包重新导出）求解“给定我拥有的东西，我该合成什么、按什么顺序？”——对普通数据做纯计算，没有 DOM/时钟/随机数。

## `Recipe` 规范形式

```ts
interface Recipe {
  id: string;                    // namespace:path，从文件路径派生
  station: ResourceLocation;     // minecraft:crafting_table, minecraft:furnace, ...
  kind: RecipeKind;              // shaped | shapeless | smelting | ... （判别式）
  ingredients: Ingredient[];     // 消耗的输入
  outputs: RecipeOutput[];       // 产生的物品，总是一个列表
  layout?: (string | null)[][];  // 仅形状：符号列表，null = 空单元格
  key?: Record<string, Ingredient>; // 仅形状：符号 -> ingredient
  catalysts?: Ingredient[];      // 让配方可用但不消耗
  byproducts?: RecipeOutput[];   // 额外必然/概率性输出
  group?: string; category?: string; duration?: number; experience?: number;
  mirrorable?: boolean;          // 仅形状；默认 true
}

interface Ingredient { options: string[]; count: number }  // ids 和/或 "#ns:tag"
interface RecipeOutput { id: string; count: number; chance?: number }
```

这个模型里有四个决定很重要：

| 决定 | 原因 |
|---|---|
| `outputs` 是数组 | 一种物品有很多配方（每种木板都有四个变体），而且存在多输出机器 |
| `ingredients[].options` 是集合 | 标签、`{"item": [...]}` 列表和候选都表示“其中任意一个” |
| `catalysts` 单独列出 | 工作台、熔炉或锻造模板不像木板那样被消耗 |

对于有序配方，解析器把重复符号压平进 `ingredients[].count`，同时 `layout`/`key` 保留网格用于匹配；`Recipe.kind` 是判别字段。

## 解析

```ts
import { parseRecipe } from '@itemframe/recipes';

const recipe = parseRecipe(rawJson, { id: 'minecraft:oak_planks', strict: false });
// null instead of throwing when the JSON cannot be a recipe
```

它对*形状*（旧式写法）刻意宽容，对*含义*严格（有序布局使用了 `key` 中不存在的符号会被拒绝）。

| 原版 `type` | `kind` | 工作站 | 备注 |
|---|---|---|---|
| `minecraft:crafting_shaped` | `shaped` | `crafting_table` | `pattern`（字符串行或字符数组）、`key`、可选的 `mirrorable` |
| `minecraft:crafting_shapeless` | `shapeless` | `crafting_table` | `ingredients` 可以是一个原料或数组 |
| `minecraft:smelting` | `smelting` | `furnace` | `cookingtime`/`cooking_time`/`time`/`duration`、`experience`/`xp` |
| `minecraft:blasting` / `smoking` / `campfire_cooking` | `blasting` / `smoking` / `campfire_cooking` | `blast_furnace` / `smoker` / `campfire` | 相同的烹饪字段 |
| `minecraft:stonecutting` | `stonecutting` | `stonecutter` | 单个 `ingredient`，可选的 `time`/`duration` |
| `minecraft:brewing` | `brewing` | `brewing_stand` | 通用 `ingredients`/`results` 字段；没有药水逻辑 |
| `minecraft:smithing_transform` | `smithing_transform` | `smithing_table` | `base`+`addition` 被消耗，`template` 是催化剂，`base` 也是催化剂 |
| `minecraft:smithing_trim` | `smithing_trim` | `smithing_table` | 没有 `outputs`（外观类）；`template` 是催化剂，`pattern` 变成 `group` |
| `*:crafting_special_*`、`crafting_decorated_pot` | `special` | `crafting_table` | 声明式描述符，没有原料/输出 |
| 其他任何格式良好的类型 | `custom` | 配方 `type` 的 id | 保留通用原料/输出；`strict` 模式下改为丢弃 |

接受的写法包括 `"ns:item"`、`"#ns:tag"`、`{"item": ...}`、`{"id": ...}`、`{"tag": ...}`、它们的数组，以及带 `count`/`chance` 的结果字符串；`normalizeIngredient`/`normalizeOutput` 已导出。

## 构建索引

```ts
import { buildRecipeIndex } from '@itemframe/recipes';

const index = buildRecipeIndex({
  recipes: {
    'data/minecraft/recipe/oak_planks.json': {
      type: 'minecraft:crafting_shapeless', ingredients: ['#minecraft:oak_logs'],
      result: { id: 'minecraft:oak_planks', count: 4 },
    },
  },
  tags: { 'minecraft:oak_logs': ['minecraft:oak_log', 'minecraft:oak_wood'] },
});
```

`deriveRecipeId(path)` 接受 `recipe/oak_planks.json`、`data/minecraft/recipe/oak_planks.json` 和 `oak_planks.json`（都得到 `minecraft:oak_planks`）；开头的一段会成为命名空间。`buildRecipeIndex` 在解析前对路径排序，因此结果不依赖文件系统顺序。选项：`strict`、`keepOutputless`（默认丢弃无输出的配方，`special`/`smithing_trim` 除外）和 `onError({ id, message })`。

`expandTags(rawTags, onError)` 递归展开嵌套标签、去重并排序成员、用一条诊断切断标签环，并在 `MAX_TAG_DEPTH = 64` 处停止。得到的 `RecipeIndex` 视为不可变：

| 字段 | 含义 |
|---|---|
| `schema`、`recipes` | 索引格式版本；按稳定文件顺序排列的规范化配方 |
| `byOutput` / `byStation` | 输出 id（包括副产物）→ 产出它的配方；工作站 → 配方 |
| `tags` | 裸标签 id → 完全展开、排序后的成员 id |
| `items` | 任何地方提到过的所有物品 id，已排序 |

`createRecipeIndex(recipes, tags, schema?)` 从已经规范化的配方重建派生映射；补丁用它来避免重新解析。

## 匹配

```ts
import { findRecipes, matchRecipe } from '@itemframe/recipes';

const grid = { width: 3, height: 3, slots: [[null, null, null], [null, null, null], [null, null, null]] };
findRecipes(index, grid, { station: 'minecraft:crafting_table', limit: 10 });
// [{ recipe, mirrored: false }, ...]
matchRecipe(recipe, grid, index.tags);  // false for non-grid kinds
```

- 只有 `shaped` 和 `shapeless` 参与；对熔炉配方 `matchRecipe` 返回 `false`，`findRecipes` 默认按索引顺序处理这两类。
- **有序（Shaped）**：布局和网格都裁剪到各自的非空包围盒，因此 2×2 配方可以匹配 3×3 网格的任意角落。之后尺寸必须完全一致，空图案格必须为空，每个符号通过 `key` 解析为与格子匹配的原料。正常布局放不下时，会尝试镜像布局，除非 `recipe.mirrorable === false`。
- **无序（Shapeless）**：原料展开成 `count` 个单位，按二分图匹配（回溯，优先约束最多的单位），因此重复项、标签和格子顺序都能处理。标签通过 `index.tags` 展开；`ingredientMatches(spec, itemId, tags)` 已导出，空格子永远不匹配。

## 放置

`placeRecipe` 是一键“填满这个网格”的原语，采用回调而不是自己持有网格类型：

```ts
import { placeRecipe } from '@itemframe/recipes';

const result = placeRecipe({
  recipe, grid: { width: 3, height: 3 },
  getStack: (x, y) => null, setStack: (x, y, stack) => {},
  tags: index.tags, stackLimit: 64, countItem: (id) => 0,
  consume: (id, count) => count, allowMirror: true, allowReplace: false,
});

result.placed;      // true when nothing is missing
result.missing;     // [{ option: 'minecraft:oak_planks', count: 3 }, ...] sorted
result.mirrored;    // true when the mirrored layout was used
result.placedItems; // units actually written
```

- 兼容的已有堆叠会在使用空槽位之前先被补满，所选的偏移量会复用最多的单位；不兼容的格子会被跳过（或在 `allowReplace: true` 时覆盖）。失败会给出精确数量而不是布尔值：缺失的多选原料会报告为 `'a | b'`。
- `canPlaceRecipe` 执行同样的分析但不调用 `consume`；`maxCrafts` 给出当前库存下每种原料能支持合成次数的上界（这是展示用的辅助函数，忽略被多个原料共享的物品，对无输入配方返回 `Infinity`——真正求解合成的是规划器）。

## 依赖图

```ts
import { buildRecipeGraph } from '@itemframe/recipes/graph';

const graph = buildRecipeGraph(index);
graph.findCycles();                          // [[a, b], ...] deterministic
graph.reachableFrom(['minecraft:oak_log']);  // Set of obtainable items
graph.classify('minecraft:wooden_pickaxe');  // 'craftable'
graph.topologicalOrder();                    // dependencies first
```

节点是物品 id；一条边 `A → B` 表示“A 的某个配方可能消耗 B”。标签展开为每个成员，多选原料展开为每个候选，自环会保留，因为配方消耗自身物品是真实存在的环。

| 方法 | 契约 |
|---|---|
| `nodes`、`edges` | 排序后的物品 id 和邻接表 |
| `dependenciesOf(item)` / `dependentsOf(item)` | 直接邻居，未知时为空 |
| `stronglyConnectedComponents()` / `componentOf(item)` | 迭代式 Tarjan；成员/分量已排序，索引稳定，未知时为 `-1` |
| `findCycles()` / `isCyclic(item)` | 非平凡 SCC 和自依赖 |
| `topologicalOrder(items?)` | Kahn 算法；对永远无法就绪的节点抛出 `ItemFrameError`，code 为 `recipe/cycle` |
| `reachableFrom(seeds)` | BFS 解锁：当输入组中的每个组都有可获得的选项时，配方解锁；种子视为可获得 |
| `classify(item)` | `craftable`、`no-recipe`、`cycle` 或 `unobtainable` |

## 补丁

包覆盖*文件*；补丁覆盖已构建索引上的*语义*：

```ts
import { applyRecipePatch } from '@itemframe/recipes';

const { index: patched, applied, errors, warnings } = applyRecipePatch(index, {
  id: 'fix-mod-recipe', name: 'Fix broken mod recipe', enabled: true, priority: 10,
  data: { 'mymod:broken_thing': null, 'mymod:fixed_thing': { /* full Recipe */ } },
});
```

- 补丁按 `(priority asc, id asc, input order)` 应用；两个补丁触及同一配方时，后面的赢。值是完整的 `Recipe` 对象，其 `id` 必须与键一致，或 `null` 表示删除。删除未知配方会警告。
- 每个补丁都会针对前一状态校验；被拒绝的补丁跳过，其余仍然应用。错误携带 `{ patch, recipe, message }`。
- 启用 `validateCycles`（默认 `true`）时，引入无法通过替代配方解决的物品依赖环的补丁会被拒绝；`applyRecipePatches(index, patches, { validateCycles: false })` 可退出该行为。
- 在一个补丁中删除所有配方会被拒绝；重复的补丁 id 警告；输入索引永远不会被修改，返回的是新索引。

## 规划器

```ts
import { planCrafting, formatPlan, planTotals } from '@itemframe/recipes/planner';

const plan = planCrafting(index, {
  targets: [{ id: 'minecraft:wooden_pickaxe', count: 2 }],
  stock: new Map([['minecraft:oak_log', 3]]),   // number or 'infinite'
});
```

| 选项 | 默认值 | 含义 |
|---|---|---|
| `targets` | 必填 | 要产出的物品；重复项合并，顺序规范化 |
| `stock` | 空 | `number \| 'infinite'` 的 `Map` 或 record |
| `chooseRecipe` | 启发式 | 返回 `null` 表示不展开（只收集），`undefined` 表示回退 |
| `reuseLeftovers` | `true` | 复用向上取整合成产生的多余产物 |
| `maxDepth` / `maxNodes` | `128` / `10000` | 展开深度和配方展开数量上限 |
| `allowCycles` | `false` | 允许依赖自身 SCC 的配方 |

求解器逐个处理物品请求：消耗库存、复用剩余物，然后展开所选配方，向上取整合成次数并汇总盈余：

| 字段 | 含义 |
|---|---|
| `steps` | 按依赖顺序排列的合成操作；输入先于消费者 |
| `base` | 扣除库存前的毛基础材料需求 |
| `stockUsed` | 方案消耗的库存 |
| `leftovers` | 结束时仍未使用的多余产物 |
| `missing` | `base - stockUsed`，下限为 0 |
| `unresolved` | 未求解物品的 `{ id, reason, detail }` |
| `warnings` | 非致命提示（概率性输出、降级求解、环） |

- **库存语义。** `number` 或 `'infinite'`；`-1` 这个魔法值已经移除。拥有某物品总是优于合成它。
- **确定性。** 目标和库存键会规范化并排序，配方按 id 排序，默认选择依次按未解决输入最少、基础材料最少、配方 id 最小来定。所有输出映射按键排序：相同的索引和选项每次运行都产生相同的方案。
- **环。** 消耗自身 SCC 中物品的配方会被避开。如果某个目标的所有配方都绕回自身，该目标变为 `unresolved`，原因为 `cycle`；对于中间物品，这种情况会静默地变成基础材料加一条警告。
- **预算。** `maxNodes`/`maxDepth` 耗尽会添加一条 `unresolved` 记录和一条警告；绝不会挂起或抛异常。
- **输出。** 只有保证产出的输出才计入（没有 `chance`，或 `chance >= 1`）；概率性副产物产生警告。未解决的原因有 `no-recipe`、`cycle`、`depth`、`budget`、`blocked`。
- **步骤顺序。** 对所选实例做 Kahn 算法；平局保持创建顺序。步骤级环（理论上只能通过剩余物到达）会追加剩余部分并附带警告。

这取代了旧计算器 3 秒的重试循环——它不断尝试配方直到时间耗尽：同一个问题可能得到不同答案，而困难配方会失败。感知 SCC 的展开没有超时，并且可复现。

`formatPlan(plan)` 渲染确定性的纯文本；`planTotals(plan)` 返回 UI 头部想要的汇总数字。

## 完整示例

```ts
import { buildRecipeIndex, findRecipes, planCrafting, formatPlan } from '@itemframe/recipes';

const index = buildRecipeIndex({
  recipes: {
    'recipe/oak_planks.json': { type: 'minecraft:crafting_shapeless', ingredients: ['#minecraft:oak_logs'], result: { id: 'minecraft:oak_planks', count: 4 } },
    'recipe/stick.json': { type: 'minecraft:crafting_shaped', pattern: ['#', '#'], key: { '#': { item: 'minecraft:oak_planks' } }, result: { id: 'minecraft:stick', count: 4 } },
    'recipe/wooden_pickaxe.json': { type: 'minecraft:crafting_shaped', pattern: ['###', ' | ', ' | '],
      key: { '#': { item: 'minecraft:oak_planks' }, '|': { item: 'minecraft:stick' } },
      result: { id: 'minecraft:wooden_pickaxe', count: 1 } },
  },
  tags: { 'minecraft:oak_logs': ['minecraft:oak_log'] },
});

// A 3×3 grid with 3 planks and 2 sticks matches the pickaxe recipe.
const grid = { width: 3, height: 3, slots: [
  ['minecraft:oak_planks', 'minecraft:oak_planks', 'minecraft:oak_planks'],
  [null, 'minecraft:stick', null], [null, 'minecraft:stick', null],
] };
findRecipes(index, grid).map((match) => match.recipe.id); // ['minecraft:wooden_pickaxe']

const plan = planCrafting(index, {
  targets: [{ id: 'minecraft:wooden_pickaxe', count: 2 }],
  stock: { 'minecraft:oak_log': 3 },
});
console.log(formatPlan(plan));
```

方案有三步（2× 木板、1× 木棍、2× 镐）；`base` 和 `stockUsed` 都是 `{ minecraft:oak_log: 2 }`，`missing`/`leftovers` 为空，多出的 2 块木板出现在木板步骤的 `extra` 中，因为木棍步骤复用了它们。库存为空时，`missing` 变为 `{ oak_log: 2 }`。
