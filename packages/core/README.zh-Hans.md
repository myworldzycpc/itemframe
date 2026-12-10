# @itemframe/core

[English](README.md)

[ItemFrame](../../README.md) 的无依赖基础：id、注册表、类型化事件、可释放对象、语言区域、文本组件、`ItemStack`，以及所有其他包共享的小型数学。

没有 DOM、没有 Node API、没有依赖。它可在浏览器、worker、Node 和 SSR 中运行。

```bash
npm install @itemframe/core
```

## 里面有什么

| 领域 | 导出 | 为什么在这里 |
|---|---|---|
| id | `normalizeId`、`splitId`、`isTag`、`tagRef` | Minecraft 用 `namespace:path` 寻址一切；在边界处规范化，能避免 `Diamond` 和 `minecraft:diamond` 变成两个物品 |
| 注册表 | `Registry`、`LayeredRegistry` | 扩展点（界面、渲染器、配方类型）需要一个可观察的契约 |
| 事件 | `Emitter` | 用类型化的按实例事件取代 `window.inventoryApp` 轮询 |
| 生命周期 | `Disposable`、`DisposableStore`、`toDisposable` | 每个拥有监听器或定时器的对象都必须能释放它 |
| 语言区域 | `Locale`、`itemNameKey`、`formatTemplate` | 带回退链的语言文件，没有硬编码字符串 |
| 文本 | `resolveText`、`TextComponent`、`appendLegacy` | 对 Minecraft 文本格式的一种投影，同时服务 DOM 和 canvas |
| 堆叠 | `ItemStack`、`normalizeStack`、`mergeInto`、`takeFromStack` | 物品携带组件数据，因此身份包含它 |
| 上限 | `StackLimitResolver` | 四层（组件 → 索引 → 规则 → 默认），而不是硬编码表 |
| 数学 | `Vec3`、`Mat3`、`eulerToMat3` | `Rx * Ry * Rz` 只存在于一处，两个渲染器因此一致 |

## 示例

```ts
import { Emitter, Registry, normalizeStack, createStackLimitResolver } from '@itemframe/core';

const events = new Emitter<{ 'stack:change': { id: string; count: number } }>();
const sub = events.on('stack:change', ({ id, count }) => console.log(id, count));

const stack = normalizeStack(['minecraft:diamond', 99])!; // 钳制到 64
events.emit('stack:change', { id: stack.id, count: stack.count });

sub.dispose(); // 监听者总是可丢弃
```

## 设计说明

- **id 是字符串。** JSON 原生、可作 `Map` 键、比较廉价。规范形式由每个入口处的 `normalizeId` 强制执行。
- **堆叠是可变记录。** 拖动物品会不断修改 `count`；改变身份的操作则返回新记录。
- **事件是同步的。** 合并属于拥有帧的层，而不属于发射器。
- **释放是显式的。** `Emitter.dispose()` 封住发射器，因此释放后使用会抛异常，而不是静默丢弃事件。

## 许可

MIT。不包含 Minecraft 资产——见 [docs/zh-Hans/legal.md](../../docs/zh-Hans/legal.md)。
