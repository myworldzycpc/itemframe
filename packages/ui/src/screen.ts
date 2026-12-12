/**
 * Declarative screens.
 *
 * A preset is nothing more than a {@link ScreenDefinition} plus behaviour; this
 * module turns that data into DOM. The coordinate system is the vanilla GUI grid
 * (176×166 authored pixels), and the whole grid is scaled as one unit by
 * `--if-scale`, so slot positions never have to be recomputed when the host
 * resizes.
 *
 * Icons and counts are *hosted*, not drawn: an {@link IconFactory} fills each
 * slot, which is what lets the same screen run on Canvas, CSS 3D or a test stub.
 */

import { getDeclaredMaxStackSize, type ItemStack } from '@itemframe/core';
import { cls, h, removeElement } from './dom.ts';
import { SlotWidget, type SlotWidgetOptions } from './slot-widget.ts';
import { textElement } from './text.ts';
import type {
  IconFactory,
  IconHandle,
  ScreenDefinition,
  SlotPlacement,
  SlotTooltip,
  UiEnvironment,
  WidgetDefinition,
} from './types.ts';

/** Default authored GUI size. */
export const GUI_WIDTH = 176;
/** Default authored GUI height. */
export const GUI_HEIGHT = 166;

/** Options for {@link ScreenView}. */
export interface ScreenViewOptions {
  readonly definition: ScreenDefinition;
  readonly environment?: UiEnvironment;
  /** Reads the stack for a slot; the view calls it on every refresh. */
  readonly getStack?: (slotId: string) => ItemStack | null;
  /** Initial GUI scale. Defaults to the environment's scale or 1. */
  readonly scale?: number;
  /**
   * Build the widget for a slot.
   *
   * Defaults to a plain {@link SlotWidget}. Presets pass a factory to swap in
   * picker/destroy widgets for slots that are not backed by a container.
   */
  readonly widgetFactory?: (slot: SlotPlacement) => SlotWidget;
  /** Tooltip provider per slot; registered with the document's tooltip manager. */
  readonly tooltipFor?: (slot: SlotPlacement) => (() => SlotTooltip | null) | undefined;
}

/**
 * The rendered screen.
 *
 * Owns DOM only: it never mutates inventory state. Widgets emit through
 * {@link ScreenView.events}, and the binding layer decides what an interaction
 * means.
 */
export class ScreenView {
  readonly definition: ScreenDefinition;
  readonly el: HTMLElement;
  /** The scaled 176×166 layer that slots are positioned in. */
  readonly gui: HTMLElement;
  readonly slotElements = new Map<string, HTMLElement>();
  readonly widgetElements = new Map<string, HTMLElement>();

  private readonly environment: UiEnvironment;
  private readonly getStack: (slotId: string) => ItemStack | null;
  private readonly slotWidgets = new Map<string, SlotWidget>();
  private readonly widgetFactory: ((slot: SlotPlacement) => SlotWidget) | undefined;
  private readonly tooltipFor: ((slot: SlotPlacement) => (() => SlotTooltip | null) | undefined) | undefined;
  private readonly placements = new Map<string, SlotPlacement>();
  /** Progress widgets, for screens whose state advances over time (furnace). */
  private readonly progressWidgets = new Map<
    string,
    { el: HTMLElement; widget: Extract<WidgetDefinition, { type: 'progress' }>; value: number }
  >();
  private iconFactory: IconFactory;
  /** The factory the view was built with, used for widgets created later. */
  private environmentIconFactory: IconFactory | undefined;
  private scale: number;
  private backgroundEl: HTMLElement | null = null;
  private highlighted: string | null = null;
  private disposed = false;

  constructor(options: ScreenViewOptions) {
    const doc = options.environment?.document ?? document;
    this.definition = options.definition;
    this.environment = options.environment ?? {};
    this.getStack = options.getStack ?? (() => null);
    this.iconFactory = this.environment.createIcon ?? ((stack, opts) => placeholder(stack, opts));
    this.environmentIconFactory = this.environment.createIcon;
    this.scale = options.scale ?? this.environment.scale ?? 1;

    const [width, height] = this.definition.size ?? [GUI_WIDTH, GUI_HEIGHT];

    // Authored geometry lives in custom properties: the stylesheet turns them into
    // width/height/transform, and a page can override any of them per screen.
    this.el = h('div', {
      className: `${cls('root')} ${cls('screen')} ${cls('preset')}`,
      attrs: { 'data-screen': this.definition.id, role: 'dialog', 'aria-label': this.titleText() },
    });
    this.el.style.setProperty('--if-screen-w', `${width}px`);
    this.el.style.setProperty('--if-screen-h', `${height}px`);
    this.el.style.setProperty('--if-scale', String(this.scale));

    this.gui = h('div', { className: cls('gui') });
    this.el.append(this.gui);

    this.buildBackground(doc, width, height);
    this.buildTitle(doc);
    for (const slot of this.definition.slots) this.buildSlot(doc, slot);
    for (const widget of this.definition.widgets ?? []) this.buildWidget(doc, widget);
    this.refresh();
  }

  /** Access the environment the view was built with (for widgets). */
  get environmentRef(): UiEnvironment {
    return this.environment;
  }

  /** Current GUI scale. */
  get currentScale(): number {
    return this.scale;
  }

  /** Change the GUI scale; repositions every slot without rebuilding icons. */
  setScale(scale: number): void {
    if (!Number.isFinite(scale) || scale <= 0) return;
    this.scale = scale;
    // The stylesheet derives both the transformed GUI and the outer box from this.
    this.el.style.setProperty('--if-scale', String(scale));
  }

  /**
   * Fit the screen to a container's width, capped so it never overflows the
   * viewport. Mirrors the "smooth scaling" the original pages implemented.
   */
  fitTo(container: HTMLElement, maxScale = 4): number {
    const rect = container.getBoundingClientRect();
    const [width, height] = this.definition.size ?? [GUI_WIDTH, GUI_HEIGHT];
    if (!rect.width) return this.scale;
    const byWidth = rect.width / width;
    const byHeight = rect.height ? rect.height / height : byWidth;
    const next = Math.max(0.5, Math.min(maxScale, Math.min(byWidth, byHeight)));
    this.setScale(next);
    return next;
  }

  /** Re-read every slot from the inventory and repaint what changed. */
  refresh(): void {
    for (const slotId of this.placements.keys()) this.setStack(slotId, this.getStack(slotId));
  }

  /**
   * Paint `stack` over a slot without touching its real contents.
   *
   * Used by the recipe book's ghost preview: the crafting grid keeps its contents,
   * the widget shows the ingredients in red. Cleared by {@link clearDisplayStacks}
   * (which the input binding calls on any click) or by `setDisplayStack(id, null)`.
   */
  setDisplayStack(
    slotId: string,
    stack: ItemStack | null,
    options: { readonly ghost?: boolean } = {},
  ): void {
    this.slotWidgets.get(slotId)?.setDisplayStack(stack, options);
  }

  /** Drop every display override (and ghost wash) in this view. */
  clearDisplayStacks(): void {
    for (const widget of this.slotWidgets.values()) widget.clearDisplayStack();
  }

  /** Update one slot's icon and count. */
  setStack(slotId: string, stack: ItemStack | null): void {
    const widget = this.slotWidgets.get(slotId);
    if (!widget) return;
    widget.setStack(stack);
    const limit = stack ? getDeclaredMaxStackSize(stack) : null;
    if (limit !== null && stack && stack.count >= limit) {
      widget.el.classList.add(cls('slot-full'));
    } else {
      widget.el.classList.remove(cls('slot-full'));
    }
  }

  /** Slot widgets, for hosts that need per-slot behaviour (pickers, destroy). */
  widgetFor(slotId: string): SlotWidget | undefined {
    return this.slotWidgets.get(slotId);
  }

  /** Highlight a slot (hover); `null` clears. */
  setHighlight(slotId: string | null): void {
    if (this.highlighted === slotId) return;
    if (this.highlighted) this.slotWidgets.get(this.highlighted)?.setHighlight(false);
    this.highlighted = slotId;
    if (slotId) this.slotWidgets.get(slotId)?.setHighlight(true);
  }

  /** The slot element under a target, if any. */
  slotFromEvent(event: Event): string | null {
    const target = event.target as HTMLElement | null;
    const slot = target?.closest?.(`.${cls('slot')}`) as HTMLElement | null;
    return slot?.dataset.slot ?? null;
  }

  /** Slot placement metadata (role, container) for a slot id. */
  placement(slotId: string): SlotPlacement | undefined {
    return this.placements.get(slotId);
  }

  /** The element for a widget id, for presets that need to update it. */
  widget(id: string): HTMLElement | undefined {
    return this.widgetElements.get(id);
  }

  /**
   * Set how much of a `progress` widget is filled, from 0 to 1.
   *
   * Values are clamped rather than thrown away: a host's variable frame delta can
   * overshoot the ends when it jumps several ticks at once, and the furnace should
   * show full/empty rather than snap back to the last in-range value.
   */
  setProgress(widgetId: string, value: number): void {
    const entry = this.progressWidgets.get(widgetId);
    if (!entry) return;
    const fraction = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
    entry.value = fraction;
    // The stylesheet turns this into width (right) or height + bottom anchoring (up).
    entry.el.style.setProperty('--if-progress', String(fraction));
  }

  /** Fill fraction of a progress widget, for tests and hosts that mirror it. */
  progress(widgetId: string): number | null {
    return this.progressWidgets.get(widgetId)?.value ?? null;
  }

  /** Swap the icon factory (e.g. when switching Canvas ↔ CSS 3D). */
  setIconFactory(factory: IconFactory): void {
    this.iconFactory = factory;
    this.environmentIconFactory = factory;
    for (const widget of this.slotWidgets.values()) widget.setIconFactory(factory);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const widget of this.slotWidgets.values()) widget.dispose();
    this.slotWidgets.clear();
    this.slotElements.clear();
    this.widgetElements.clear();
    removeElement(this.el);
  }

  // ------------------------------------------------------------- internals

  private titleText(): string {
    return typeof this.definition.title === 'string' ? this.definition.title : this.definition.id;
  }

  private buildBackground(doc: Document, width: number, height: number): void {
    const texture = this.definition.texture;
    if (!texture) {
      // Bare grid fallback: the vanilla "generic 54" look without an image.
      this.gui.append(
        h('div', {
          className: cls('background'),
          style: { background: '#c6c6c6', border: '2px solid #555555', boxSizing: 'border-box' },
        }),
      );
      return;
    }
    const el = h('div', { className: cls('background') });
    this.backgroundEl = el;
    this.gui.append(el);
    // A declared sheet size wins; otherwise measure the loaded image so a non-256
    // sheet (generated test art, other packs) crops at its true size.
    const declared = this.definition.textureSize;
    if (declared) el.style.setProperty('--if-texture-size', `${declared[0]}px ${declared[1]}px`);
    const resolve = this.environment.resolveImageUrl;
    if (!resolve) return;
    resolve(texture)
      .then((url) => {
        if (!url) {
          this.environment.onDiagnostic?.({ code: 'ui/missing-background', message: texture });
          return;
        }
        el.style.setProperty('--if-texture', `url("${url}")`);
        if (declared) return;
        const probe = typeof Image === 'undefined' ? null : new Image();
        if (!probe) return;
        probe.addEventListener('load', () => {
          if (probe.naturalWidth > 0) {
            el.style.setProperty('--if-texture-size', `${probe.naturalWidth}px ${probe.naturalHeight}px`);
          }
        });
        probe.src = url;
      })
      .catch((error) => {
        this.environment.onDiagnostic?.({ code: 'ui/background-error', message: String(error) });
      });
  }

  private buildTitle(doc: Document): void {
    if (!this.definition.title || this.definition.titleHidden) return;
    const [originX, originY] = this.definition.slotOrigin ?? [0, 0];
    const el = h('div', { className: `${cls('widget')} ${cls('title')}` });
    el.append(
      textElement(this.definition.title, {
        locale: this.environment.locale,
        ...(this.environment.fonts ? { fonts: this.environment.fonts } : {}),
        shadow: false,
        document: doc,
      }),
    );
    el.style.setProperty('--if-x', `${originX + 5}px`);
    el.style.setProperty('--if-y', `${originY + 5}px`);
    this.gui.append(el);
  }

  private buildSlot(doc: Document, slot: SlotPlacement): void {
    if (this.slotElements.has(slot.id)) return;
    this.placements.set(slot.id, slot);
    const widget =
      this.widgetFactory?.(slot) ??
      new SlotWidget({
        id: slot.id,
        x: slot.x,
        y: slot.y,
        ...(slot.width !== undefined ? { size: slot.width } : {}),
        environment: this.widgetEnvironment(),
        ...(this.tooltipFor && this.tooltipFor(slot) ? { tooltip: this.tooltipFor(slot)! } : {}),
      } satisfies SlotWidgetOptions);
    this.gui.append(widget.el);
    this.slotWidgets.set(slot.id, widget);
    this.slotElements.set(slot.id, widget.el);
  }

  /** Environment handed to widgets: the host's, plus the current icon factory. */
  private widgetEnvironment(): UiEnvironment {
    return {
      ...this.environment,
      ...(this.environmentIconFactory ? { createIcon: this.environmentIconFactory } : {}),
    };
  }

  private buildWidget(doc: Document, widget: WidgetDefinition): void {
    switch (widget.type) {
      case 'label': {
        const el = h('div', { className: `${cls('widget')} ${cls('title')}` });
        el.style.setProperty('--if-x', `${widget.x}px`);
        el.style.setProperty('--if-y', `${widget.y}px`);
        if (widget.color) el.style.color = widget.color;
        el.append(
          textElement(widget.text, {
            locale: this.environment.locale,
            ...(this.environment.fonts ? { fonts: this.environment.fonts } : {}),
            shadow: false,
            document: doc,
          }),
        );
        this.gui.append(el);
        if (widget.id) this.widgetElements.set(widget.id, el);
        break;
      }
      case 'image': {
        const width = widget.width ?? 16;
        const height = widget.height ?? 16;
        const el = h('div', { className: `${cls('widget')} ${cls('widget-image')}` });
        el.style.setProperty('--if-x', `${widget.x}px`);
        el.style.setProperty('--if-y', `${widget.y}px`);
        el.style.setProperty('--if-w', `${width}px`);
        el.style.setProperty('--if-h', `${height}px`);
        this.environment.resolveImageUrl?.(widget.texture).then((url) => {
          if (url) el.style.setProperty('--if-texture', `url("${url}")`);
        });
        this.gui.append(el);
        if (widget.id) this.widgetElements.set(widget.id, el);
        break;
      }
      case 'button': {
        const el = h('button', {
          className: `${cls('widget')} ${cls('button')} ${cls('widget-button')}`,
          attrs: { type: 'button', 'data-widget': widget.id },
        });
        el.style.setProperty('--if-x', `${widget.x}px`);
        el.style.setProperty('--if-y', `${widget.y}px`);
        el.style.setProperty('--if-w', `${widget.width}px`);
        el.style.setProperty('--if-h', `${widget.height}px`);
        const label = textElement(widget.label, {
          locale: this.environment.locale,
          ...(this.environment.fonts ? { fonts: this.environment.fonts } : {}),
          shadow: false,
          document: doc,
        });
        el.append(label);
        this.gui.append(el);
        this.widgetElements.set(widget.id, el);
        break;
      }
      case 'custom': {
        const el = widget.create(this.environment);
        el.style.position = 'absolute';
        el.style.left = `${widget.x}px`;
        el.style.top = `${widget.y}px`;
        el.dataset.widget = widget.id;
        this.gui.append(el);
        this.widgetElements.set(widget.id, el);
        break;
      }
      case 'progress': {
        // Authored box stays fixed; only the visible slice of the sprite changes,
        // which is exactly how vanilla renders these.
        const el = h('div', { className: cls('progress'), dataset: { direction: widget.direction } });
        el.style.setProperty('--if-x', `${widget.x}px`);
        el.style.setProperty('--if-y', `${widget.y}px`);
        el.style.setProperty('--if-w', `${widget.width}px`);
        el.style.setProperty('--if-h', `${widget.height}px`);
        el.style.setProperty('--if-progress', '0');
        this.gui.append(el);
        this.widgetElements.set(widget.id, el);
        this.progressWidgets.set(widget.id, { el, widget, value: 0 });
        this.environment.resolveImageUrl?.(widget.texture).then((url) => {
          if (!url) {
            this.environment.onDiagnostic?.({ code: 'ui/missing-background', message: widget.texture });
            return;
          }
          el.style.setProperty('--if-texture', `url("${url}")`);
          // Re-apply whatever value was set while the sprite was loading.
          this.setProgress(widget.id, this.progressWidgets.get(widget.id)?.value ?? 0);
        });
        break;
      }
    }
  }
}

/** Fallback icon when no factory is supplied (also used by tests). */
function placeholder(stack: ItemStack | null, options?: { size?: number; className?: string }): IconHandle {
  const size = options?.size ?? 16;
  const el = h('div', {
    className: options?.className ?? 'if-icon-placeholder',
    style: { width: `${size}px`, height: `${size}px`, overflow: 'hidden' },
  });
  const render = (value: ItemStack | null) => {
    el.textContent = value ? value.id.split(':').pop()!.slice(0, 2) : '';
  };
  render(stack);
  return {
    el,
    setStack: render,
    setSize: () => {},
    animated: false,
    dispose: () => el.remove(),
  };
}

/**
 * Resolve slot placements from an inventory layout.
 *
 * Layout helpers in `@itemframe/inventory` carry no coordinates (they are UI
 * concerns), so presets declare both and this function merges them.
 */
export function mergePlacements(
  placements: readonly SlotPlacement[],
  coordinates: Readonly<Record<string, { x: number; y: number }>>,
): SlotPlacement[] {
  return placements.map((placement) => {
    const point = coordinates[placement.id];
    return point ? { ...placement, x: point.x, y: point.y } : placement;
  });
}
