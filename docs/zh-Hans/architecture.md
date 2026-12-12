# 架构（Architecture）

> 状态：活文档。它描述的是当前实现的架构；当代码与本页不一致时，以代码为准，本页随后修正。

## 1. 问题长什么样

ItemFrame 起源于两个完整的站点。两者合起来已经做到了 Minecraft 主题网页几乎需要的一切——物品模型、两套渲染器、1:1 的物品栏、带循环检测的配方书、熔炉、创造模式物品栏、思索叠加层。它们唯一做不到的是被*复用*。

失效模式是一致的、结构性的，而不是偶然的：

| 症状 | 根因 |
|---|---|
| 复制文件、改五个路径常量 | 资源根在模块作用域硬编码 |
| 每个页面只能有一个物品栏 | `window.inventoryApp` 单例 |
| 同一模型无法以不同角度渲染两次 | 相机在加载时烘焙进几何体 |
| 模组会弄坏图标 | 物品只有 `id`，没有组件数据 |
| SPA 重新挂载会泄漏 rAF 循环和定时器 | 没有生命周期，定时器在模块作用域创建 |
| 宿主页面的 CSS 与 GUI 互相干扰 | 全局类名和 `body.mode-css3d` |
| 数据无法重新生成 | 生成器位于仓库之外 |

下面每个设计决策都是为了让上述某一条不可能再发生。

## 2. 分层与依赖方向

```
            ┌───────────────────────────────────────────┐
            │                 itemframe                 │  umbrella: createItemFrame,
            │        (re-exports + custom elements)     │  预设连接
            └───────────────┬───────────────────────────┘
                            │
            ┌───────────────▼───────────────────────────┐
            │            @itemframe/presets             │  原版屏幕和行为
            └───┬───────────┬───────────┬────────┬──────┘
                │           │           │        │
      ┌─────────▼──┐ ┌──────▼─────┐ ┌───▼─────┐ ┌▼──────────────┐
      │  ui        │ │  recipes   │ │inventory│ │  render       │
      └──┬──────┬──┘ └──┬─────────┘ └──┬──────┘ └──┬────────────┘
         │      │       │              │           │
         │      └───────┴──────────────┴───────────┘
         │                     │
         │           ┌─────────▼─────────┐
         │           │  @itemframe/model │
         │           └─────────┬─────────┘
         │                     │
         │           ┌─────────▼─────────┐
         │           │ @itemframe/assets │
         │           └─────────┬─────────┘
         │                     │
         └───────────┬─────────▼─────────┐
                     │   @itemframe/core │
                     └───────────────────┘
```

构建强制执行的规则（通过 TypeScript project references，因此违反规则会变成编译错误，而不是评审意见）：

- 依赖**只向下**指；下面的层不知道上面的层；
- `core` 没有任何依赖，也没有 DOM；
- `inventory`、`recipes`、`model`、`assets` 不依赖 DOM，可在 Node 中运行；
- `render` 和 `ui` 是仅有的会接触 `document` 的包；
- `presets` 可以依赖一切，但任何东西都不能依赖 `presets`；
- `itemframe-cli` 从不导入仅限浏览器的模块。

值得单独说明的关系是 `ui → inventory`：`@itemframe/ui` 从 `@itemframe/inventory` 导入 `Menu`、`Cursor` 的值（以及 `InventoryState` 类型），这样输入绑定可以路由点击而无需重实现点击矩阵。依赖是单向的——`inventory` 从不导入 `ui`——渲染器本身仍然注入，因此两个包都可以在没有浏览器、没有 canvas 的情况下测试。

## 3. 四个契约

其余都是实现细节。正是下面四个模型让各部分可以组合，而且它们在模块写出来之前就已经冻结。

### 3.1 `ItemStack`（core）

```ts
type ItemStack = { id: ResourceLocation; count: number; components?: ItemComponents };
```

身份包含组件数据。两个 `diamond_sword` 堆叠，只要 `minecraft:damage` 不同，在渲染、合并和相等判断上就是不同的物品。正是这一个决定，让 `overrides`、`custom_model_data`、染色皮革和药水颜色有了表达的可能。

### 3.2 `ModelIR`（model）

```ts
type ModelIR = {
  kind: 'model' | 'flat';
  quads: Quad[];              // 模型空间角、0..16的UV、法线、染色槽、阴影
  layers?: TextureRef[];      // 平面精灵图
  display: RawDisplay;        // 未应用的逐上下文变换
  guiLight: 'front' | 'side';
  bounds: { min, max } | null;
};
```

**没有相机、没有投影、没有排序、没有剔除。** 原来的渲染器在“烘焙”阶段就做完了这四件事，这意味着一个模型只能从它被烘焙时的角度绘制。`ModelIR` 反而是模型*按游戏描述的样子*；每个后端在每一帧自行投影它。

### 3.3 `PackReader`（assets）

一个按路径寻址、按覆盖顺序排列、覆盖 N 个包的视图：

```ts
reader.model('minecraft:item/diamond_sword')      // assets/minecraft/models/item/diamond_sword.json
reader.texture('minecraft:block/stone')           // assets/minecraft/textures/block/stone.png
reader.language('minecraft', 'zh_cn')             // assets/minecraft/lang/zh_cn.json
reader.recipe('minecraft:oak_planks')             // data/minecraft/recipe/oak_planks.json
```

调用方从不拼接路径。这就是让 `assets/` 和 `data/` 的约定集中在一处的原因，也是 CLI 能在不改任何调用方的情况下，把目录来源换成浏览器的 `fetch` 来源的原因。

### 3.4 `ScreenDefinition`（ui）

界面即数据：id、背景纹理、尺寸、以 GUI 像素表示的槽位布局、控件，以及快速移动路由。预设就是这些对象；宿主可以覆盖其中一个字段，而不必继承一个类。

```ts
type ScreenDefinition = {
  id: string; title?: TextComponent;
  titleHidden?: boolean;           // 跳过自动窗口标题（GUI 内 label 已命名）
  texture?: string; size?: [number, number];
  textureSize?: [number, number];  // 省略时从图片测量
  slots: SlotPlacement[];          // { id, x, y, role?, container? }
  widgets?: WidgetDefinition[];
  quickMove?: { sources: string[]; targets: string[][] }[];
};
```

背景字段是交给 CSS 的输入，而不是声明：`ScreenView` 把 `texture` 发布为 `--if-texture`，把 `size` 发布为 `--if-screen-w` / `--if-screen-h`，把 `textureSize` 发布为 `--if-texture-size`，由样式表按编写尺寸裁剪图集（见[样式契约](ui.md#样式契约)）。`titleHidden` 跳过自动绘制的窗口标题；每个内置界面都设置了它，因为站点名已经是 GUI 内的 label 挂件。

## 4. 值得解释的决策

### 4.1 两套渲染器，一条管线

Canvas 和 CSS 3D 后端以有意思的方式不同：Canvas 是带画家排序的光栅化器，CSS 3D 是带真实深度排序的合成器。保留两者不是冗余——而是一种正确性测试。它们共享：

- 同一个 `ModelIR`；
- 同一套投影（`projectQuads`）与剔除规则；
- 同一套纹理/动画时序。

它们只在“投影后的四边形如何变成像素”上不同。当两者在视觉上不一致时，必有一个是错的——迁移过程中这已经抓到两个 bug。

抽象之内还有第三个后端：纯 TypeScript 的 `SoftwareSurface`。它让图标渲染在 Node 中成为可能（CLI 的静态导出），也让渲染器无需浏览器即可做单元测试。

### 4.2 物品栏是状态机，菜单是交互层

`InventoryState` 拥有槽位和点击语义；`Cursor` 拥有指针携带的堆叠；`Menu` 拥有界面暴露的槽位、点击路由（绑定/选择/销毁）以及当前的快速移动提供者。三者都不知道 div 是什么。`@itemframe/ui` 把指针/键盘输入转换成菜单调用并绘制结果，通过一个 document 级图层镜像光标。

把手持堆叠从容器中拆出来，才让“每个场景一个手持物品”在挂载多个菜单时仍然成立：在原版里携带堆叠是 `Menu.getCarried()`，而每个容器各自持有光标，正是熔炉覆盖层出现第二个手持物品的原因。把快速移动放到菜单上带来同样的好处：创造界面的策略随活动标签页变化，因此菜单上的可变提供者才是自然的归属——切换界面时不需要在共享物品栏上重新安装任何东西。

正是这种拆分让点击矩阵可以被穷举测试——数百条断言在无浏览器环境下毫秒级跑完——也让宿主可以用键盘、手柄、脚本或网络消息来驱动同一个物品栏。

结果槽位是虚拟的：物品栏向注入的 `InventoryResultProvider` 询问堆叠，并在取走之后调用 `consume()`。这个接缝让 `inventory` 不必依赖 `recipes`。

### 4.3 配方是数据；规划器是求解器

`@itemframe/recipes` 负责解析、匹配和放置。`recipes/planner` 负责求解：给定目标和库存，产出基础材料、按拓扑排序的步骤、剩余物和缺口。它们同属一个包，因为共享索引和图；但又是独立模块，因为它们回答相反的问题（“这个网格能做出那个吗？” vs “我要做这个需要什么？”）。

规划器取代了原计算器里 3 秒限时的重试循环，改用感知 SCC 的记忆化展开和确定性的平局裁决。同样的输入，同样的方案，不会超时。

### 4.4 数据是构建出来的，从不提交

库中不包含任何 Minecraft 资源。`itemframe-cli` 把*用户自己拥有的*客户端 jar、模组 jar 和资源包变成带清单和索引的 `pack/` 目录。该目录被 git 忽略，且可复现。生成的 `index/` 是预计算数据的运行时唯一来源——包括 `index/creative-tabs.json`，即创造模式物品栏读取的规范 `{ id, title?, icon?, items }` 标签清单；站点自己的 `data/creative-tabs.json` 只是 `--creative-tabs` 的构建时输入，不是运行时副本。

这既是合规立场（见 [legal.md](legal.md)），也是实际考虑：原来的仓库如果没有原作者的离线脚本，就无法更新到新的 Minecraft 版本。

### 4.5 一切都是可释放的

`Disposable` 无处不在：事件发射器、图标、界面、绑定、提供者、渲染器。迁移的验收测试是“挂载两个物品栏，把两个都释放，断言不残留 rAF、定时器或监听器”，原来的架构从构造上就不可能通过。

### 4.6 CSS 从构造上就是作用域隔离的

每个类都带固定的 `if-` 前缀，每条规则都在 `@layer itemframe` 中，每个自定义属性都是 `--if-*`。没有 `body.mode-css3d` 之类的东西：模式属于实例，而不是全局状态。

作用域只是一半：样式表同时拥有视觉。运行时不为界面装饰写内联布局或外观声明——它写自定义属性（坐标、尺寸、解析后的精灵 URL、GUI 缩放、进度比例）以及表示状态的类/data 属性，因此页面覆盖的是规则，而不是和 `!important` 打架。`@itemframe/render` 以同样方式发布它的图标与 CSS 3D 规则（`@itemframe/render/style.css`），预设则在 `@itemframe/presets/style.css` 中沿用同一契约。缩放后的占位——界面的 `calc(var(--if-screen-w) * var(--if-scale))`，以及 `GuiLayer` 对应的 calc——同样由 CSS 计算，这正是缩放后的 GUI 能留在普通文档流里的原因。完整的变量表和覆盖示例见[样式契约](ui.md#样式契约)。

### 4.7 样式表是构建产物

CSS 以普通文件的形式编写——`render` 的 `src/icons.css`、`ui` 的 `src/itemframe.css`、`presets` 的 `src/presets.css`——并以文件形式发布，而不是模板字符串：

- `tsc -b` 产出 JavaScript 和声明文件；
- `node scripts/copy-css.mjs` 把每个 `packages/*/src/*.css` 复制到该包的 `dist/`；
- 发布的 `exports` 映射把 `./style.css` 指向副本：`@itemframe/render/style.css` → `dist/icons.css`，`@itemframe/ui/style.css` → `dist/itemframe.css`，`@itemframe/presets/style.css` → `dist/presets.css`。

因此根 `build` 脚本是 `tsc -b && node scripts/copy-css.mjs`。把样式表放在模块图之外，宿主才能直接导入或链接它、只缓存一次，并通过层叠覆盖它；这也是类前缀不能作为运行时设置的原因（见 4.6）。

## 5. 错误处理

两类受众，两种行为：

- **构建期（CLI）**：抛出带稳定 code 和资源路径的 `ItemFrameError`；`pack validate` 把它们收集成报告。
- **运行时（浏览器）**：解析为 `null` 并推送一条诊断。缺失的模型不能让 wiki 页面开天窗；它必须产出一个明显错误的图标，以及一条带 `code`、`resource`、`source` 的控制台警告。

`ItemFrameError.code` 是公开 API；错误消息不是。

## 6. 测试策略

| 层 | 如何测试 |
|---|---|
| core | 纯单元测试 |
| assets | 内存包、手工构建的 zip、覆盖顺序 |
| model | 用人工计算的几何体校验烘焙数学；从内存包做端到端测试 |
| render | `SoftwareSurface` 快照；PNG 往返；投影确定性 |
| inventory | 完整点击矩阵，无 DOM |
| recipes | 真实原版配方 JSON 形状；匹配、图、补丁 |
| planner | 合成图：库存、剩余物、环、确定性 |
| ui | 尽可能做不依赖 jsdom 的逻辑测试；用最小 DOM shim 做结构测试 |

测试用 Node 内置运行器直接跑 TypeScript 源码（`node --conditions=source --test`）。测试路径中没有打包器，这让反馈循环保持在一秒以内，并消除了一整类“在 Vite 里能跑、在 CI 里挂”的 bug。

## 7. 刻意排除的范围

- 渲染世界、实体或玩家。
- 游戏的网络协议。
- 完整游戏逻辑（世界状态、tick、生物）。
- 跨所有资源包、与某个具体 Minecraft 版本做到逐位一致。
- 附带资源文件。

边界是：**网页中的物品与容器界面。**
