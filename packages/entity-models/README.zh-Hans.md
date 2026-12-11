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

| 家族 | 数量 | 备注 |
|---|---:|---|
| 旗帜 | 16 | 一套几何体；写的是 `entity/banner/<colour>`，由 `@itemframe/render` 别名到唯一的白色 `entity/banner_base` 并叠加染料染色 |
| 床 | 16 | 一套几何体，`block/<colour>_bed_*` |
| 箱子 | 7 | 普通、陷阱、末影、铜 ×4 个风化状态 |
| 杂项 | 5 | `conduit`、`decorated_pot`、`shield`、`straw_bed`、`template_shulker_box_3d` |

十六种颜色的**潜影盒**也会间接渲染：你包里的每个 `<colour>_shulker_box` 模型本来就以 `item/template_shulker_box_3d` 为父，而这个模板正是该包提供的。

```ts
import { describeEntityModels } from '@itemframe/entity-models';
console.log(describeEntityModels());
// { families: [{ family: 'banner', count: 16 }, { family: 'bed', count: 16 }],
//   singles: ['chest', 'conduit', ...], total: 44 }
```

## 纹理归你

这个包**不附带纹理**。模型引用诸如 `entity/chest/normal` 和 `block/red_bed_head_up` 的 id；这些必须来自你加载的包。客户端 jar 里有它们；只包含方块的资源包可能没有，此时该图标显示缺失纹理占位符。旗帜是例外：几何体写的是逐颜色路径，但原版只有一张白色 `entity/banner_base`，渲染时按染料色染色，因此你只需要提供那张基础纹理。

## 过滤

```ts
// Only the items you care about.
createEntityModelOverlay({ include: ['chest', 'trapped_chest', 'ender_chest'] });

// Everything except beds.
createEntityModelOverlay({ exclude: ['red_bed', 'blue_bed'] });
```

`entityModelFiles()` 返回原始的 `path → JSON` 映射，如果你更愿意写真实的包目录；`materializeEntityModels()` 给你解析后的对象。

## 许可与来源

MIT，仅几何体。每个文件都通过了针对原版客户端 jar 的自动审计：只有当原版对该物品**没有几何体**时才包含；如果文件会与 Mojang 资产逐字节相同或重新建模它，则排除。见 [PROVENANCE.md](PROVENANCE.md)。

不是官方 Minecraft 产品。未经 Mojang Studios 或 Microsoft 批准，也不与其关联。
