/**
 * UI contracts.
 *
 * `@itemframe/ui` deliberately does **not** import `@itemframe/render` or
 * `@itemframe/assets`. Both are injected as small interfaces:
 *
 * - an {@link IconFactory} draws an item icon (Canvas, CSS 3D, static image, or a
 *   test double);
 * - an {@link ImageUrlResolver} turns a texture id into a URL for GUI backgrounds.
 *
 * That keeps the UI testable with two stubs, lets the umbrella package choose
 * backends, and — most importantly — means this package's tests run in Node with
 * no canvas and no packs.
 */

import type { ItemStack, Locale, TextComponent } from '@itemframe/core';
import type { SlotRole } from '@itemframe/inventory';
import type { FontStack } from './font.ts';

/** A live icon element. */
export interface IconHandle {
  readonly el: HTMLElement;
  /** Change the stack; `null` clears the icon. */
  setStack(stack: ItemStack | null): void;
  /** Resize in CSS pixels (icons are square). */
  setSize(size: number): void;
  /** True when the icon plays an animation and needs periodic repaints. */
  readonly animated: boolean;
  dispose(): void;
}

/** Options for an icon. */
export interface IconOptions {
  /** Edge length in CSS pixels. Defaults to 16 (one GUI slot). */
  size?: number;
  /** Display context; icons are `gui` almost always. */
  context?: string;
  /** Class name applied to the root element. */
  className?: string;
}

/** Creates icons. Implemented by `@itemframe/render`'s `ItemRenderer`. */
export type IconFactory = (stack: ItemStack | null, options?: IconOptions) => IconHandle;

/** Resolves a texture id (`minecraft:gui/container/furnace`) to a URL. */
export type ImageUrlResolver = (textureId: string) => Promise<string | null>;

/**
 * Everything the UI needs from its host.
 *
 * Every field has a safe default, so `createScreen()` works with nothing but a
 * document — useful for tests and for hosts that only want layout.
 */
export interface UiEnvironment {
  /** Draws item icons. Defaults to a text placeholder showing the item id. */
  readonly createIcon?: IconFactory;
  /** Resolves GUI background textures. Defaults to "no background". */
  readonly resolveImageUrl?: ImageUrlResolver;
  /** Translations for `translatable` components. */
  readonly locale?: Locale;
  /** Document to create nodes in. Defaults to the global document. */
  readonly document?: Document;
  /** Base GUI scale; multiplies every authored pixel. Defaults to 1. */
  readonly scale?: number;
  /**
   * Font stack used to render text. Defaults to `VANILLA_FONT_STACK`, which
   * draws ASCII with a 1px shadow and Unicode glyphs (Unifont) with a 0.5px
   * shadow, so a name like "TNT矿车" gets both offsets in one string.
   */
  readonly fonts?: FontStack;
  /** Called for non-fatal UI problems (missing background, failed icon). */
  readonly onDiagnostic?: (diagnostic: { code: string; message: string }) => void;
}

/**
 * A placeholder icon used when no factory is supplied.
 * Renders the item id's initials so tests and unstyled hosts stay legible.
 */
export function placeholderIcon(stack: ItemStack | null, options: IconOptions = {}): IconHandle {
  const size = options.size ?? 16;
  const el = document.createElement('div');
  el.className = options.className ?? 'if-icon-placeholder';
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.fontSize = `${Math.max(6, Math.round(size * 0.45))}px`;
  el.style.overflow = 'hidden';
  const render = (value: ItemStack | null) => {
    el.textContent = value ? value.id.split(':').pop()!.slice(0, 2) : '';
    el.title = value ? value.id : '';
  };
  render(stack);
  return {
    el,
    setStack: render,
    setSize: (next) => {
      el.style.width = `${next}px`;
      el.style.height = `${next}px`;
    },
    animated: false,
    dispose: () => el.remove(),
  };
}

/**
 * What a widget contributes to a tooltip.
 *
 * A stack gives the usual item tooltip; `description` is an extra line for widgets
 * that explain themselves (the destroy slot). Keeping the description separate lets
 * the tooltip manager keep showing it while the player carries an item — the stack
 * tooltip would otherwise take over.
 */
export interface SlotTooltip {
  /** Item to describe, or `null` for a description-only tooltip. */
  readonly stack: ItemStack | null;
  /** Localisation key or plain text shown under the item name. */
  readonly description?: string;
}

/** Options accepted by the tooltip renderer. */
export interface TooltipOptions {
  readonly locale?: Locale;
  /** Font stack for tooltip text; defaults to the vanilla pair. */
  readonly fonts?: FontStack;
  readonly iconFactory?: IconFactory;
  /** Extra lines appended to every tooltip, e.g. `["§7minecraft:diamond"]`. */
  readonly extraLines?: (stack: ItemStack) => TextComponent[];
  /** Maximum tooltip width in CSS pixels. Defaults to 240. */
  readonly maxWidth?: number;
  /** Render item icons inline at 16px each. */
  readonly showIcons?: boolean;
  /**
   * Show the raw item id under the name.
   *
   * Off by default: real tooltips show the name, not `minecraft:black_dye`. A wiki
   * can turn it on for debugging or for readers who want the id.
   */
  readonly showItemId?: boolean;
}

/** A slot as authored in a screen definition. */
export interface SlotPlacement {
  readonly id: string;
  /** GUI-space coordinates (the 176×166 grid). */
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  readonly role?: SlotRole;
  readonly container?: string;
  /** Slot cannot receive items. */
  readonly readOnly?: boolean;
}

/** Non-slot UI attached to a screen. */
export type WidgetDefinition =
  | { readonly type: 'label'; readonly id?: string; readonly x: number; readonly y: number; readonly text: TextComponent; readonly color?: string }
  | { readonly type: 'image'; readonly id?: string; readonly x: number; readonly y: number; readonly texture: string; readonly width?: number; readonly height?: number; readonly uv?: readonly [number, number, number, number] }
  | { readonly type: 'button'; readonly id: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly label: TextComponent; readonly icon?: ItemStack }
  | { readonly type: 'custom'; readonly id: string; readonly x: number; readonly y: number; readonly create: (environment: UiEnvironment) => HTMLElement }
  /**
   * A partially filled sprite, e.g. the furnace's flame or cook arrow.
   *
   * Vanilla draws these by cropping the sprite to the progress fraction rather
   * than scaling it, so the widget keeps the authored box and only changes how
   * much of the background is visible. `direction` is the axis the fill grows
   * along; `up` anchors at the bottom because the flame burns upwards.
   */
  | {
      readonly type: 'progress';
      readonly id: string;
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly texture: string;
      readonly direction: 'right' | 'up';
    };

/**
 * Declarative description of a Minecraft-style container screen.
 *
 * Presets in `@itemframe/presets` are exactly these objects, which means a host
 * can re-lay-out the vanilla crafting table, or invent a machine tab, without
 * writing DOM code.
 */
export interface ScreenDefinition {
  /** `namespace:path`, e.g. `minecraft:crafting_table`. */
  readonly id: string;
  /** Window title drawn above the slots. */
  readonly title?: TextComponent;
  /**
   * Skip the automatic window title.
   *
   * Vanilla puts the station name *inside* the GUI (the "Crafting" label above the
   * grid), so a definition that already declares a label widget must not also have a
   * title drawn above the panel — that is how "合成" ended up on screen twice.
   */
  readonly titleHidden?: boolean;
  /** GUI background texture id; omitted for a bare grid. */
  readonly texture?: string;
  /** GUI size in authored pixels. Defaults to 176×166. */
  readonly size?: readonly [number, number];
  /**
   * Size of the background sheet in pixels.
   *
   * Container sheets are 256×256 with the GUI in the top-left corner, so the
   * background is cropped rather than stretched. Omit it and the size is measured
   * from the loaded image; declare it to avoid the extra decode.
   */
  readonly textureSize?: readonly [number, number];
  /** Where the slot overlay sits relative to the GUI origin. */
  readonly slotOrigin?: readonly [number, number];
  readonly slots: readonly SlotPlacement[];
  readonly widgets?: readonly WidgetDefinition[];
  /** Quick-move routing for this screen. */
  readonly quickMove?: readonly {
    readonly sources: readonly string[];
    readonly targets: readonly (readonly string[])[];
  }[];
  /** Free-form tags consumed by presets (`recipeBook`, `creativeTabs`, ...). */
  readonly flags?: Readonly<Record<string, unknown>>;
}
