# 渲染（Rendering）

`@itemframe/render` 把与相机无关的 `ModelIR` 变成像素或 DOM。它负责投影、光栅化和 CSS 3D 场景；它之上的所有东西（`@itemframe/ui`、`@itemframe/presets`、`itemframe`）消费图标和表面。

## ModelIR

`ModelIR` 就是游戏所描述的模型，由 `@itemframe/model` 烘焙（`packages/model/src/types.ts`）：

```ts
type ModelIR = {
  kind: 'model' | 'flat';        // 元素几何，或 generated 精灵图
  quads: Quad[];                 // 模型空间角、0..16的UV、法线、染色、阴影
  layers: TextureRef[];          // 对于 kind === 'flat' 的精灵图，底层在前
  display: RawDisplay;           // 逐上下文变换，未应用
  guiLight: 'front' | 'side';
  bounds: { min: Vec3; max: Vec3 } | null;
};
```

它**没有相机、没有投影、没有排序、没有剔除**。这些都依赖相机，所以每帧才发生；同一个 IR 可以不重新解析就画成 GUI 图标、旋转的预览或等距图像。`Quad` 携带模型空间的 `positions`、`0..16` 单位的 `uvs`、`normal`、`texture`、`tintIndex`、`shade`、`cullface`、`element` 和 `face`，从外部看，角点顺序为 `[top-left, bottom-left, bottom-right, top-right]`。

`display` 映射八个原版上下文。`resolveDisplay(ir.display)` 填入原版默认值，`displayMatrix(display, context)` 返回旋转加平移/缩放（`gui` 是 `rotation [30,225,0]`、`scale 0.625`）。

## 投影

`projectQuads(ir, options)` 是唯一的投影函数：

```ts
import { resolveDisplay } from '@itemframe/model';
import { projectQuads, cameraForContext } from '@itemframe/render';

const display = resolveDisplay(ir.display);
const drawList = projectQuads(ir, {
  display,
  context: 'gui',
  camera: cameraForContext(display, 'gui', { width: 64, height: 64 }), // 可选覆盖
  tints: [0x79c05a],                   // 已解染色颜色，或 (tintIndex) => colour
});
```

投影是**正交**的：`projection = min(viewport) * zoom`；一个点变成 `view = matrix * scale * (point - 8) + translation`，围绕视口中心映射。没有透视除法，意味着平面四边形按仿射映射，因此两个后端都不需要深度缓冲。`Camera` 是 `{ matrix, scale, translation, viewport, zoom? }`；想要转盘的宿主可以自己提供矩阵。`projectQuads` 随后为 `kind: 'flat'` 平铺填充视口（忽略相机，按 `depth` = 层索引保持层顺序，应用 `flatTint`），剔除背面，投影角点，着色，并做画家排序。剔除在视图空间进行：当 `applyMat3(camera.matrix, quad.normal)[2] > 1e-9` 时保留该四边形。

着色在**视图空间**里按旋转后的法线计算：光照固定相对相机，所以图标左侧的面永远更亮、右侧永远更暗——无论模型（或方块状态变体）如何旋转。系数为 `0.4 + 0.6 * clamp(dot(viewNormal, L), 0, 1)`，`L = (-0.354, 0.689, 0.806)`，并用顶面的点积归一化，使 `up` 恰好为 `1`；该向量正好复现默认相机下的 GUI 物品光值（`up = 1`、`east = 0.7`、`north = 0.4`），即原版物品渲染的光照，而非世界光照。`flatShaded` 四边形或 `shade: false` 的模型取 `1`；`gui_light: "front"` 使用视图空间法线的 z 分量（`0.4 + 0.6 * clamp(z, 0, 1)`），朝向观察者的面会变亮。画家排序按 `depth` 升序（远的先画），平局按元素索引决定，因此重复调用的结果深度相等，快照测试稳定。

物品模型定义里的 `transformation` 在烘焙阶段（display 与相机之前）应用：现代物品定义可以给任意 `minecraft:model` 节点（因此也包括 `composite` 的子节点）附加该字段。床是最典型的例子——它的床头与床尾是两块方块模型，床尾带 `translation: [0, 0, 1]`；忽略它就会把两半叠在一起。两种写法都支持：16 个浮点数的行主序矩阵（其平移行不生效，第 16 个值会除以前 12 个值），以及分解形式 `T · R_left · S · R_right`（四元数或轴-角旋转，非单位四元数会给模型乘上 `|q|²` 的缩放）。分解形式的平移以方块为单位，因此乘以 16 换算到模型单位。法线用余子式矩阵变换，镜像变换下剔除依然正确。`minecraft:special` 节点的 `transformation` 刻意不应用：它是按原版实体模型空间写的，而实体模型叠加层给出的模型本身已经以物品空间建模。

静态纹理就是“自身尺寸的一帧”，因此非正方形贴图会保留真实宽高比：`frameWidth`/`frameHeight` 取自解码后的图像尺寸，而不是按正方形假设推算。这对 64×32 的骷髅/苦力怕等实体纹理很关键，否则 UV 会采样到错误的纵向区域。

逐颜色的旗帜面在投影阶段被别名：实体模型叠加层引用 `entity/banner/<colour>`，但原版只有一张白色的 `entity/banner/banner_base` 图集，再按染料色染色。因此 draw-list 条目改为指向 `BANNER_BASE_TEXTURE`，并把 `BANNER_DYE_COLORS` 的取值作为 `tint` 携带，两个后端都对同一批纹素应用它。导出的辅助有 `BANNER_BASE_TEXTURE`、`BANNER_DYE_COLORS` 和 `bannerTextureAlias(id)`（返回 `{ texture, tint } | null`）。

结果是 `DrawList`：`kind`（`'model' | 'flat'`）、`viewport`、`projection`（每方块单位的设备像素）、`transform`（`matrix`、`scale`、`translation`）和 `entries`。每个 `DrawListEntry` 有 `key`、`screen`（四个投影后的 `Vec2`）、`uv`、`corners`（模型空间，CSS 3D 使用）、`texture`、`shade`、`tint`（`0xRRGGBB` 或 `null`）和 `depth`；`drawListTextureIds` 按首次使用顺序列出不重复的纹理，供预加载使用。

## 后端与表面

光栅化边界只有一个原语 `PixelSurface.drawImage(options)`：把一个裁剪过的纹理区域经仿射变换绘制出来，裁剪到凸多边形，并带乘法性的 shade/tint/opacity。`renderToSurface(surface, drawList, textures, timeMs, options)` 通过这个原语执行 `DrawList`（包括动画帧选择和交叉淡化）；表面决定像素如何写入。`textures` 是 `(id) => RenderableTexture | null` 或 `ReadonlyMap`；纹理尚未加载的条目会被跳过并报告，图标层会在 Promise 落定后重绘。`options` 是 `{ clear = true, onMissingTexture }`。

| | Canvas | CSS 3D | Software |
|---|---|---|---|
| 入口 | `Canvas2DSurface` | `buildCss3dScene` | `SoftwareSurface` |
| 需要 DOM | 是 | 是 | 否 |
| 输出 | canvas 像素 | DOM `div` 面 | RGBA 缓冲 |
| 深度排序 | 来自 `DrawList` 的画家排序 | 浏览器合成器 | 画家排序 |
| 动画 | 每个 rAF 重绘 | 每帧设置 `background-position` | 每个 rAF 重绘 |

### CSS 3D 场景

`buildCss3dScene` 创建一个 `div.if-css3d` 根节点，其中包含 `div.if-css3d-model` 场景，以及每个四边形一个 `div.if-css3d-face`；扁平精灵使用 `.if-css3d-flat` / `.if-css3d-flat-layer`。对所有图标都相同的规则（绝对居中、`transform-style: preserve-3d`、像素化背景）位于 `@itemframe/render/style.css`；每个图标各自的几何——`width`/`height`、margin、`transform: matrix3d(...)` 以及染色后的 `background-*`——由投影计算，并在每次绘制时内联写入。那部分几何是渲染器输出，不是宿主重设的界面装饰；图标盒子本身由 CSS 定尺寸（见[图标 DOM 与样式表](#图标-dom-与样式表)）。

### 复用已有的 Canvas

```ts
import { Canvas2DSurface, projectQuads, renderToSurface, TextureProvider } from '@itemframe/render';

const canvas = document.querySelector('canvas')!;
canvas.width = canvas.height = 64;
const surface = new Canvas2DSurface({ context: canvas.getContext('2d')!, width: 64, height: 64 });

const textures = new TextureProvider(reader);   // PackReader satisfies TextureSource
const drawList = projectQuads(ir, {
  display: resolveDisplay(ir.display),
  context: 'gui',
  viewport: { width: surface.width, height: surface.height },
});
await Promise.all(drawListTextureIds(drawList).map((id) => textures.load(id)));
renderToSurface(surface, drawList, (id) => textures.peek(id), 0);
```

`Canvas2DSurface` 把 `texture × shade × tint` 帧预光栅化到离屏 canvas 的 LRU 中（选项 `cacheSize`，默认 64），然后每个四边形只发一次 `clip()` + `setTransform()` + `drawImage()`。

## TextureProvider

`TextureProvider(source, options)` 与一个结构化来源对话，它有两个异步方法：`texture(id)` 和 `textureMeta(id)`；`PackReader` 满足该接口，且无需导入 `@itemframe/assets`。

| 选项 | 默认值 | 作用 |
|---|---|---|
| `cacheSize` | `256` | 解码后纹理的 LRU 大小 |
| `createNative` | 有 `createImageBitmap` 时为 true | 为 Canvas 后端保留 `ImageBitmap` |
| `createObjectUrl` | 在 DOM 中为 true | PNG 图集的 object URL，CSS 3D 使用 |
| `onDiagnostic` | 无 | 接收 `TextureDiagnostic`；`decode` 可覆盖 PNG 解码器 |

方法：`load(id)`（按 Promise 缓存，失败返回 `null`）、`loadAll(ids)`、`peek(id)`（从不加载）、`invalidate(id)`、`size`、`isDisposed` 和 `dispose()`，后者会撤销所有 object URL 并清空缓存；淘汰时也做同样的事。诊断 code：`texture/not-found`、`texture/read-error`、`texture/decode-error`、`texture/meta-error`。

`.png.mcmeta` **只为纵向条带纹理**（解码后 `height > width`）而请求，因为动画图集是方形帧的纵向条带；方形纹理按定义就是静态的，元数据没有可描述的内容。这消除了旧构建里每张静态纹理一次 404 的开销，但也意味着形状不寻常（高于宽）的静态纹理会按帧处理——这与原版动画加载器的规则一致。条带的 `.mcmeta` 不可读时仍会发 `texture/meta-error`；`.mcmeta` 缺失只是让纹理保持非动画。

### 动画

带 `animation` 块的 `<texture>.png.mcmeta` 由 `parseAnimationMeta(meta, imageWidth, imageHeight)` 解析；图集是方形帧的纵向条带，时长以**游戏 tick** 计（`TICK_MS = 50` 毫秒）。

| `.png.mcmeta` 字段 | 行为 |
|---|---|
| `animation.width` / `height` | 帧尺寸；默认取图像宽度和声明的高度，否则取宽度 |
| `animation.frametime` | 每帧 tick 数，向下取整，`>= 1` |
| `animation.frames` | 条目是索引，或 `{ index, time }`；索引会被夹到条带范围内 |
| `animation.interpolate` | `true` 时启用相邻帧之间的交叉淡化 |

只有一帧的条带是静态的（元数据为 `null`）。解码后的纹理暴露 `frameWidth`、`frameHeight`、`frameCount`、`frames`、`animated` 和 `interpolate`。`frameAt(texture, timeMs)` 返回可见的条带索引，先把时间向下取整到 tick，因此动画永远不会超过 20 fps。`frameBlendAt(texture, timeMs)` 返回 `{ from, to, weight }`；weight 在**当前**帧的显示窗口内度量，只有 `interpolate: true` 时才非零，否则 `from === to, weight: 0`。`anyAnimated(textures)` 是便捷谓词；Canvas/软件执行器以 `opacity: weight` 交叉淡化，CSS 场景则每帧重写 `background-position-y`。

## BitmapFont

`BitmapFont` 绘制 Minecraft 的 `minecraft:font/ascii`：16 × 16 的 8 × 8 单元格网格，可打印 ASCII 从**第 2 行**开始（从那里起用 `charCode - 32` 索引）。每个字形前进 **6 px**；`measure('123') === 18`。

```ts
import { BitmapFont } from '@itemframe/render';

const font = await BitmapFont.load(textures);   // defaults to 'minecraft:font/ascii'
font?.drawText(ctx, '64', 2, 2, 2);             // canvas context, GUI px, 2x scale
font?.drawText(surface, '64', 2, 2, 2);         // PixelSurface (Node path)
```

常量：`FONT_COLUMNS = 16`、`FONT_ASCII_START_ROW = 2`、`FONT_CELL_SIZE = 8`、`FONT_ADVANCE = 6`、`FONT_SHADOW_COLOR = 0x3f3f3f`、`FONT_WHITE = 0xffffff`、`DEFAULT_FONT_ID = 'minecraft:font/ascii'`。当图像为空或宽度不能被 16 整除时，`new BitmapFont(image)` 抛出 `render/font-error`。

绘制需要解码后的 RGBA 数据（带色的阴影/白色图集由它构建）；阴影先以 `+1` px 偏移绘制。未映射的字符和控制码会被跳过，但仍会推进画笔。不会创建监听器或定时器。

## ItemRenderer 与共享调度器

`ItemRenderer` 创建的图标共享一个 `TextureProvider` 和一个 `requestAnimationFrame` 循环。选项：`textures`（你自己拥有的来源或提供者）、`models`、`backend`（`'canvas' | 'css3d'`，默认 `'canvas'`）、`dpr`、`reducedMotion`、`onDiagnostic`。

```ts
import { ItemRenderer } from '@itemframe/render';

const renderer = new ItemRenderer({ textures: reader, models: resolver, backend: 'canvas' });
const icon = renderer.createElement(
  { id: 'minecraft:diamond_sword', count: 1 },
  { size: 32, context: 'gui' },          // size defaults to 16 CSS px
);
document.body.append(icon.el);
icon.setBackend('css3d');
icon.dispose();
```

`IconElement` 是 `{ el, backend, size, animated, setStack, setSize, setBackend, dispose }`；`el` 保持稳定，因为 setter 修改其内容而不是替换它。它的类是 `if-icon` 加上后端的类（Canvas 为 `if-icon-canvas`，CSS 3D 为 `if-css3d*` 场景），盒子尺寸通过 `--if-icon-size` 传递（见[图标 DOM 与样式表](#图标-dom-与样式表)）。canvas 后备存储大小是 `round(size * dpr)`；`ResizeObserver` 和渲染器的 `resize` 监听器在 CSS 或 DPR 变化时保持它正确。

- **一个 rAF 循环。** 动画图标订阅模块级调度器，调度器对订阅者做引用计数。两个动画图标只花一个回调；释放最后一个会取消待处理的帧。
- **异步安全。** 每次绘制都带 token；如果堆叠在途中改变，过期的烘焙或纹理解码会被丢弃。在 `prefers-reduced-motion: reduce` 下（可用 `reducedMotion` 覆盖），时间冻结在 0，`animated` 为 `false`。
- **导入时不碰 DOM。** 在 DOM 之外或释放之后，`createElement` 抛出 `render/no-surface`；在 Node 中用 `renderTo`。`renderTo(surface, stack, { context?, time? })` 烘焙、投影并绘制到 `PixelSurface` 上，当模型缺失或纹理加载失败时返回 `false`。诊断：`render/no-model-source`、`render/model-missing`、`render/texture-missing`、`render/no-dom`。

## 图标 DOM 与样式表

`IconElement.el` 是一个带 `data-backend` 的 `div.if-icon`；Canvas 后端在其中追加一个 `.if-icon-canvas`，CSS 3D 后端则使用上面的场景。图标的盒子尺寸作为 `--if-icon-size` 发布在该元素上（`size` 选项，默认 16 CSS px，以及 `setSize()` 写入它），因此盒子由样式表拥有。运行时把该属性内联写入，所以从 CSS 覆盖时应针对计算出的 `width` / `height`——与其他内联自定义属性遵循同一规则——`setSize()` 是 JS 路径；`ResizeObserver` 会把 canvas 后备存储调整为 CSS 实际产生的盒子。

规则作为静态样式表发布：`@itemframe/render/style.css`（由 `src/icons.css` 构建为 `dist/icons.css`），位于 `@layer itemframe`，使用固定的 `if-` 前缀：

| 类 | 负责 |
|---|---|
| `.if-icon` | 盒子：`width`/`height: var(--if-icon-size, 16px)`、相对定位、`image-rendering: pixelated` |
| `.if-icon-canvas` | canvas 填满盒子（`100%`） |
| `.if-css3d`、`.if-css3d-model`、`.if-css3d-face`、`.if-css3d-flat`、`.if-css3d-flat-layer` | CSS 3D 场景布局；每个面的几何保持内联 |

与其他包的样式表一样加载。使用打包器：

```ts
import '@itemframe/render/style.css';
```

原生 ESM 页面用 `<link rel="stylesheet">` 链接 `dist/icons.css`（模块脚本不能 import CSS）——`examples/playground/index.html` 直接链接源文件。这张样式表与 UI 的分开：渲染界面的页面需要全部三张——`@itemframe/render/style.css`、`@itemframe/ui/style.css`，以及（使用创造模式物品栏或配方书时）`@itemframe/presets/style.css`。

CSS 只编写一次，绝不在 JavaScript 中组装。旧的 `buildIconStyles`、`ensureIconStyles`、`removeIconStyles`、`setStylePrefix` 和 `DEFAULT_STYLE_PREFIX` 导出，以及注入的 `<style>` 元素都已不存在。前缀是常量 `if-`（`STYLE_PREFIX`、`getStylePrefix()`），`styleClass(name)`——即 `cls()` 辅助函数，从包根导出——构建带前缀的类名；需要不同选择器命名空间的宿主必须在构建时后处理 CSS。

## 在 Node 中渲染

```ts
import { ItemRenderer, SoftwareSurface, encodePng } from '@itemframe/render';
import { writeFile } from 'node:fs/promises';

const surface = new SoftwareSurface(64, 64);
const renderer = new ItemRenderer({ textures: reader, models: resolver });
if (await renderer.renderTo(surface, { id: 'minecraft:grass_block', count: 1 })) {
  const png = await encodePng({ width: surface.width, height: surface.height, data: surface.data });
  await writeFile('grass_block.png', png);
}
renderer.dispose();
```

`SoftwareSurface(width, height)` 持有一个普通 RGBA `Uint8ClampedArray`；它还提供 `toRgba()`（一份分离的副本）、`getPixel(x, y)` 和 `clear()`。光栅化器基于逆仿射、最近邻和裁剪多边形——刻意不做过滤，因为 Minecraft 纹理是像素画。`decodePng(bytes)` 和 `encodePng(image)` 也从 `@itemframe/render/png` 导出。范围：位深 1、2、4、8，非隔行，颜色类型 0、2、3、4、6，包括 `tRNS`。亚字节位深很重要：原版 GUI 贴图就是 4 位调色板 PNG。隔行与 16 位图像会被拒绝并给出描述性错误。两个方向在 Node 18+ 和当前浏览器中都使用 `DecompressionStream`/`CompressionStream`，采用 PNG 在 `IDAT` 中要求的 **zlib**（`deflate`）封装；CSS 3D 在 Node 中抛出 `render/no-surface`。

## 自定义后端配方

后端只需实现 `PixelSurface`：

```ts
import type { DrawImageOptions, PixelSurface } from '@itemframe/render/surface';

class RecordingSurface implements PixelSurface {
  readonly ops: DrawImageOptions[] = [];

  constructor(readonly width: number, readonly height: number) {}
  clear(): void {
    this.ops.length = 0;
  }

  drawImage(options: DrawImageOptions): void {
    // options.image -> 带有 RGBA `data` (和/或 `native`) 的 SurfaceImage
    // options.matrix -> 仿射映射源矩形局部像素到表面像素
    // options.clip -> 表面像素中的凸多边形，或undefined
    // options.shade / tint / blend / opacity multiply the sampled colour
    this.ops.push(options);
  }
}

const surface = new RecordingSurface(16, 16);
renderToSurface(surface, drawList, texturesById, 0);
```

容易弄错的契约细节：

- `matrix` 映射**源矩形局部**坐标：`sourceRect` 的左上角是 `(0, 0)`；采样图集时要加上 `sourceRect.x/y`。
- `clip` 是表面像素坐标，绕向可正可负，且始终是至少三个点的凸多边形。
- `shade` 缩放 RGB；`tint` 按通道从 `0xRRGGBB` 乘 RGB；两者叠加。`blend: 'copy'` 是替换而非 source-over；`opacity` 是额外的源 alpha，范围 `0..1`。
- `affineForQuad`、`applyAffine`、`invertAffine` 和 `surfaceFromRgba` 从 `@itemframe/render` 和 `@itemframe/render/surface` 导出。

## 释放

| 对象 | `dispose()` 的效果 |
|---|---|
| `IconElement` | 移除 `el`，取消其 rAF 订阅和 `ResizeObserver`，丢弃后端缓存 |
| `ItemRenderer` | 释放它跟踪的每个图标，移除它的 `resize` 监听器，释放它自己创建的提供者，清空 CSS 着色缓存 |
| `TextureProvider` | 清空 LRU 并撤销它创建的每个 object URL |
| `Canvas2DSurface` | 清空着色帧与图集缓存 |
| `Css3dScene` | 移除场景根节点 |

`ItemRenderer.dispose()` 不会释放你传入的 `TextureProvider`——所有权仍归调用方；释放后不残留任何监听器、定时器或 rAF。字节来自哪里见 [packs.md](packs.md)。
