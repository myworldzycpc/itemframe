# 文档索引（Documentation index）

[English](../en/README.md)

如果还没构建过包（pack），请先读[快速上手](getting-started.md)。其余页面要么是参考，要么是设计说明。

## 指南

| 页面 | 内容 |
|---|---|
| [快速上手](getting-started.md) | 安装、构建包、渲染第一个图标、打开界面 |
| [资源包](packs.md) | 包来源（pack source）、覆盖顺序、`pack.json`、索引文件、诊断 |
| [渲染](rendering.md) | `ModelIR`、投影、Canvas/CSS 3D/软件表面、纹理、字体、图标、静态图标样式表 |
| [GUI 系统](ui.md) | `ScreenView`、槽位控件、`GuiLayer`、进度挂件、`CursorLayer`、`TooltipManager`、字体、CSS 样式契约、输入绑定、Ponder 提示、引导对话框、模态框、界面文案 |
| [物品栏](inventory.md) | 槽位、容器、光标、`Menu`（选择/销毁槽）、点击矩阵、快速移动、结果提供者、事件 |
| [配方与规划器](recipes.md) | 解析、匹配、放置、依赖图、补丁、`planCrafting` |
| [预设界面](presets.md) | 所有原版界面、熔炉模拟、共享物品栏、数据模型 |
| [UI 预设](presets-ui.md) | 创造模式物品栏与配方书面板，以及它们的静态样式表（`@itemframe/presets/style.css`） |
| [实体模型](entity-models.md) | 箱子、床、旗帜等以实体方式渲染的物品所用的可选几何叠加层 |
| [命令行](cli.md) | `pack build`（过滤器、资源存储）、`pack merge`、`pack validate`、编程接口 |
| [迁移](migration.md) | 从两个原始站点迁移、旧调用点映射、检查清单 |

## 设计与背景

| 页面 | 内容 |
|---|---|
| [架构](architecture.md) | 分层、四个契约、设计决策及其理由 |
| [已知限制](limitations.md) | 未实现的内容、原因，以及每个缺口的变通方案 |
| [法律](legal.md) | 资产、商标、许可——发布前必读 |

## 内部文档（中文，工作文档）

| 页面 | 内容 |
|---|---|
| [评估（Assessment）](../_internal/assessment.md) | 对两个原始站点的初始评估，以及构建 ItemFrame 的决定 |
| [功能清单（Features）](../_internal/features.md) | 规划阶段逐包整理的功能清单 |
| [合成计算器评审（Crafting calculator review）](../_internal/crafting-calculator-review.md) | 对外部计算器的集成评审，以及为什么规划器是重写实现 |

## 本组页面的约定

- import 路径就是真实的包名（`@itemframe/render`、`@itemframe/recipes/planner`、`itemframe`）；
- 示例代码在命名源文件时，假定采用仓库布局（`packages/<name>/src`）；
- 已规定但尚未实现的行为会被明确指出，而不会描述成已经可用；
- 链接都是相对链接，因此在 GitHub 上和本地检出中从 `docs/zh-Hans/` 打开都能正确显示。
