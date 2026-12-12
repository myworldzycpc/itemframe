/**
 * `@itemframe/ui` — DOM screens, widgets and input binding.
 *
 * The package is renderer-agnostic: it draws item icons through an injected
 * {@link IconFactory} and reads GUI backgrounds through an {@link ImageUrlResolver}.
 * That makes it usable with Canvas, CSS 3D, pre-rendered images or a test double,
 * and keeps its test suite free of canvases and packs.
 *
 * ```ts
 * import { ScreenView, SlotBinding, TooltipController } from '@itemframe/ui';
 *
 * const view = new ScreenView({ definition, environment: { createIcon } });
 * const binding = new SlotBinding({ view, inventory });
 * document.body.append(view.el);
 * ```
 */

export {
  DEFAULT_CLASS_PREFIX,
  cls,
  clsx,
  devicePixelRatio,
  getClassPrefix,
  h,
  measureScale,
  objectUrlFromBytes,
  prefersReducedMotion,
  removeElement,
  replaceChildren,
  trackPointer,
  type ElementProps,
} from './dom.ts';

export { injectStylesheet, removeStylesheet } from './styles.ts';

export { SearchInput, type SearchInputOptions } from './search.ts';

export {
  plainTextOf,
  runsToFragment,
  stopObfuscation,
  textElement,
  textToFragment,
  type TextRenderOptions,
} from './text.ts';

export {
  GuiLayer,
  createGuiLayer,
  type GuiLayerOptions,
  type GuiPart,
} from './layout.ts';

export {
  SlotWidget,
  ItemPickerSlotWidget,
  DestroyItemSlotWidget,
  type SlotWidgetOptions,
} from './slot-widget.ts';

export {
  TooltipManager,
  TOOLTIP_CLASS,
} from './tooltip-manager.ts';

export { CursorLayer } from './cursor-layer.ts';

export {
  ScreenView,
  mergePlacements,
  type ScreenViewOptions,
} from './screen.ts';

export {
  SlotBinding,
  bindSlots,
  type SlotBindingOptions,
} from './binding.ts';

export {
  TooltipController,
  type TooltipAnchor,
} from './tooltip.ts';

export {
  Modal,
  Pagination,
  SearchBox,
  TabBar,
  createButton,
  type ButtonOptions,
  type ModalOptions,
  type PaginationOptions,
  type SearchBoxOptions,
  type TabBarOptions,
  type TabDefinition,
} from './widgets.ts';

export {
  HoldPonder,
  type HoldPonderEventMap,
  type HoldPonderOptions,
  type HoldPonderSegment,
} from './hold.ts';

export { UI_TEXT, uiText, type UiTextSpec } from './i18n.ts';

export {
  PonderPrompt,
  PonderRegistry,
  type PonderEventMap,
  type PonderPromptOptions,
  type PonderSceneData,
} from './ponder.ts';

export {
  InstructionPlayer,
  createInstructionScene,
  instruction,
  type InstructionEventMap,
  type InstructionPlayerOptions,
  type InstructionScene,
  type InstructionStep,
} from './instruction.ts';

export {
  placeholderIcon,
  type IconFactory,
  type IconHandle,
  type IconOptions,
  type ImageUrlResolver,
  type ScreenDefinition,
  type SlotPlacement,
  type TooltipOptions,
  type UiEnvironment,
  type WidgetDefinition,
} from './types.ts';

export {
  VANILLA_FONT_STACK,
  resolveFont,
  segmentByFont,
  type FontSegment,
  type FontSpec,
  type FontStack,
} from './font.ts';
