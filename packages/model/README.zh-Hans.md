# @itemframe/model

[English](README.md)

输入 Minecraft 模型数据，输出与相机无关的中间表示。

这个包是纯逻辑：它通过 `PackReader` 读取模型 JSON、物品定义和方块状态，跟随 `parent` 链，解析纹理变量，并把一切烘焙成任何渲染器都能绘制的 [`ModelIR`](../core/README.md)。它从不接触 DOM、从不加载图像、从不投影一个点。

```bash
npm install @itemframe/model @itemframe/assets
```

## 为什么需要 IR

这个库生长出来的渲染器在*加载时*就执行显示变换、背面剔除和画家排序。后果很具体：模型只能从它被烘焙的角度绘制，Canvas 和 CSS 3D 后端无法比较，悬停旋转不可能实现。

这里的拆分很严格：

```
JSON ──解决──> ResolvedModel ──烘焙──> ModelIR ──投射──> DrawList（在 @itemframe/render 中）
```

`ModelIR` 包含模型空间的四边形、`0..16` 纹理单位的 UV、法线、染色索引和 `display` 元数据——完全不涉及相机。

## 快速开始

```ts
import { createPackReader, createResourcePack } from '@itemframe/assets';
import { createDirectorySource } from '@itemframe/assets/node';
import { ModelResolver } from '@itemframe/model';

const source = createDirectorySource('./packs/vanilla-1.21.5');
const reader = createPackReader({ packs: [await createResourcePack(source)] });

const resolver = new ModelResolver({ reader });
const ir = await resolver.bakeItem({ id: 'minecraft:diamond_sword', count: 1 });
```

当包发布了模型索引（CLI 会写 `index/models.json`）时，传入 `knownModels`，让回退探测跳过包中不存在的候选，而不是为每个候选发一次请求/404：

```ts
const knownModels = await reader.readJSON<string[]>('index/models.json');
const resolver = new ModelResolver({
  reader,
  ...(Array.isArray(knownModels) && knownModels.length > 0 ? { knownModels } : {}),
});
```

`createItemFrame()` 会自动这样做；没有索引的包保持旧的探测行为。

## 解析顺序

`resolveItem()` 遵循与原版客户端相同的优先级：

1. `assets/<ns>/items/<id>.json` —— 现代（1.21.4+）物品模型定义；
2. `assets/<ns>/models/item/<id>.json` —— 旧式模型，包括 `overrides`；
3. 方块物品取方块的默认方块状态变体；
4. 按钮和活板门取 `block/<id>_inventory` / `_bottom` / `_top`；
5. 最后手段是一个裸的 `item/<id>` 或 `block/<id>` 精灵图。

每次失败都是诊断而不是异常：一个包损坏的 wiki 应该显示一个错误图标，而不是白屏。

解析会为每个物品**探测**多个候选 id（`items/`、`models/item/`、方块状态、`block/*_inventory`、裸精灵图），其中大多数按设计就是缺失的，因此这些缺失不会报诊断——而有了 `knownModels` 之后，索引中没有列出的候选根本不会被探测。`model/not-found` 只在整条回退链都走完、物品既没有模型也没有精灵图时**发一次**（消息里是物品，而不是某个候选）。直接调用 `resolver.resolve()` 时，它请求的那个模型 id 缺失仍会报告。

`minecraft:display_context` 对图标解析为 `'gui'`，因此按手持/槽位分支的物品定义会选择 GUI 变体（手里拿的长矛是另一个模型）。宿主可以通过 `ItemModelContext.properties` 覆盖任何 dispatch 属性，包括 `display_context`。

## 建模了什么

| 特性 | 状态 |
|---|---|
| `parent` 继承（纹理、elements、display、`gui_light`、`shade`） | 支持 |
| `elements` / `faces` / `uv` / `rotation` / `cullface` / `tintindex` | 支持 |
| 纹理变量（`#all` → `#base` → `minecraft:block/stone`） | 支持 |
| `display` 的逐上下文默认值和逐字段合并 | 支持 |
| 1.21.4 物品定义：`model`、`range_dispatch`、`select`、`condition`、`composite`、`empty` | 支持 |
| `select`/`range_dispatch` 属性：`custom_model_data`、`damage`、`count`、`time`、`display_context`（→ `gui`）、宿主覆盖 | 支持 |
| 旧式 `overrides` 谓词（最后的匹配胜出，与原版一致） | 支持 |
| 方块状态 `variants` 和 `multipart` | 代表性变体 |
| 染色来源（`grass`、`foliage`、`water`、`dyed`、`custom_model_data`、`constant`） | 支持 |
| `gui_light: front` | 带到 IR 上；由渲染器应用 |
| `element.rotation.rescale` | 解析并携带；**尚未**应用（见 [docs/](../../docs/zh-Hans/README.md)） |
| `builtin/entity` | 用扁平精灵图近似 |

## 公开 API

| 导出 | 用途 |
|---|---|
| `ModelResolver` | 解析模型和堆叠、缓存结果、报告诊断 |
| `bakeModel` | `ResolvedModel` → `ModelIR` |
| `resolveDisplay`、`displayMatrix` | 应用原版的逐上下文变换 |
| `resolveTint`、`parseTintSource` | 从组件和生物群系解析染色 |
| `evaluateModelDefinition`、`evaluateOverrides` | 为堆叠选择一个模型 |
| `blockstateModels` | 为方块状态挑选代表性模型 |
| `FACE_NORMALS`、`FACE_SHADE`、`FACES` | 两个后端共享的几何常量 |

## 许可

MIT。不包含 Minecraft 资产；你指向哪个包，它就读取哪个包。
