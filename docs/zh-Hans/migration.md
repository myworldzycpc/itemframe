# 迁移（Migration）

这是一份迁移指南，面向 ItemFrame 从中生长出来的两个站点：`D:\HTML\randommech-site-fork`（带配方书、创造模式物品栏和熔炉的 Canvas/CSS-3D 合成模拟器）和 `D:\HTML\mech-site`（较小的物品/合成页面）。两者都是带全局变量、DOM 查询和定时器的普通脚本；ItemFrame 用实例替换全局变量，用界面定义替换 DOM 查询，用事件和显式 tick 替换定时器。

## 原来有什么

| 旧部件 | 位置 | 职责 |
|---|---|---|
| `ASSETS_ROOT`、`assetUrl`、`fetchJSON` | `main.js` | 硬编码的资源根、无上限的 JSON 缓存 |
| `window.MCItemRenderer.getGraphic(itemId)` | `item-renderer.js` | 把物品烘焙成相机烘焙、预排序的图形 |
| `window.MCItemRenderer3D` | `item-renderer-css3d.js` | 基于同一烘焙图形的第二套渲染器 |
| `window.inventoryApp = createInventory({...})` | `main.js`、`crafting.html`、`items.html` | 单例物品栏 + DOM + 输入 |
| `MCSlots.*()` | `inventory-ui.js`、`main.js` | 槽位坐标辅助函数 |
| `setInterval(..., 200–250)` 轮询 | `recipe-book.js`、`creative-inventory.js` | 检测物品栏变化 |
| `.render-switch` + `setMode` | `inventory-ui.js` | 切换 Canvas/CSS 3D |
| `ITEM_TINTS`、`SPECIAL_ITEM_MODEL_FALLBACKS` | `main.js` | 硬编码的渲染回退 |
| 代码里的中文字面量 | 所有文件 | 字符串嵌在行为里 |

目标拆分是：`@itemframe/assets` 管字节，`@itemframe/model` 管模型解析，`@itemframe/render` 管像素/DOM，`@itemframe/inventory` 管状态，`@itemframe/ui` + `@itemframe/presets` 管界面，`createItemFrame()` 负责把它们组装起来。[架构](architecture.md)解释了这些边界。

## 调用点映射

| 旧 | 新 |
|---|---|
| `window.MCItemRenderer.getGraphic(itemId)` | `new ModelResolver({ reader }).bakeItem(stack)` → `ModelIR` |
| `MCItemRenderer.draw(canvas, graphic, time)` | `projectQuads(ir, …)` + `renderToSurface(surface, …)` 或 `ItemRenderer.renderTo` |
| `createInventory({ gui, slots, items, recipe, quickMove })` | `createScreenPreset(definition, options)`；或 `InventoryState` + `ScreenView` + `SlotBinding`；或 `app.openScreen(id)` |
| `MCSlots.playerInventory()` | 来自 `@itemframe/inventory` 的 `playerInventoryWithHotbar()`（或 `playerInventory()` + `hotbar()`）；预设界面已包含它们 |
| `MCSlots.crafting3x3()` / `crafting2x2()` | `craftingGrid(3)` / `craftingGrid(2)` |
| `MCSlots.result(x, y)` | `resultSlot({ origin: { x, y } })` |
| `MCSlots.armor()` / `offhand()` | `armorSlots()` / `offhandSlot()` |
| `window.ITEM_STACK_LIMITS` | `StackLimitResolver` / `createStackLimitResolver({ limits, rules })` |
| `ASSETS_ROOT = 'assets/'` | `createFetchSource({ baseUrl })` / `createDirectorySource(root)` |
| `window.inventoryApp` + `setInterval` 轮询 | 按实例的 `InventoryState.events` / `ScreenHandle.on(...)` |
| `.render-switch` + `setMode('css3d')` | `IconElement.setBackend('css3d')`、`ItemRenderer({ backend })`、`app.openScreen(id, { renderer })` |
| `createPonderScene` / `ponder()` / `PonderPlayer` | 分步对话框改为 `createInstructionScene` / `instruction()` / `InstructionPlayer`；悬停触发的思索工具提示是另一个功能，用 `PonderRegistry` + `PonderPrompt` |
| `ITEM_TINTS` | 模型层中的着色来源（`resolveTint`、物品组件） |
| `SPECIAL_ITEM_MODEL_FALLBACKS` | 包数据：补上缺失的 `item/*` 模型或物品定义；见下面的说明 |

## 图标：`getGraphic` → `ModelIR`

旧的 `getGraphic(itemId)` 返回一个 `{ kind, quads, layers, animated }` 的 Promise，其中 quads 已经做过显示变换和画家排序。新的解析器在相机之前停下：

```ts
import { ModelResolver } from '@itemframe/model';

const resolver = new ModelResolver({ reader });
const ir = await resolver.bakeItem({ id: 'minecraft:diamond_sword', count: 1 });
if (ir) {
  console.log(ir.kind, ir.quads.length, ir.guiLight);
}
```

`ModelIR` 保留原版的 `display` 块、`0..16` 模型单位的 UV、法线和染色槽，其他什么都不保留。每次使用时再投影：

```ts
import { resolveDisplay } from '@itemframe/model';
import { projectQuads, cameraForContext } from '@itemframe/render';

const display = resolveDisplay(ir.display);
const drawList = projectQuads(ir, {
  display,
  context: 'gui',
  viewport: { width: 32, height: 32 },
});
```

对于 DOM 图标，`ItemRenderer.createElement(stack, { size, context })` 封装了整条烘焙 → 投影 → 光栅化路径，`renderTo` 是 Node 中的等价物。`getGraphic` 按物品 id 缓存；解析器按 id **和**外观组件（`minecraft:damage`、`custom_model_data`、`dyed_color`、`trim`）缓存，这就是染色皮革和损伤变体现在渲染不同的原因。

旧的逐四边形工作（`draw`、`drawQuad`、`shadedFrame`、`frameAt`、`eulerMatrix`）是 `@itemframe/render` 的内部实现；不要迁移它。两个后端共享同一个 `DrawList`，因此自定义渲染器只需实现 `PixelSurface`（见 [rendering.md](rendering.md)）。

## 物品栏：`createInventory` → 预设或显式部件

旧调用把状态、DOM、输入和配方数据混在一个函数里：

```js
// old
window.inventoryApp = createInventory({
  gui: document.getElementById('craftingGui'),
  slots: [...MCSlots.crafting3x3(), MCSlots.result(124, 35), ...MCSlots.playerInventory()],
  items: { 'main.0': 'diamond_sword', 'main.1': ['snowball', 16] },
  quickMove: [{ slots: mainSlots, targets: [craftSlots, hotbarSlots] }],
  recipe: { index: 'data/recipe-index.json', grid: {...}, result: 'craft.result' },
});
```

如果界面是原版之一，用预设或应用：

```ts
// new — preset
import { createCraftingTablePreset } from '@itemframe/presets';

const screen = createCraftingTablePreset({
  recipeIndex: index,
  items: { 'main.0': ['minecraft:diamond_sword', 1], 'main.1': ['minecraft:snowball', 16] },
});
document.body.append(screen.view.el);
screen.inventory.set('craft.0', ['minecraft:oak_planks', 4]);

// new — umbrella
const app = await createItemFrame({ packs, recipes: true });
const handle = app.openScreen('minecraft:crafting_table');
document.body.append(handle.el);
```

如果旧站点有自定义 GUI，把它表达为 `ScreenDefinition`，自己组合两层：

```ts
import { InventoryState } from '@itemframe/inventory';
import { ScreenView, SlotBinding, type ScreenDefinition } from '@itemframe/ui';

const definition: ScreenDefinition = {
  id: 'mysite:custom_gui',
  texture: 'minecraft:gui/container/crafting_table',
  size: [176, 166],
  slots: [/* { id, x, y, role?, container? } */],
  quickMove: [{ sources: ['main.0'], targets: [['craft.0']] }],
};

const state = new InventoryState({ slots: definition.slots, quickMove: definition.quickMove });
const view = new ScreenView({ definition, getStack: (slotId) => state.get(slotId) });
const binding = new SlotBinding({ view, inventory: state });
document.body.append(view.el);
```

旧的 `gui` 元素是背景。在新 API 中 `ScreenView` 创建 176×166 的元素并自己绘制 `definition.texture`；丢掉旧的 `gui`/`fitContainer` DOM，如果需要旧的自动缩放行为就调用 `view.fitTo(container)`。`SlotBinding` 替换手写的指针处理器；键盘（1–9、F、Q）已经包含在内。配方移到 `RecipeIndex` 加结果提供者——预设会为 `flags.crafting` 界面安装 `createCraftingProvider`（见 [presets.md](presets.md)）。

## 槽位：`MCSlots` → 布局辅助函数

`@itemframe/inventory` 导出同样的坐标数学，形式是数据：

| 旧 | 新 |
|---|---|
| `MCSlots.slot(id, x, y)` | `slot(id, x, y)` |
| `MCSlots.playerInventory()` | `playerInventoryWithHotbar()` |
| `MCSlots.armor()` | `armorSlots()` |
| `MCSlots.crafting2x2()` / `crafting3x3()` | `craftingGrid(2)` / `craftingGrid(3)` |
| `MCSlots.result(x, y)` | `resultSlot({ origin: { x, y } })` |
| `MCSlots.offhand()` | `offhandSlot()` |
| 熔炉槽位（自定义） | `furnaceSlots()` / `furnaceIo()` |
| `grid({ rows, cols, origin, spacing, idPrefix })` | `grid({ rows, cols, origin, spacing, idPrefix })` |

新的辅助函数还会设置 `role`、`container`、`group` 和 `readOnly`，这正是快速移动路由和结果槽位得以工作的原因。槽位 id 不变（`main.0…26`、`hotbar.0…8`、`craft.0…8`、`craft.result`、`offhand`、`armor.0…3`），因此保存的物品映射只要 id 加上命名空间就能直接迁移。

## 堆叠上限：`window.ITEM_STACK_LIMITS` → resolver

```ts
import { createStackLimitResolver } from '@itemframe/core';
import { StackLimitResolver } from '@itemframe/core';

const limits = createStackLimitResolver({
  limits: { 'minecraft:snowball': 16 },   // canonical ids, not bare paths
  rules: [{ pattern: /_(sword|pickaxe)$/, limit: 1 }],
});
limits.forId('minecraft:snowball');        // 16
limits.forStack({ id: 'minecraft:iron_sword', count: 1 }); // 1
```

优先级：`minecraft:max_stack_size` 组件 → 显式映射 → 规则 → 默认 64。旧表的键是裸路径（`acacia_boat`）；把它们规范化，或加载包的 `index/stack-limits.json`（`resolver.addLimits(record)`，键是完整 id）。把 resolver 传给 `InventoryState({ limits })`；预设会替你完成，`itemframe` 会从包索引构建一个。

## 资产：`ASSETS_ROOT` → 包来源

旧的路径辅助函数从单一根构造 URL；新的 reader 通过有序的包堆栈解析 `namespace:path`：

```ts
import { createPackReader, createResourcePack, createFetchSource } from '@itemframe/assets';

const pack = await createResourcePack(createFetchSource({ baseUrl: '/assets/' }));
const reader = createPackReader({ packs: [pack] });
await reader.model('minecraft:item/diamond_sword');   // no path concatenation
```

用从你自己文件构建的包替换提交的 `assets/` 树（见[命令行](cli.md)）；旧 `minecraft/models/item-index.json` 已不需要——`ModelResolver` 会探测定义/模型并回退到精灵图。该包还去掉了 `fetchJSON` 缓存：reader 有自己的 JSON LRU，并把缺失/损坏文件报告为诊断，而不是 `catch(() => null)`。

## 事件：轮询 → 发射器

旧代码轮询状态键：

```js
// old — recipe-book.js
setInterval(() => {
  if (!bookOpen || !view) return;
  const key = inventoryKey();
  if (key !== lastInventoryKey) { lastInventoryKey = key; view.refresh(true); view.render(); }
}, 250);
```

新代码订阅状态，UI 自己重绘：

```ts
const subscription = handle.on('slot:change', ({ slotId, stack, previous, reason }) => {
  console.log(slotId, previous?.id, '->', stack?.id, reason);
});
handle.on('changed', ({ reason }) => book.refresh());   // one event per public operation
```

`InventoryState.events` 发出 `slot:change`、`held:change`、`changed` 和 `result:taken`；界面由 `SlotBinding` 保持同步。没有轮询，没有 `lastInventoryKey`。熔炉被显式 tick：`handle.tick(ticks)`（如果想要真实时间，就从一个共享的 `setInterval`/rAF 里调用它）。每个订阅和每个对象都返回 `Disposable`；见下文。

## 渲染切换 → 按实例的后端

旧的 `setMode('css3d')` 会切换 `document.body.mode-css3d` 并重绘每个槽位，这是全局状态。新的后端是按实例的：

```ts
const icon = renderer.createElement({ id: 'minecraft:clock', count: 1 }, { size: 32 });
icon.setBackend('css3d');                 // or 'canvas'
icon.setStack({ id: 'minecraft:compass', count: 1 });  // re-bakes automatically
```

应用级默认值来自 `createItemFrame({ renderer: 'css3d' })`，单个图标可以用 `setBackend` 切换。注意 `OpenScreenOptions.renderer` 目前只是声明了，并未被 `app.openScreen()` 应用——界面使用应用级渲染器，所以今天要按界面切换，只能用该后端创建渲染器或切换它的图标。旧的 CSS 类名和 `body` 模式已不存在；视觉规则以静态文件发布——`@itemframe/ui/style.css`，面板另有 `@itemframe/presets/style.css`——作用域由 `@layer itemframe` 和固定的 `if-` 前缀限定。`setClassPrefix` 也随之移除：前缀属于这些静态选择器。

## 语义上的变化

| 旧假设 | 新行为 |
|---|---|
| 物品就是它的 id | 身份包含组件：`ItemStack = { id, count, components }`；损伤/染色/`custom_model_data` 会改变渲染、合并和相等判断 |
| 图形为某一个相机烘焙 | `ModelIR` 与相机无关；每次绘制时用显式的显示上下文和视口进行投影 |
| 结果槽位持有一个堆叠 | 结果槽位是虚拟的：`InventoryResultProvider` 提供堆叠，取走后运行 `consume()` |
| `id` 字符串是裸的 | id 是 `namespace:path`；缺失命名空间时默认为 `minecraft` |
| `assets/` 是 URL 根 | 包是按文件覆盖的有序来源；同样的包布局可用于 dir/zip/memory/HTTP |
| 轮询让模块保持同步 | 状态机同步发出事件 |
| 全局变量是共享的 | 每个界面/应用一个实例；同一页面的两个物品栏不会冲突 |
| 硬编码的回退表 | 数据驱动的模型解析；特例应放进包的模型/定义 |
| 代码中的中文字面量 | 带回退链的语言包（`Locale`、`TextComponent`） |
| 什么都不会卸载 | 每个图标、界面、绑定、提供者和渲染器都有 `dispose()` |

旧的 `SPECIAL_ITEM_MODEL_FALLBACKS` 列表是唯一**没有直接替代品**的东西：解析器的自动回退覆盖生成的精灵图、带父级的物品模型和方块模型回退，但它不知道 `bee_nest` 应该用 `block/bee_nest_empty`。把这类模型/定义加进你的包，而不是移植这张表。

## 迁移检查清单

- [ ] 用旧站点提供的文件构建包（去掉 `ASSETS_ROOT` 抓取）；用 `itemframe-cli pack validate` 校验它。
- [ ] 调用一次 `createItemFrame({ packs, locale, renderer })`；删除 `window.MCItemRenderer`、`window.MCItemRenderer3D` 及其全局缓存。
- [ ] 把 `getGraphic` 调用点替换为 `resolver.bakeItem(stack)` 或 `ItemRenderer.createElement` / `renderTo`。
- [ ] 把每个 `createInventory({...})` 替换为预设（`createCraftingTablePreset`、`createFurnacePreset`、`createPlayerInventoryPreset`）、`app.openScreen`，或显式的 `InventoryState` + `ScreenView` + `SlotBinding`。
- [ ] 用布局辅助函数替换 `MCSlots.*`；把物品堆叠映射为 `[id, count]`、`{ id, count }` 或 `ItemStack`，并使用带命名空间的 id。
- [ ] 用 `StackLimitResolver` 替换 `window.ITEM_STACK_LIMITS`。
- [ ] 删除 `setInterval` 轮询；订阅 `changed` / `slot:change`。
- [ ] 用 `setBackend` 替换 `render-switch`，并删除 `body.mode-css3d` CSS。
- [ ] 把所有监听器/对象收集进 `DisposableStore`；在路由/卸载钩子里调用 `dispose()`。
- [ ] 运行 `npm run typecheck && npm test`；发布前在迁移代码中 grep `window.`、`setInterval` 和 `ASSETS_ROOT`。

了解新 API 的深入说明，见[快速上手](getting-started.md)、[物品栏](inventory.md)、[预设界面](presets.md)和[渲染](rendering.md)。
