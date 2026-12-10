/**
 * `@itemframe/core` — the dependency-free foundation.
 *
 * Everything in this package is pure TypeScript with no DOM and no Node APIs, so
 * it can run in a browser, in a worker, in Node (CLI, tests) and during SSR.
 *
 * The package answers four questions the rest of the library builds on:
 *
 * 1. *What is a thing?* — {@link ResourceLocation} ids and {@link Registry}.
 * 2. *What is a stack of things?* — {@link ItemStack} plus component data.
 * 3. *How do I say it?* — {@link Locale} and {@link TextComponent}.
 * 4. *How does it live and die?* — {@link Disposable}, {@link Emitter}.
 */

export {
  ItemFrameError,
  invariant,
  isItemFrameError,
  toItemFrameError,
  type ItemFrameErrorCode,
  type ItemFrameErrorDetails,
} from './errors.ts';

export {
  DEFAULT_NAMESPACE,
  formatItemOrTag,
  hasNamespace,
  idNamespace,
  idPath,
  isValidId,
  isTag,
  joinId,
  normalizeId,
  normalizeTag,
  parseItemOrTag,
  splitId,
  tagRef,
  tryNormalizeId,
  type ItemOrTag,
  type ResourceLocation,
} from './resource-location.ts';

export {
  MAT3_IDENTITY,
  VEC3_ZERO,
  add3,
  applyMat3,
  boundsOf,
  clamp,
  cross3,
  dot3,
  eulerToMat3,
  length3,
  lerp,
  lerp3,
  mul3,
  multiplyMat3,
  normalize3,
  round,
  scale3,
  sub3,
  type Aabb,
  type Mat3,
  type Vec2,
  type Vec3,
} from './math.ts';

export {
  NOOP_DISPOSABLE,
  DisposableStore,
  disposableSignal,
  disposeAll,
  isDisposable,
  toDisposable,
  type Disposable,
  type Disposer,
} from './disposable.ts';

export {
  Emitter,
  forwardEvents,
  type EventMap,
  type Listener,
} from './event.ts';

export {
  LayeredRegistry,
  Registry,
  type DuplicatePolicy,
  type RegistryEntry,
  type RegistryOptions,
} from './registry.ts';

export {
  Locale,
  formatTemplate,
  humanizePath,
  itemNameKey,
  type LocaleData,
  type LocaleId,
  type TranslateArgs,
} from './locale.ts';

export {
  RESET_COLOR,
  TEXT_COLORS,
  appendLegacy,
  mergeRuns,
  plainText,
  resolveColor,
  resolveText,
  styleToCss,
  type ClickEvent,
  type HoverEvent,
  type TextColor,
  type TextComponent,
  type TextComponentObject,
  type TextResolveContext,
  type TextRun,
  type TextStyle,
} from './text.ts';

export {
  canMergeInto,
  cloneStack,
  componentKey,
  componentsEqual,
  describeStack,
  getComponent,
  getCustomModelData,
  getDamage,
  getDeclaredMaxStackSize,
  getDurabilityFraction,
  getMaxDamage,
  graphicKey,
  growStack,
  mergeInto,
  normalizeStack,
  sameItem,
  stableStringify,
  stacksEqual,
  takeFromStack,
  withComponent,
  withComponents,
  withoutComponents,
  type CustomModelData,
  type ItemComponents,
  type ItemStack,
  type ItemStackInput,
  type NormalizeStackOptions,
} from './item-stack.ts';

export {
  DEFAULT_STACK_LIMIT_RULES,
  StackLimitResolver,
  createStackLimitResolver,
  type StackLimitResolverOptions,
  type StackLimitRule,
} from './stack-limit.ts';

export { Random, hashString, mulberry32, sharedRandom } from './rng.ts';

export {
  arraysEqual,
  assertNever,
  chunk,
  createDeferred,
  debounce,
  deepMerge,
  formatBytes,
  groupBy,
  isNonNull,
  isPlainObject,
  mapGetOrCreate,
  once,
  range,
  swap,
  unique,
  type Deferred,
} from './util.ts';

export {
  CLICK_SLOP,
  DEFAULT_STACK_LIMIT,
  GUI_WIDTH,
  INVENTORY_GUI_HEIGHT,
  ITEM_SIZE,
  MAX_MODEL_PARENT_DEPTH,
  MAX_TAG_DEPTH,
  MODEL_SIZE,
  SLOT_SIZE,
  TICK_MS,
  TOOLTIP_LINE_HEIGHT,
} from './constants.ts';

/** Library version. Kept in sync with `package.json` by the release script. */
export const VERSION = '0.1.0';
