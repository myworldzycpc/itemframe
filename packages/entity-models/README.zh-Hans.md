# @itemframe/entity-models

[English](README.md)

为以**实体**而非模型渲染的 Minecraft 物品提供可选的 3D 图标：箱子、床、旗帜、潜影盒、头颅、潮涌核心、饰纹陶罐。

```bash
npm install @itemframe/entity-models
```

原版用 `builtin/entity` 占位符绘制这些物品，所以网页渲染器会显示空白或扁平的槽位。这个包提供人工编写的立方体几何——仅此而已。

## 用法

把它挂在包堆栈的**底部**：

```ts
import { createItemFrame } from 'itemframe';
import { createEntityModelOverlay } from '@itemframe/entity-models';

const app = await createItemFrame({
  packs: [
    createEntityModelOverlay(),          // lowest priority: a fallback
    { type: 'dir', baseUrl: '/packs/vanilla' },
  ],
});
```

顺序很重要。`ModelResolver` 会跳过无法产生可绘制输出的定义，所以：

- 你的包有真实几何体 → **你的包胜出**，不受影响；
- 你的包只有原版占位符 → **叠加层补上缺口**。

这意味着自带箱子模型的资源包仍能工作，而同一个应用在没有该模型时仍能渲染箱子。

## 覆盖范围

每种 special 渲染器一份**底模**。物品定义提供参数，因此少量模型即可覆盖所有变体：

| 底模 | 覆盖 | 参数 |
|---|---|---|
| `special/banner` | 16 种旗帜 | `color` → 在 `entity/banner/banner_base` 上染色 |
| `special/chest` | 箱子、陷阱箱、末影箱、7 种铜箱子（含涂蜡） | `texture` → `entity/chest/<texture>` |
| `special/shulker_box` | 17 种潜影盒 | `texture` → `entity/shulker/<texture>` |
| `special/copper_golem_statue` | 8 种铜傀儡像（含氧化/涂蜡） | `texture` 路径 |
| `special/head/*` | 6 种生物头颅 + 玩家头颅 | `kind` |
| `special/shield`、`special/decorated_pot`、`special/conduit` | 各一份 | — |

```ts
import { describeEntityModels } from '@itemframe/entity-models';
console.log(describeEntityModels());
// { bases: [{ id: 'special/banner', hasGeometry: true }, ...], total: 14 }
```

## 纹理归你

这个包**不附带纹理**。模型引用诸如 `entity/chest/normal` 和 `entity/player/wide/steve` 的 id；这些必须来自你加载的包。客户端 jar 里有它们；只包含方块的资源包可能没有，此时该图标显示缺失纹理占位符。旗帜是例外：几何体写的是逐颜色路径，但原版只有一张白色 `entity/banner_base`，渲染时按染料色染色，因此你只需要提供那张基础纹理。

## 过滤

```ts
// Only the items you care about.
createEntityModelOverlay({ include: ['chest', 'head/skeleton'] });

// Everything except beds.
createEntityModelOverlay({ exclude: ['decorated_pot'] });
```

`entityModelFiles()` 返回原始的 `path → JSON` 映射，如果你更愿意写真实的包目录；`materializeEntityModels()` 给你解析后的对象。

## 许可与来源

MIT，仅几何体。每个文件都通过了针对原版客户端 jar 的自动审计：只有当原版对该物品**没有几何体**时才包含；如果文件会与 Mojang 资产逐字节相同或重新建模它，则排除。见 [PROVENANCE.md](PROVENANCE.md)。

不是官方 Minecraft 产品。未经 Mojang Studios 或 Microsoft 批准，也不与其关联。
