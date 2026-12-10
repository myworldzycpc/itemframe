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

- `src/pipeline.ts` —— 显示变换、视图空间背面剔除、画家排序、front/side GUI 光照、染色解析。纯函数且确定性。
- `src/surface/` —— 唯一的光栅化原语：`drawImage({ image, sourceRect, matrix, clip, shade, tint })`。`SoftwareSurface` 直接采样 RGBA（node/CLI/测试）；`Canvas2DSurface` 缓存着色+染色后的帧精灵，并使用 `clip`/`setTransform`。
- `src/texture.ts` —— `TextureProvider`，作用于结构化的 `{ texture(id), textureMeta(id) }` 来源（`PackReader` 满足它）、`.png.mcmeta` 动画、基于 tick 的帧选择和 `interpolate` 混合。
- `src/image/png.ts` —— 无依赖的 PNG 解码/编码，通过 `DecompressionStream` / `CompressionStream`（8 位，颜色类型 0/2/3/4/6，`tRNS`）。
- `src/backends/canvas.ts` —— 在任意 `PixelSurface` 上执行 `DrawList`。
- `src/backends/css3d.ts` —— 构建 `.if-css3d-model` 场景，每个四边形一个 `matrix3d` div，使用染色精灵 data URL 和 background-position 动画。
- `src/font.ts` —— 用于 `minecraft:font/ascii` 的 `BitmapFont`（16×16 网格，ASCII 从第 2 行开始，前进 6 px，阴影 +1 px）。
- `src/icons.ts` —— `ItemRenderer` / `IconElement`：所有图标共享一个 rAF 循环，用绘制 token 丢弃过期的异步结果，用 `ResizeObserver` 处理设备像素，`prefers-reduced-motion` 冻结，完整释放。
- `src/css.ts` —— 一个幂等样式表，位于 `@layer itemframe`，带前缀（`if-`），库被加载两次也安全。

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

子路径导出让打包产物更小：`@itemframe/render/surface`、`/font`、`/png`。
