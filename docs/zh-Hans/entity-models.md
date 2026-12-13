# 实体模型（Entity models）

有些 Minecraft 物品不是用方块几何体绘制的。箱子、床、旗帜、潜影盒、头颅、潮涌核心或饰纹陶罐都是**实体**：物品模型是一个 `builtin/entity` 占位符（或在 1.21.4+ 上是 `type: "special"` 的物品定义），由客户端运行专用渲染器。

网页没有实体渲染器。没有额外帮助时，这些图标会渲染成空白或扁平的。`@itemframe/entity-models` 用人工编写的立方体几何填补这个缺口——仅此而已。

## 为什么它是独立的包

核心库承诺不附带任何 Minecraft 内容：你给它什么包，它就渲染什么。实体几何在种类上不同——它是*新*内容，必须有来源。把它放进可选包意味着：

- `itemframe`、`@itemframe/render`、`@itemframe/presets` 保持无内容；
- 只需要普通物品的宿主永远不会下载它；
- 每个包含文件的来源都可以在一处审计（[PROVENANCE.md](../../packages/entity-models/PROVENANCE.md)）。

## 用法

```ts
import { createItemFrame } from 'itemframe';
import { createEntityModelOverlay } from '@itemframe/entity-models';

const app = await createItemFrame({
  packs: [
    createEntityModelOverlay(),      // 1st = lowest priority: a fallback
    { type: 'dir', baseUrl: '/packs/vanilla-1.21.5' },
  ],
});
```

叠加层必须放在数组的**第一位**。`packs` 按优先级从低到高排序，叠加层是*回退层*，不是覆盖层。

## 回退如何工作

`minecraft:special` 物品定义的原义是“由实体渲染器绘制，JSON 模型没有几何体”。叠加层为**每种渲染器提供一份底模**，解析器再结合定义里的参数：

| special 类型 | 定义字段 | 叠加层底模 |
|---|---|---|
| `banner` | `color` | `special/banner`（颜色令牌 → `entity/banner/<colour>`，再由渲染器别名到染色底图） |
| `chest` | `texture`（默认 `normal`） | `special/chest` → `entity/chest/<texture>` |
| `shulker_box` | `texture`（默认 `shulker`） | `special/shulker_box` → `entity/shulker/<texture>` |
| `copper_golem_statue` | `texture`（完整路径） | `special/copper_golem_statue` → `entity/copper_golem/<file>` |
| `head` | `kind` | `special/head/skeleton`、`/wither_skeleton`、`/zombie`、`/creeper`、`/dragon`、`/piglin` |
| `player_head` | — | `special/head/player` |
| `shield`、`decorated_pot`、`conduit` | — | `special/<kind>` |

由定义文本决定模型，所以**一份底模覆盖所有变体**：四种涂蜡铜箱子都是同一套箱子几何 + 铜纹理；所有染色潜影盒都是同一个盒子 + `entity/shulker/shulker_<colour>`。

分层依然有效：

```
你的包定义了 special 物品        → 解析定义
你的包自带模型定义               → 你的模型优先，原样使用
都没有几何体                     → null + `model/unsupported`
```

资源包自带的几何体保持可用；叠加层只补空缺。也正因如此，叠加层不需要知道纹理包：它从不绘制包里已经能绘制的东西。

### 头颅与姿态

七种头颅的纹理是固定的，因此各有一份底模（`entity/skeleton/skeleton`、`entity/zombie/zombie`、`entity/player/wide/steve` 等）。铜傀儡像按方块状态属性选择姿态，而物品图标没有该状态，解析器取**第一个 case**（`sitting`），即原版默认状态所见。

## 过滤

```ts
createEntityModelOverlay({ include: ['chest', 'head/skeleton'] });
createEntityModelOverlay({ exclude: ['decorated_pot'] });
createEntityModelOverlay({ pretty: true });       // 包内使用缩进 JSON
```

底层辅助函数，用于生成真实资源包目录或检查数据：

```ts
import { describeEntityModels, entityModelFiles, materializeEntityModels } from '@itemframe/entity-models';

describeEntityModels();
// { bases: [{ id: 'special/banner', hasGeometry: true }, ...], total: 14 }

entityModelFiles();          // { 'assets/itemframe/models/special/chest.json': '{...}', ... }
materializeEntityModels();   // Map<'special/chest', model>
```

## 重新生成与审计

数据由原站资源包中的人工几何体生成：

```bash
node scripts/generate-special-bases.mjs \
  --source <repo>/assets/minecraft \
  --out packages/entity-models/src/special-bases.ts
```
