# @itemframe/core

[简体中文](README.zh-Hans.md)

The dependency-free foundation of [ItemFrame](../../README.md): ids, registries,
typed events, disposables, locales, text components, `ItemStack` and the small
maths shared by every other package.

No DOM, no Node APIs, no dependencies. It runs in a browser, a worker, Node and
during SSR.

```bash
npm install @itemframe/core
```

## What is in it

| Area | Exports | Why it is here |
|---|---|---|
| Ids | `normalizeId`, `splitId`, `isTag`, `tagRef` | Minecraft addresses everything by `namespace:path`; canonicalising at the edges stops `Diamond` and `minecraft:diamond` being two items |
| Registry | `Registry`, `LayeredRegistry` | extension points (screens, renderers, recipe types) need one observable contract |
| Events | `Emitter` | replaces `window.inventoryApp` polling with typed, per-instance events |
| Lifecycle | `Disposable`, `DisposableStore`, `toDisposable` | every object that owns a listener or timer must be able to release it |
| Locale | `Locale`, `itemNameKey`, `formatTemplate` | language files with a fallback chain, no hard-coded strings |
| Text | `resolveText`, `TextComponent`, `appendLegacy` | one projection of Minecraft's text format for both DOM and canvas |
| Stacks | `ItemStack`, `normalizeStack`, `mergeInto`, `takeFromStack` | items carry component data, so identity includes it |
| Limits | `StackLimitResolver` | four layers (component → index → rule → default) instead of a hard-coded table |
| Maths | `Vec3`, `Mat3`, `eulerToMat3` | `Rx * Ry * Rz` in one place, so both renderers agree |

## Example

```ts
import { Emitter, Registry, normalizeStack, createStackLimitResolver } from '@itemframe/core';

const events = new Emitter<{ 'stack:change': { id: string; count: number } }>();
const sub = events.on('stack:change', ({ id, count }) => console.log(id, count));

const stack = normalizeStack(['minecraft:diamond', 99])!; // clamped to 64
events.emit('stack:change', { id: stack.id, count: stack.count });

sub.dispose(); // listeners are always disposable
```

## Design notes

- **Ids are strings.** JSON-native, usable as `Map` keys, cheap to compare. The
  canonical form is enforced by `normalizeId` at every entry point.
- **Stacks are mutable records.** Dragging items mutates `count` constantly;
  operations that change identity return a new record instead.
- **Events are synchronous.** Coalescing belongs to the layer that owns a frame,
  not to the emitter.
- **Disposal is explicit.** `Emitter.dispose()` seals the emitter so
  use-after-dispose throws instead of silently dropping events.

## Licence

MIT. Contains no Minecraft assets — see [docs/en/legal.md](../../docs/en/legal.md).
