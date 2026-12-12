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

`ModelResolver.resolveDrawable()` 沿包堆栈查找模型 id，并跳过无法产生可绘制输出的定义：

| 定义 | 可绘制？ | 原因 |
|---|---|---|
| `{ "parent": "builtin/entity" }` | 否 | 占位符；原版会渲染实体 |
| 只有显示信息的模型（没有 `elements`，没有 `layer0`） | 否 | 没有可绘制的东西 |
| `type: "special"` 物品定义 | 否 | 指向硬编码的渲染器 |
| 带 `elements` 的模型 | 是 | 几何体 |
| 带 `layer0..N` 的模型 | 是 | 扁平精灵层 |

所以解析结果是：

```
你的包有真几何     →  你的模型赢，保持不变
你的模型只有占位符 →  覆盖层提供几何
都没有几何         →  null + 一个 `model/unsupported` 诊断
```

因此，自带箱子模型的资源包仍能正常工作，而同一个应用在没有该模型时仍然能渲染箱子。这也是叠加层完全不需要了解纹理包的原因：它只替换渲染不出东西的模型。

## 覆盖范围

| 家族 | 数量 | 期望的纹理 |
|---|---:|---|
| 旗帜 | 16 | `entity/banner/<colour>`，渲染器将其别名到唯一的 `entity/banner/banner_base` 图集并叠加染料染色 |
| 床 | 16 | `block/<colour>_bed_*` 加上共享的 `block/bed_*` |
| 箱子 | 7 | `entity/chest/{normal,trapped,ender,copper*}` |
| 杂项 | 5 | `conduit`、`decorated_pot`、`shield`、`straw_bed`、`template_shulker_box_3d` |

十六种颜色的**潜影盒**会作为副作用渲染：你包里的每个 `<colour>_shulker_box` 模型本来就以 `item/template_shulker_box_3d` 为父，因此叠加层只需提供那个模板。

旗帜模型写的是逐颜色纹理路径，但原版没有这些文件：它只有一张白色的 `entity/banner/banner_base`，再用染料色染色。`projectQuads` 会解析这一点（`bannerTextureAlias` → `BANNER_BASE_TEXTURE` + `BANNER_DYE_COLORS`），两个后端对同一批纹素染色，因此旗帜图标只需要你包里的基础纹理。

### 缺失纹理

该包不附带纹理。如果你的包有模型但没有纹理，图标会降级为缺失纹理占位符，并发出 `model/missing-texture` 诊断。客户端 jar 里有这些纹理；只包含方块的资源包可能没有。

## 过滤

```ts
createEntityModelOverlay({ include: ['chest', 'trapped_chest'] });
createEntityModelOverlay({ exclude: ['red_bed'] });
createEntityModelOverlay({ pretty: true });       // 在包中缩进 JSON
```

更底层的辅助函数，用于构建真实的包目录或检查数据：

```ts
import { describeEntityModels, entityModelFiles, materializeEntityModels } from '@itemframe/entity-models';

describeEntityModels();
// { families: [{ family: 'banner', count: 16 }, { family: 'bed', count: 16 }],
//   singles: ['chest', 'conduit', 'copper_chest', ...], total: 44 }

entityModelFiles();          // { 'assets/minecraft/models/item/chest.json': '{...}', ... }
materializeEntityModels();   // Map<item, model>
```

## 重新生成与审计

数据是生成的，不是手工维护的：

```bash
node scripts/generate-entity-models.mjs \
  --source <repo>/assets/minecraft/models/item \
  --jar ~/.minecraft/versions/<ver>/<ver>.jar \
  --out packages/entity-models/src/models.generated.ts
```

脚本应用包含规则（原版对该物品必须**没有几何体**，且文件不能与客户端的逐字节相同），并通过展开每个模板、与原文件比较来证明家族折叠是无损的。排除项记录在生成文件的头部。

## 限制

- 只有几何体。依赖实体状态的变体——打开的箱子盖、旗帜的图案层、床的占用状态——没有建模；图标是关闭/默认形状。
- `straw_bed` 和 `template_shulker_box_3d` 是仅有的、在原版中不绑定实体占位符的随附文件；它们是为那些原版也以实体方式渲染的物品原创的几何体。
- 叠加层本身就是一个包，因此参与正常的覆盖规则：包可以通过提供相同路径来遮蔽它的任何文件。
