/**
 * Input binding.
 *
 * This is the only place in the library that knows both about DOM events and
 * about inventory intents — which is exactly why it is its own module. The
 * conversion rules:
 *
 * | input                          | intent                                  |
 * |--------------------------------|-----------------------------------------|
 * | left click                     | `click(slot, { button: 'left' })`       |
 * | right click                    | `click(slot, { button: 'right' })`      |
 * | shift + left click             | `quickMove(slot)`                       |
 * | double click                   | `click(slot, { doubleClick: true })`    |
 * | press + drag across slots      | `beginDrag` / `dragOver` / `endDrag`    |
 * | 1–9 over a slot                | `swapWithHotbar(slot, n - 1)`           |
 * | F over a slot                  | `swapOffhand(slot)`                     |
 * | Q over a slot / Q with item    | `drop(slot, false)` / `dropHeld(false)` |
 * | ctrl + Q                       | drop the whole stack                    |
 *
 * Keyboard handling is scoped to the screen element while it has focus, so
 * embedding two inventories on one page does not make `Q` ambiguous.
 */

import type { ItemStack } from '@itemframe/core';
import { toDisposable, type Disposable } from '@itemframe/core';
import type { InventoryState, PointerButton } from '@itemframe/inventory';
import { cls, h } from './dom.ts';
import type { ScreenView } from './screen.ts';
import { TooltipController } from './tooltip.ts';
import type { IconHandle } from './types.ts';

/** Options for {@link SlotBinding}. */
export interface SlotBindingOptions {
  readonly view: ScreenView;
  readonly inventory: InventoryState;
  /** Shows item tooltips on hover. Created internally when omitted. */
  readonly tooltip?: TooltipController;
  /** Enable keyboard shortcuts. Defaults to `true`. */
  readonly keyboard?: boolean;
  /** Called after any user-initiated change, e.g. to play a click sound. */
  readonly onInteraction?: (detail: { slotId?: string; kind: string }) => void;
  /**
   * Effective GUI scale, if the screen is scaled by an outer layer rather than by
   * the view itself.
   *
   * The held item and the tooltip are viewport-fixed, so they have to be told the
   * scale explicitly; when a `GuiLayer` scales several screens as one unit the
   * view's own `currentScale` stays at 1 and would leave both far too small.
   */
  readonly getScale?: () => number;
}

/** Milliseconds within which two clicks on the same slot count as a double click. */
const DOUBLE_CLICK_MS = 320;

/**
 * Wires pointer and keyboard input on a {@link ScreenView} to an
 * {@link InventoryState}, and keeps the rendered stack in sync.
 */
export class SlotBinding implements Disposable {
  private readonly view: ScreenView;
  private readonly inventory: InventoryState;
  private readonly tooltip: TooltipController;
  private readonly ownedTooltip: boolean;
  private readonly disposables: Disposable[] = [];
  private readonly listeners: (() => void)[] = [];

  private heldIcon: IconHandle | null = null;
  private heldEl: HTMLElement | null = null;
  private heldCountEl: HTMLElement | null = null;
  private lastPointer: { x: number; y: number } | null = null;
  private readonly getScaleOption: () => number;
  private dragging = false;
  private dragButton: PointerButton = 'left';
  private lastClickSlot: string | null = null;
  private lastClickTime = 0;
  private hoverSlot: string | null = null;
  private disposed = false;

  constructor(options: SlotBindingOptions) {
    this.view = options.view;
    this.inventory = options.inventory;
    this.getScaleOption = options.getScale ?? (() => this.view.currentScale);
    this.ownedTooltip = !options.tooltip;
    this.tooltip = options.tooltip ?? new TooltipController({ locale: this.view.environmentRef.locale });

    this.bindPointer(options);
    if (options.keyboard !== false) this.bindKeyboard(options);
    this.bindInventory(options);

    this.view.refresh();
    this.updateHeld();
  }

  /** Remove every listener and the floating held-item layer. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.listeners) off();
    this.listeners.length = 0;
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.length = 0;
    this.heldIcon?.dispose();
    this.heldEl?.remove();
    this.heldEl = null;
    if (this.ownedTooltip) this.tooltip.dispose();
  }

  // ------------------------------------------------------------- pointer

  private bindPointer(options: SlotBindingOptions): void {
    const el = this.view.el;

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.button !== 2) return;
      const slotId = this.view.slotFromEvent(event);
      if (!slotId) return;
      event.preventDefault();
      el.focus({ preventScroll: true });

      const button: PointerButton = event.button === 2 ? 'right' : 'left';

      if (event.shiftKey && button === 'left') {
        this.inventory.quickMove(slotId);
        options.onInteraction?.({ slotId, kind: 'quick-move' });
        this.afterChange();
        return;
      }

      const now = Date.now();
      const isDouble = this.lastClickSlot === slotId && now - this.lastClickTime < DOUBLE_CLICK_MS;
      this.lastClickSlot = isDouble ? null : slotId;
      this.lastClickTime = now;

      if (isDouble) {
        this.inventory.click(slotId, { button, doubleClick: true });
        options.onInteraction?.({ slotId, kind: 'collect' });
      } else {
        // Register the start of a possible drag; a click resolves it if the
        // pointer never leaves the slot.
        this.inventory.beginDrag(button);
        this.dragging = true;
        this.dragButton = button;
        this.inventory.click(slotId, { button });
        options.onInteraction?.({ slotId, kind: 'click' });
      }
      this.afterChange();
      this.updateHeldPointer(event);
    };

    const onPointerOver = (event: PointerEvent) => {
      const slotId = this.view.slotFromEvent(event);
      if (slotId === this.hoverSlot) return;
      this.hoverSlot = slotId;
      this.view.setHighlight(slotId);
      if (slotId && this.dragging) {
        this.inventory.dragOver(slotId);
        this.afterChange();
      }
    };

    const onPointerLeave = () => {
      this.hoverSlot = null;
      this.view.setHighlight(null);
    };

    const onPointerUp = () => {
      if (this.dragging) {
        this.dragging = false;
        this.inventory.endDrag();
        this.afterChange();
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      this.updateHeldPointer(event);
      if (this.hoverSlot) {
        const stack = this.inventory.get(this.hoverSlot);
        if (stack) {
          this.tooltip.setScale(this.scale());
          this.tooltip.show(stack, { x: event.clientX, y: event.clientY });
        } else if (this.tooltip.isVisible) this.tooltip.hide();
      } else if (this.tooltip.isVisible) {
        this.tooltip.hide();
      }
    };

    const onContextMenu = (event: Event) => event.preventDefault();

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointerover', onPointerOver);
    el.addEventListener('pointerleave', onPointerLeave);
    el.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointermove', onPointerMove);

    this.listeners.push(
      () => el.removeEventListener('pointerdown', onPointerDown),
      () => el.removeEventListener('pointerover', onPointerOver),
      () => el.removeEventListener('pointerleave', onPointerLeave),
      () => el.removeEventListener('contextmenu', onContextMenu),
      () => window.removeEventListener('pointerup', onPointerUp),
      () => window.removeEventListener('pointermove', onPointerMove),
    );
  }

  // ------------------------------------------------------------ keyboard

  private bindKeyboard(options: SlotBindingOptions): void {
    const el = this.view.el;
    el.tabIndex = -1;

    const onKeyDown = (event: KeyboardEvent) => {
      const slotId = this.hoverSlot;
      const key = event.key.toLowerCase();
      const ctrl = event.ctrlKey || event.metaKey;

      if (/^[1-9]$/.test(key)) {
        if (!slotId) return;
        event.preventDefault();
        this.inventory.swapWithHotbar(slotId, Number(key) - 1);
        options.onInteraction?.({ slotId, kind: 'swap-hotbar' });
        this.afterChange();
        return;
      }

      switch (key) {
        case 'f':
          if (!slotId) return;
          event.preventDefault();
          this.inventory.swapOffhand(slotId);
          options.onInteraction?.({ slotId, kind: 'swap-offhand' });
          this.afterChange();
          return;
        case 'q':
          event.preventDefault();
          if (ctrl) {
            if (slotId) this.inventory.drop(slotId, true);
            else this.inventory.dropHeld(true);
          } else if (slotId) {
            this.inventory.drop(slotId, false);
          } else {
            this.inventory.dropHeld(false);
          }
          options.onInteraction?.({ slotId: slotId ?? undefined, kind: 'drop' });
          this.afterChange();
          return;
        case 'escape':
          this.tooltip.hide();
          return;
        default:
      }
    };

    el.addEventListener('keydown', onKeyDown);
    this.listeners.push(() => el.removeEventListener('keydown', onKeyDown));
  }

  // ----------------------------------------------------------- inventory

  private bindInventory(options: SlotBindingOptions): void {
    const events = this.inventory.events;
    this.disposables.push(
      events.on('slot:change', ({ slotId, stack }) => this.view.setStack(slotId, stack)),
      events.on('held:change', () => this.updateHeld()),
      events.on('changed', () => {
        // The result slot is virtual; a craft can change inputs without a
        // per-slot event reaching this view, so re-read everything cheaply.
        this.view.refresh();
        this.updateHeld();
        options.onInteraction?.({ kind: 'changed' });
      }),
    );
  }

  // -------------------------------------------------------------- held

  /** Effective GUI scale, taking an outer layout layer into account. */
  private scale(): number {
    const scale = this.getScaleOption();
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  private updateHeldPointer(event: PointerEvent): void {
    this.lastPointer = { x: event.clientX, y: event.clientY };
    this.positionHeld();
  }

  private positionHeld(): void {
    const el = this.heldEl;
    const pointer = this.lastPointer;
    if (!el || !pointer) return;
    const scale = this.scale();
    // Scale first, then translate in viewport pixels: the icon keeps its authored
    // 16px box and the whole layer grows, so it matches the slot it came from.
    el.style.transform =
      `translate(${pointer.x - 8 * scale}px, ${pointer.y - 8 * scale}px)` +
      (scale === 1 ? '' : ` scale(${scale})`);
  }

  private updateHeld(): void {
    const held: ItemStack | null = this.inventory.held;
    if (!held) {
      this.heldIcon?.dispose();
      this.heldIcon = null;
      this.heldEl?.remove();
      this.heldEl = null;
      this.heldCountEl = null;
      return;
    }
    if (!this.heldEl) {
      // `if-root` so the layer inherits the palette outside any screen root.
      this.heldEl = h('div', { className: `${cls('root')} ${cls('held-layer')}` });
      document.body.append(this.heldEl);
      const factory =
        this.view.environmentRef.createIcon ?? ((stack, opts) => placeholderStack(stack, opts));
      this.heldIcon = factory(held, { size: 16, className: cls('slot-icon') });
      this.heldEl.append(this.heldIcon.el);
      this.heldCountEl = h('div', { className: cls('held-count') });
      this.heldEl.append(this.heldCountEl);
    } else {
      this.heldIcon?.setStack(held);
    }
    if (this.heldCountEl) {
      // Vanilla hides "1"; showing it on a drag cursor looks wrong.
      const label = held.count > 1 ? String(held.count) : '';
      this.heldCountEl.textContent = label;
      this.heldCountEl.style.display = label ? '' : 'none';
    }
    this.positionHeld();
  }

  private afterChange(): void {
    this.view.refresh();
    this.updateHeld();
  }
}

function placeholderStack(
  stack: ItemStack | null,
  options?: { size?: number },
): IconHandle {
  const size = options?.size ?? 16;
  const el = h('div', {
    className: cls('slot-icon'),
    style: { width: `${size}px`, height: `${size}px`, background: '#444', opacity: '0.8' },
  });
  return {
    el,
    setStack: (value) => {
      el.title = value?.id ?? '';
    },
    setSize: () => {},
    animated: false,
    dispose: () => el.remove(),
  };
}

/** Create a binding and return it together with a disposable handle. */
export function bindSlots(options: SlotBindingOptions): {
  binding: SlotBinding;
  dispose: Disposable;
} {
  const binding = new SlotBinding(options);
  return { binding, dispose: toDisposable(() => binding.dispose()) };
}
