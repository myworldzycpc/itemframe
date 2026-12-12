# `@itemframe/render`

[English](README.md)

把 `@itemframe/model` 提供的、与相机无关的 `ModelIR` 变成像素（Canvas 2D 或纯 TypeScript 软件光栅化器）或 DOM（CSS 3D），外加动画纹理、位图字体和可释放的图标元素。

零运行时依赖，浏览器和 Node 皆可。导入时不会接触 `document`，因此 CLI 可以导入包根并用 `SoftwareSurface` 光栅化图标。

## 架构

渲染被拆分，使两个后端共享同一条投影管线，并且 DOM 边界以下的一切都能在 Node 中测试：

```
ModelIR --projectQuads()--> DrawList --renderToSurface()--> PixelSurface
                                     --buildCss3dScene()--> DOM matrix3d faces
```

- `src/pipeline.ts` —— 显示变换、视图空间背面剔除、画家排序、front/side GUI 光照、染色解析。着色在**视图空间**里按旋转后的法线、对相机相对的光方向计算：图标左侧恒亮、右侧恒暗，元素/方块状态旋转不改变这一点；剔除同样使用旋转后的法线。
- `src/banner.ts` —— `BANNER_BASE_TEXTURE`、`BANNER_DYE_COLORS`、`bannerTextureAlias()`：逐颜色旗帜面在投影时别名到唯一的白色 `entity/banner/banner_base` 图集并携带染料染色；1.21.4 之前路径（`entity/banner_base`）由 `TextureProvider` 的回退表兜底。
- `src/surface/` —— 唯一的光栅化原语：`drawImage({ image, sourceRect, matrix, clip, shade, tint })`。`SoftwareSurface` 直接采样 RGBA（node/CLI/测试）；`Canvas2DSurface` 缓存着色+染色后的帧精灵，并使用 `clip`/`setTransform`。
- `src/texture.ts` —— `TextureProvider`，作用于结构化的 `{ texture(id), textureMeta(id) }` 来源（`PackReader` 满足它）、`.png.mcmeta` 动画、基于 tick 的帧选择和 `interpolate` 混合。`.mcmeta` 只为纵向条带纹理（`height > width`）请求；方形纹理按定义是静态的，因此旧版每张静态纹理一次 404 的开销消失了。
- `src/image/png.ts` —— 无依赖的 PNG 解码/编码，通过 `DecompressionStream` / `CompressionStream`（8 位，颜色类型 0/2/3/4/6，`tRNS`）。
- `src/backends/canvas.ts` —— 在任意 `PixelSurface` 上执行 `DrawList`。
- `src/backends/css3d.ts` —— 构建 `.if-css3d-model` 场景，每个四边形一个 `matrix3d` div，使用染色精灵 data URL 和 background-position 动画。
- `src/font.ts` —— 用于 `minecraft:font/ascii` 的 `BitmapFont`（16×16 网格，ASCII 从第 2 行开始，前进 6 px，阴影 +1 px）。
- `src/icons.ts` —— `ItemRenderer` / `IconElement`：所有图标共享一个 rAF 循环，用绘制 token 丢弃过期的异步结果，用 `ResizeObserver` 处理设备像素，`prefers-reduced-motion` 冻结，完整释放。
- `src/icons.css` —— 静态图标样式表（发布为 `@itemframe/render/style.css`）：来自 `--if-icon-size` 的 `.if-icon` 盒子，以及 `.if-css3d*` 场景规则，位于 `@layer itemframe`，使用固定的 `if-` 前缀。
- `src/css.ts` —— 仅是类名契约：`STYLE_PREFIX = 'if-'`、`getStylePrefix()` 和 `cls()`（从包根导出为 `styleClass`）。它不再构建或注入样式表。

## 后端

| | Canvas 2D | Software | CSS 3D |
|---|---|---|---|
| 在 Node / SSR 中运行 | 否 | **是** | 否 |
| 输出 | `<canvas>` 像素 | RGBA 缓冲 / PNG | DOM div + `matrix3d` |
| 深度处理 | 画家排序 | 画家排序 | 合成器 `preserve-3d` |
| 过滤 | 最近邻（像素化） | 最近邻（像素化） | 背景图 + `brightness()` |
| 纹理染色 | 缓存的着色帧 canvas | 逐像素乘法 | 缓存的染色 data URL |
| 插值动画 | 交叉淡化（`globalAlpha`） | 交叉淡化（`opacity`） | 离散帧（不交叉淡化） |
| 最适合 | 经典 GUI、CLI 截图 | 测试、CLI、worker | 可缩放 / GPU 合成的图标 |

## 快速开始

图标的规则是一张静态样式表，因此在宿主中导入一次（见[样式表](#样式表)）：

```ts
import '@itemframe/render/style.css';
```

```ts
import { ModelResolver } from '@itemframe/model';
import { ItemRenderer, SoftwareSurface } from '@itemframe/render';

// 浏览器：每个图标一个共享调度器和纹理缓存
const renderer = new ItemRenderer({ textures: reader, models: new ModelResolver({ reader }) });
const icon = renderer.createElement({ id: 'minecraft:diamond_sword', count: 1 });
document.body.append(icon.el);
// 后续：icon.dispose(); renderer.dispose();

// Node：直接渲染到 RGBA（无 DOM）
const surface = new SoftwareSurface(16, 16);
await renderer.renderTo(surface, { id: 'minecraft:diamond_sword', count: 1 });
```

子路径导出让打包产物更小：`@itemframe/render/surface`、`/font`、`/png`、`/style.css`。

## 样式表

图标盒子和 CSS 3D 场景需要一张小样式表，以 `@itemframe/render/style.css` 发布（由 `src/icons.css` 构建为 `dist/icons.css`）。使用打包器时按上面的快速开始那样 `import '@itemframe/render/style.css'` 导入一次。

- `.if-icon` 用 `--if-icon-size` 给外层盒子定尺寸。`IconElement` 写入该自定义属性（`size` 选项 / `setSize()`），因此它不是内联 `width`；从 CSS 调整大小时针对 `.if-icon` 的 `width`/`height`，`ResizeObserver` 会让 canvas 后备存储保持同步。
- `.if-icon-canvas` 填满盒子。
- `.if-css3d*` 负责 CSS 3D 场景布局；每个面的几何是内联的投影输出，不是可重设的界面装饰。
- 每条规则都在 `@layer itemframe` 中，使用固定的 `if-` 前缀。

原生 ESM 宿主改为链接 `dist/icons.css`（模块脚本不能 import CSS）——`examples/playground/index.html` 直接链接源文件。这张样式表与 UI 的分开：渲染界面的页面需要 `@itemframe/render/style.css`、`@itemframe/ui/style.css`，以及（使用创造模式物品栏或配方书时）`@itemframe/presets/style.css`。

CSS 只编写一次，绝不在 JavaScript 中组装。`buildIconStyles`、`ensureIconStyles`、`removeIconStyles`、`setStylePrefix` 和 `DEFAULT_STYLE_PREFIX` 导出，以及注入的 `<style>` 元素都已不存在；`STYLE_PREFIX`、`getStylePrefix()` 和 `styleClass()` 是类名契约。需要不同前缀的宿主必须在构建时后处理 CSS。
