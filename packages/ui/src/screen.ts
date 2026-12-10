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
import { ensureStyles } from './styles.ts';
import { textElement } from './text.ts';
import type {
  IconFactory,
  IconHandle,
  ScreenDefinition,
  SlotPlacement,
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
  private readonly icons = new Map<string, IconHandle>();
  private readonly counts = new Map<string, HTMLElement>();
  private readonly placements = new Map<string, SlotPlacement>();
  /** Progress widgets, for screens whose state advances over time (furnace). */
  private readonly progressWidgets = new Map<
    string,
    { el: HTMLElement; widget: Extract<WidgetDefinition, { type: 'progress' }>; value: number }
  >();
  private iconFactory: IconFactory;
  private scale: number;
  private backgroundEl: HTMLElement | null = null;
  private highlighted: string | null = null;
  private disposed = false;

  constructor(options: ScreenViewOptions) {
    const doc = options.environment?.document ?? document;
    ensureStyles(doc);
    this.definition = options.definition;
    this.environment = options.environment ?? {};
    this.getStack = options.getStack ?? (() => null);
    this.iconFactory = this.environment.createIcon ?? ((stack, opts) => placeholder(stack, opts));
    this.scale = options.scale ?? this.environment.scale ?? 1;

    const [width, height] = this.definition.size ?? [GUI_WIDTH, GUI_HEIGHT];

    this.el = h('div', {
      className: cls('screen'),
      attrs: { 'data-screen': this.definition.id, role: 'dialog', 'aria-label': this.titleText() },
      style: { width: `${width * this.scale}px`, height: `${height * this.scale}px` },
    });

    this.gui = h('div', {
      className: cls('gui'),
      style: {
        width: `${width}px`,
        height: `${height}px`,
        transform: `scale(${this.scale})`,
      },
    });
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
    const [width, height] = this.definition.size ?? [GUI_WIDTH, GUI_HEIGHT];
    this.gui.style.transform = `scale(${scale})`;
    this.el.style.width = `${width * scale}px`;
    this.el.style.height = `${height * scale}px`;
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

  /** Update one slot's icon and count. */
  setStack(slotId: string, stack: ItemStack | null): void {
    const icon = this.icons.get(slotId);
    if (icon) {
      icon.setStack(stack);
    }
    const countEl = this.counts.get(slotId);
    if (countEl) {
      // Vanilla hides the count for single items; showing "1" everywhere looks wrong.
      const label = !stack || stack.count <= 1 ? '' : String(stack.count);
      countEl.textContent = label;
      countEl.style.display = label ? '' : 'none';
      countEl.style.color =
        stack && getDeclaredMaxStackSize(stack) !== null && stack.count >= getDeclaredMaxStackSize(stack)!
          ? '#ff6060'
          : '#ffffff';
    }
    const slotEl = this.slotElements.get(slotId);
    if (slotEl) {
      slotEl.setAttribute('aria-label', stack ? `${stack.id} × ${stack.count}` : 'empty slot');
    }
  }

  /** Highlight a slot (hover); `null` clears. */
  setHighlight(slotId: string | null): void {    if (this.highlighted === slotId) return;
    if (this.highlighted) {
      this.slotElements.get(this.highlighted)?.classList.remove(cls('slot-hover'));
    }
    this.highlighted = slotId;
    if (slotId) this.slotElements.get(slotId)?.classList.add(cls('slot-hover'));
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
    const { el, widget } = entry;
    if (widget.direction === 'up') {
      const height = Math.round(widget.height * fraction);
      el.style.height = `${height}px`;
      el.style.top = `${widget.y + (widget.height - height)}px`;
      // Anchor the sprite to the bottom so the visible part is the lit tip.
      el.style.backgroundPosition = '0 100%';
    } else {
      el.style.width = `${Math.round(widget.width * fraction)}px`;
      el.style.backgroundPosition = '0 0';
    }
  }

  /** Fill fraction of a progress widget, for tests and hosts that mirror it. */
  progress(widgetId: string): number | null {
    return this.progressWidgets.get(widgetId)?.value ?? null;
  }

  /** Swap the icon factory (e.g. when switching Canvas ↔ CSS 3D). */
  setIconFactory(factory: IconFactory): void {
    this.iconFactory = factory;
    for (const [slotId, icon] of this.icons) {
      icon.dispose();
      const next = this.iconFactory(this.getStack(slotId), { size: 16, className: cls('slot-icon') });
      this.slotElements.get(slotId)?.prepend(next.el);
      this.icons.set(slotId, next);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const icon of this.icons.values()) icon.dispose();
    this.icons.clear();
    this.counts.clear();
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
    const el = h('img', {
      className: cls('background'),
      attrs: { alt: '', width, height, draggable: 'false' },
    });
    this.backgroundEl = el;
    this.gui.append(el);
    const resolve = this.environment.resolveImageUrl;
    if (!resolve) return;
    resolve(texture)
      .then((url) => {
        if (url) el.src = url;
        else this.environment.onDiagnostic?.({ code: 'ui/missing-background', message: texture });
      })
      .catch((error) => {
        this.environment.onDiagnostic?.({ code: 'ui/background-error', message: String(error) });
      });
  }

  private buildTitle(doc: Document): void {
    if (!this.definition.title) return;
    const [originX, originY] = this.definition.slotOrigin ?? [0, 0];
    const el = h('div', { className: cls('title') });
    el.append(
      textElement(this.definition.title, {
        locale: this.environment.locale,
        shadow: false,
        document: doc,
      }),
    );
    el.style.left = `${originX + 8}px`;
    el.style.top = `${originY - 12}px`;
    this.gui.append(el);
  }

  private buildSlot(doc: Document, slot: SlotPlacement): void {
    if (this.slotElements.has(slot.id)) return;
    this.placements.set(slot.id, slot);
    const el = h('div', {
      className: cls('slot'),
      dataset: { slot: slot.id },
      attrs: { role: 'button', tabindex: '0' },
      style: {
        left: `${slot.x}px`,
        top: `${slot.y}px`,
        width: `${slot.width ?? 16}px`,
        height: `${slot.height ?? 16}px`,
      },
    });

    const icon = this.iconFactory(null, { size: 16, className: cls('slot-icon') });
    el.append(icon.el);
    this.icons.set(slot.id, icon);

    const count = h('div', { className: cls('count-text'), style: { display: 'none' } });
    el.append(count);
    this.counts.set(slot.id, count);

    this.gui.append(el);
    this.slotElements.set(slot.id, el);
  }

  private buildWidget(doc: Document, widget: WidgetDefinition): void {
    switch (widget.type) {
      case 'label': {
        const el = h('div', {
          className: cls('title'),
          style: { left: `${widget.x}px`, top: `${widget.y}px`, color: widget.color ?? '#404040' },
        });
        el.append(
          textElement(widget.text, {
            locale: this.environment.locale,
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
        const el = h('img', {
          attrs: { alt: '', width, height, draggable: 'false' },
          style: {
            position: 'absolute',
            left: `${widget.x}px`,
            top: `${widget.y}px`,
            width: `${width}px`,
            height: `${height}px`,
            imageRendering: 'pixelated',
          },
        });
        this.environment.resolveImageUrl?.(widget.texture).then((url) => {
          if (url) el.src = url;
        });
        this.gui.append(el);
        if (widget.id) this.widgetElements.set(widget.id, el);
        break;
      }
      case 'button': {
        const el = h('button', {
          className: cls('button'),
          attrs: { type: 'button', 'data-widget': widget.id },
          style: {
            position: 'absolute',
            left: `${widget.x}px`,
            top: `${widget.y}px`,
            width: `${widget.width}px`,
            height: `${widget.height}px`,
          },
        });
        const label = textElement(widget.label, {
          locale: this.environment.locale,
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
        const el = h('div', {
          className: cls('progress'),
          style: {
            left: `${widget.x}px`,
            top: `${widget.y}px`,
            width: `${widget.width}px`,
            height: `${widget.height}px`,
          },
        });
        this.gui.append(el);
        this.widgetElements.set(widget.id, el);
        this.progressWidgets.set(widget.id, { el, widget, value: 0 });
        this.environment.resolveImageUrl?.(widget.texture).then((url) => {
          if (!url) {
            this.environment.onDiagnostic?.({ code: 'ui/missing-background', message: widget.texture });
            return;
          }
          el.style.backgroundImage = `url("${url}")`;
          el.style.backgroundSize = `${widget.width}px ${widget.height}px`;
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
