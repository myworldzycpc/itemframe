# 已知限制（Known limitations）

一份诚实的清单：ItemFrame 不做什么、为什么，以及要做到需要什么。这里没有一条是*针对*这个库的 bug 报告——每一条要么是刻意的边界，要么是某个具体 Minecraft 功能上已有记录的缺口。

如果某个限制挡住了你，变通方案一列就是推荐的路径。

## 渲染

| 限制 | 影响 | 变通 / 计划 |
|---|---|---|
| `element.rotation.rescale` 会被解析并带到 IR 上，但**未应用** | 少数模型中的倾斜元素保持未旋转时的表观尺寸，看起来略微偏薄 | 暂无；已列为下一个几何修复。影响约 100 个原版模型，其中没有常见的物品栏物品 |
| `builtin/entity` 模型（箱子、床、旗帜、头颅、盾牌）没有原版几何体，因此仅靠包渲染出来是空白或扁平的 | 约 44 个以实体渲染的物品在没有额外内容时图标为空 | 安装可选的 [`@itemframe/entity-models`](entity-models.md) 叠加层；它是回退层，因此只要你的包有真实几何体就仍然胜出 |
| 透明和镂空材质按画家排序混合，而不是逐像素深度 | 两个相交的半透明表面可能以错误顺序渲染 | 对 GUI 物品图标很少见；软件和 Canvas 后端与原始实现共享同一限制 |
| CSS 3D 无法对动画纹理做插值 | `interpolate: true` 的动画在该后端中是逐帧跳变而不是交叉淡化 | 平滑动画重要时用 Canvas 后端 |
| `gui_light: 'front'` 使用有文档记载的近似公式（`0.4 + 0.6·clamp(viewNormal.z, 0, 1)`） | 正面受光的模型着色合理，但不与游戏逐像素一致；光照相对相机，因此旋转时保持稳定 | 如果需要精确一致，通过自定义后端覆盖明暗 |
| Canvas 光栅化未在 CI 中测试 | 测试环境没有浏览器；软件表面覆盖了同一条管线 | 用 `npm run demo` 手动验证 |

## 模型与数据

| 限制 | 影响 | 变通 / 计划 |
|---|---|---|
| `minecraft:select` / `range_dispatch` 覆盖了图标能知道的属性（`custom_model_data`、`damage`、`count`、`time`、`display_context` → `gui`） | 需要实时游戏上下文的属性（分数、实体、维度）总是取 `fallback` 模型 | 在 `ItemModelContext` 中传 `properties` 来注入值 |
| 方块状态支持挑选一个*代表性*变体，不评估世界状态 | 方块物品显示其默认外观，而不是被放置后的状态 | 对物品栏图标是正确的；世界渲染请用完整的方块状态求值器 |
| 混合精灵图和几何体的多部分复合定义只保留几何体 | 3D 模型上叠加平面精灵的复合会丢掉精灵 | 很少见；把该物品拆成单一模型 |
| 没有精选清单时，创造模式物品栏的标签页由 CLI 按模式分类 | 标签页归属相对原版代码内的标签页是近似的 | 把规范 `data/creative-tabs.json` 传给 `itemframe-cli pack build --creative-tabs <file>`；CLI 会把它规范化进 `index/creative-tabs.json`（见 [presets-ui.md](presets-ui.md#创造模式物品栏预设)） |
| 没有语言条目的物品名称回退到首字母大写的路径 | `minecraft:foo_bar` 变成 `Foo Bar` | 在包中提供 `lang/en_us.json` |

## 物品栏

| 限制 | 影响 | 变通 / 计划 |
|---|---|---|
| 共享物品栏必须包含界面声明的每个槽位 | 借用缺少某个槽位的状态会被拒绝，抛出 `ItemFrameError`（`core/invalid-argument`）；不带提供者借用的静态界面也没有结果槽位 | 用 `createSharedInventory(definitions)` 构建并集，再把同一个状态传给每个界面的 `inventory` 选项（见 [presets.md](presets.md#在多个界面间共享一个物品栏)） |
| 盔甲槽位接受任何物品 | 还没有装备槽组件谓词 | 使用 `SlotDefinition.canPlace` |
| 没有经验、耐久修复、铁砧命名或附魔机制 | 那些界面只有布局 + 物品栏 | 在宿主中实现机制，并通过 `set()` 写回结果 |
| 触屏长按和手柄输入未实现 | 仅支持桌面指针 + 键盘 | 从你自己的输入层调用 `click()`/`quickMove()` |

## UI 预设

| 限制 | 影响 | 变通 / 计划 |
|---|---|---|
| 创造模式物品栏的“已保存的快捷栏”标签页没有已保存快捷栏数据源 | 它只显示面板图集、标题和始终可见的快捷栏行，没有已保存快捷栏的网格 | 用 `inventory` 共享实时快捷栏；持久化的快捷栏组属于宿主数据 |
| 创造模式物品栏把拾取作用到 `menu.cursor`，但不绘制手持物品 | 宿主不镜像光标时看不到手持物品 | `CursorLayer.for(document).attach(preset.menu.cursor, createIcon)`，或用 `onPick` 自行绘制 |
| 配方书接受 `onOpenFurnace`，但不渲染按钮 | 书里没有内置的“打开熔炉”入口 | 在宿主中提供按钮/手势；该回调仅为兼容保留 |
| 配方书 `placement: 'preset'` 需要 `inventory` + `gridSlots` | 缺少时构造会抛异常 | 传入合成界面的状态及其行优先网格槽位 id |

## 配方与规划器

| 限制 | 影响 | 变通 / 计划 |
|---|---|---|
| 规划器是确定性的**贪心**求解器，不是优化器 | 当候选接近时，它可能选出一个可行但不是最便宜的配方 | 传入 `chooseRecipe` 施加你自己的策略 |
| 概率性副产物被排除在方案之外（会发出警告） | 未建模期望值规划 | 如果可以接受，就把它们当作保证产出 |
| `classify()` 可能把只存在存储方块循环配方的物品报告为 `cycle`（例如 `raw_iron` ↔ 方块） | 原版没有“这个从挖矿掉落”的数据来打破循环 | 在包中加入基础材料列表，或在规划器的 `stock` 中把该 id 当作基础材料 |
| 特殊合成类型（`map`、`firework`、`banner`、`book cloning`）会被解析为 `special` 但无法求解 | 配方书可以显示它们；规划器无法规划它们 | 在宿主中处理 |
| 数量 `count > 1` 的无序原料按每个网格格子放置一个物品 | 需要在一个格子里放两个同种物品的配方无法表达 | 原版配方不这么做；模组配方也许 |

## 打包

| 限制 | 影响 | 变通 / 计划 |
|---|---|---|
| 只有 `@itemframe/assets`、`inventory`、`recipes`、`model`、`ui`、`render`、`cli`、`itemframe` 以 `source`+`dist` 导出发布 | 使用工作区需要 Node 22.6+ 或支持 `source` 条件的打包器 | 先构建（`npm run build`）；之后 `import` 条件指向 `dist/` |
| CLI 写出 `items`、`models`、`tags` 和 `creative-tabs` 索引，但并非每个都会被消费 | `items` 和 `tags` 不被 `createItemFrame` 读取，是构建产物/工具输入 | `models` 作为 `knownModels` 使用，`creative-tabs` 是创造覆盖层读取的规范清单；需要时自己把 `items`/`tags` 传给预设模型 |
| `itemframe-cli atlas` 未实现 | 纹理图集没有打包，图标多时请求数偏多 | 可以用 `itemframe-cli icons` 预渲染图标（见 [cli.md](cli.md)） |
| `--include-id` 匹配文件名，不遍历依赖 | 引用了改名纹理或共享 `lang/*.json` 的模型不会被一并带入 | 为共享文件补一个 `--include-path`（见 [cli.md](cli.md)） |
| 没有 WebGL 后端 | 非常大的图标网格由 CPU 光栅化 | CSS 3D 后端把合成交给浏览器 |

## 刻意排除的范围

世界渲染、实体、网络协议、完整游戏逻辑、着色器支持，以及跨任意资源包与某个具体 Minecraft 版本做到逐位一致。边界是**网页中的物品与容器界面**；原因见 [architecture.md](architecture.md)。
