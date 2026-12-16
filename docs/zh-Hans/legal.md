# 资产、商标与许可（Legal）

ItemFrame 渲染 Minecraft 内容。这句话没问题；下一句必须小心：**这个库不附带任何 Minecraft 内容。**

## 1. ItemFrame 的许可证覆盖什么

本仓库的源代码以 MIT 许可（见 [LICENSE](../../LICENSE)）。它覆盖：

- ItemFrame 贡献者编写的 TypeScript 和 CSS；
- `docs/` 中的文档；
- 示例页面，除非某个示例被明确记录为加载用户提供的资产；
- 原创美术资源，如果以后在 `packages/*/assets/` 下添加。

## 2. 它不覆盖、也从不包含什么

Mojang 的[使用指南](https://www.minecraft.net/en-us/usage-guidelines)对“资产”的定义很宽：代码、图形、纹理、图像、模型、声音、音乐、语言文件。未经单独许可，不得再分发它们。

因此本仓库不得包含，PR 也不得添加：

- 来自客户端 jar 的 `assets/minecraft/**`；
- 来自客户端 jar 或服务端 jar 的 `data/minecraft/**`；
- `*.png` 物品/方块纹理、GUI 纹理、字体图集；
- `*.ogg` 声音；
- 从游戏复制的 `lang/*.json` 文件；
- 包含上述任何内容的 `.jar`、`.zip` 或 `.pack` 文件；
- 由上述内容构建的派生图集或预渲染图标表。

`.gitignore` 排除了常规输出位置（`.packs/`、`examples/**/pack/`、`demo-dist/`），因此本地构建不会被意外提交。

## 3. 用户如何提供资产

三条受支持的途径，都让字节留在用户的机器或服务器上：

1. **在本地构建包**：用 `itemframe-cli pack build` 从用户拥有的客户端 jar、模组和资源包构建，然后提供该目录。这是 wiki 或个人站点的推荐途径。
2. **指向用户运营的现有 CDN。**
3. **在浏览器中通过 File API 拖放资源包**；包只在内存中读取，从不上传。

因此 ItemFrame 的演示页面初始为空，显示“加载包”提示，而不是捆绑纹理。

## 4. 商标

- “Minecraft”是 Mojang Studios / Microsoft 的商标。
- ItemFrame **不是**官方 Minecraft 产品，未经 Mojang Studios 或 Microsoft 批准，也不与其关联。README 和每个已发布包的描述都必须说明这一点。
- 包名 `itemframe` 刻意避开了 “Minecraft” 一词。关键词提到它是为了方便被发现，指南容忍这一点；产品名则不。
- 文档中的截图不得暗示背书。

## 5. 唯一附带几何体的包：`@itemframe/entity-models`

该包包含立方体**物品模型 JSON**，用于原版以实体方式渲染的物品（箱子、床、旗帜、潜影盒、头颅）。它是可选的，与核心包分离，且不包含纹理。

它的包含规则是机械的，而不是主观判断：只有原版客户端对该物品**没有几何体**（其 `models/item/<id>.json` 不存在或没有 `elements`），且本地文件与客户端副本不是逐字节相同时，模型才会被附带。这正是让几何体成为原创作品而非 Mojang 资产衍生物的原因；`scripts/generate-special-bases.mjs` 从人工编写的源集合重新生成底模，来源规则与审计结果见 [`packages/entity-models/PROVENANCE.md`](../../packages/entity-models/PROVENANCE.md)。

以下各项仍然适用：没有纹理、没有声音、没有语言文件。

## 6. 影响设计的第三方代码

- 两个原始站点（`randommech-site-fork`、`mech-site`）由同一位作者编写，是行为规格的直接来源。它们的代码被重新架构，而不是复制；如果某个公式或常量保留了下来（GUI 明暗表、CSS `matrix3d` 转换、仿射裁剪技巧），那是因为它编码了关于游戏的事实，而不是表达作者身份。
- `crafting-calculator`（GPLv3）影响了规划器的*问题陈述*。它的实现没有被使用：这里的规划器是独立的、确定性的求解器，算法不同。没有包含该项目的任何代码、配方数据或图标。见 [crafting-calculator-review.md](../_internal/crafting-calculator-review.md)。
- 字体（`Minecraft.otf`、`unifont.otf`）**没有**捆绑。位图字体路径从用户自己的包读取 `ascii.png`；没有安装 Minecraft 字体时，DOM 字体栈回退到系统等宽字体。

## 7. 发布包前的检查清单

- [ ] `npm run verify:tarballs` 通过：所有 `exports`/`bin` 目标与复制后的样式表都在 tarball 里（`prepack` 在干净工作树上构建 `dist/`），且没有泄漏 `assets/minecraft`、`*.png`、`*.ogg`、`*.jar`。
- [ ] scoped 包声明 `"publishConfig": { "access": "public" }`，否则免费组织首次发布会以 402 失败（`verify:tarballs` 会强制检查）。
- [ ] tarball 中包含 `LICENSE`（`files` 默认包含它）。
- [ ] README 包含非关联声明。
- [ ] 任何新夹具都使用手绘占位纹理，提交在 `packages/*/test/fixtures/` 下并记录为原创作品。
- [ ] `docs/zh-Hans/legal.md`（本文件）仍然准确。
