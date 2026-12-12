/**
 * Slot widgets.
 *
 * A slot is a widget before it is an inventory: the creative menu's catalogue and
 * its destroy slot are *not* backed by container state at all, yet they must look
 * and behave like slots (hover highlight, tooltip, click). So the widget owns the
 * presentation and the tooltip, and the DOM-free `Menu` decides what a click means
 * — see `@itemframe/inventory`'s `Menu`. Splitting it this way keeps the vanilla
 * click overloads (infinite picker, destroy, cursor merging) unit-testable.
 *
 * Two ready-made widgets cover the vanilla cases:
 *
 * - {@link ItemPickerSlotWidget}: shows a fake stack that is taken, never consumed;
 * - {@link DestroyItemSlotWidget}: shows nothing and explains itself in a tooltip.
 */

import type { ItemStack } from '@itemframe/core';
import { cls, h, removeElement } from './dom.ts';
import { placeholderIcon, type IconHandle, type SlotTooltip, type UiEnvironment } from './types.ts';

/** Options shared by every slot widget. */
export interface SlotWidgetOptions {
  /** Slot id; becomes `data-slot` for the input binding. */
  readonly id: string;
  /** Authored GUI coordinates. */
  readonly x: number;
  readonly y: number;
  /** Icon box in GUI pixels. Defaults to 16. */
  readonly size?: number;
  /** Icon factory and other host services. */
  readonly environment: UiEnvironment;
  /**
   * Tooltip content for this slot.
   *
   * Read on every hover, so a widget can describe state that changes without
   * re-registering (the destroy slot explains itself only while empty).
   */
  readonly tooltip?: () => SlotTooltip | null;
  /**
   * Whether this slot may be pondered at all.
   *
   * A slot opts in separately from the item registry: a wiki can show an item
   * with a ponder scene in a non-interactive preview slot and it must not prompt.
   */
  readonly ponderable?: () => boolean;
}

/**
 * One slot's DOM: an icon, a count label and a hover highlight.
 *
 * Deliberately has no click handler: the screen delegates pointer events to its
 * menu, which is where the semantics live.
 */
export class SlotWidget {
  /** Stable slot id. */
  readonly id: string;
  /** The positioned slot element. */
  readonly el: HTMLElement;
  private icon: IconHandle;
  private readonly countEl: HTMLElement;
  private readonly environment: UiEnvironment;
  private readonly size: number;
  private stackValue: ItemStack | null = null;
  /**
   * Item drawn instead of the slot's real stack (recipe-book ghosts).
   *
   * The real stack keeps living in `Menu`/`InventoryState`; this only overrides what
   * the widget paints, so the next `ScreenView.refresh()` does not wipe it.
   */
  private displayOverride: ItemStack | null = null;
  /** True while the displayed item is a ghost preview (red wash). */
  private ghost = false;
  /**
   * True while the icon is the "empty slot" placeholder.
   *
   * A placeholder handle cannot paint a real item (it only prints initials), so the
   * first real stack replaces it with an icon from the host factory. Recycled slots in
   * a scrolling grid then just call `setStack` on a real icon.
   */
  private placeholderIcon = true;
  private highlight = false;
  private tooltipProvider: (() => SlotTooltip | null) | undefined;
  private ponderableProvider: (() => boolean) | undefined;
  private disposed = false;

  constructor(options: SlotWidgetOptions) {
    this.id = options.id;
    this.environment = options.environment;
    this.tooltipProvider = options.tooltip;
    this.ponderableProvider = options.ponderable;
    this.size = options.size ?? 16;
    this.el = h('div', {
      className: cls('slot'),
      dataset: { slot: options.id },
      attrs: { role: 'button', tabindex: '0' },
    });
    // Position and size are custom properties, so a stylesheet can move or resize a
    // slot without fighting an inline style.
    this.el.style.setProperty('--if-x', `${options.x}px`);
    this.el.style.setProperty('--if-y', `${options.y}px`);
    this.el.style.setProperty('--if-w', `${this.size}px`);
    this.el.style.setProperty('--if-h', `${this.size}px`);
    this.el.style.setProperty('--if-icon-size', `${this.size}px`);
    this.icon = this.createIcon();
    this.placeholderIcon = true;
    this.el.append(this.icon.el);
    this.countEl = h('div', { className: cls('count-text'), style: { display: 'none' } });
    this.el.append(this.countEl);
  }

  /** Show `stack` (or clear the slot). */
  setStack(stack: ItemStack | null): void {
    if (this.disposed) return;
    this.stackValue = stack ? { ...stack } : null;
    this.paint();
  }

  /**
   * Draw `stack` instead of the slot's real item, without touching the inventory.
   *
   * The recipe book uses this for the "ghost" preview of a recipe the player cannot
   * craft: the grid keeps its real contents while the widget paints the ingredients
   * in red. `ghost: false` keeps the override but drops the red wash.
   */
  setDisplayStack(stack: ItemStack | null, options: { readonly ghost?: boolean } = {}): void {
    if (this.disposed) return;
    this.displayOverride = stack ? { ...stack } : null;
    this.ghost = stack !== null && options.ghost === true;
    this.paint();
  }

  /** Drop the display override and the ghost wash. */
  clearDisplayStack(): void {
    if (this.disposed) return;
    this.displayOverride = null;
    this.ghost = false;
    this.paint();
  }

  /** The item this widget currently paints (override first, real stack otherwise). */
  get displayStack(): ItemStack | null {
    return this.displayOverride ?? this.stackValue;
  }

  /** True while a ghost preview is painted over this slot. */
  get isGhost(): boolean {
    return this.ghost;
  }

  /** Paint the effective stack and the ghost state. */
  private paint(): void {
    const stack = this.displayStack;
    const wasEmpty = this.placeholderIcon;
    if (stack && wasEmpty && this.environment.createIcon) {
      this.swapIcon(stack);
    } else {
      this.icon.setStack(stack);
    }
    const label = !stack || stack.count <= 1 ? '' : String(stack.count);
    this.countEl.textContent = label;
    this.countEl.style.display = label ? '' : 'none';
    this.el.classList.toggle(cls('ghost'), this.ghost);
    if (this.ghost) this.el.dataset.ghost = 'true';
    else delete this.el.dataset.ghost;
    this.el.setAttribute('aria-label', stack ? `${stack.id} × ${stack.count}` : 'empty slot');
  }

  /** Hover highlight, matching the vanilla slot overlay. */
  setHighlight(on: boolean): void {
    if (this.highlight === on || this.disposed) return;
    this.highlight = on;
    this.el.classList.toggle(cls('slot-hover'), on);
  }

  /** Replace the tooltip provider (e.g. when the described item changes). */
  setTooltip(provider: (() => SlotTooltip | null) | undefined): void {
    this.tooltipProvider = provider;
  }

  /** Tooltip for the current state, if any. */
  tooltip(): SlotTooltip | null {
    return this.tooltipProvider?.() ?? (this.stackValue ? { stack: this.stackValue } : null);
  }

  /** True when this slot allows pondering its item (defaults to true). */
  ponderable(): boolean {
    return this.ponderableProvider?.() ?? true;
  }

  /** Replace the ponderable provider (e.g. when a host disables pondering). */
  setPonderable(provider: (() => boolean) | undefined): void {
    this.ponderableProvider = provider;
  }

  /** Swap the renderer (Canvas ↔ CSS 3D) without rebuilding the slot. */
  setIconFactory(factory: UiEnvironment['createIcon']): void {
    if (this.disposed || !factory) return;
    this.icon.dispose();
    const next = factory(this.stackValue, { size: this.size, className: cls('slot-icon') });
    this.el.prepend(next.el);
    this.icon = next;
  }

  /** Stop painting; the owner removes the element from its tree. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.icon.dispose();
    removeElement(this.el);
  }

  /** Replace the empty-slot placeholder with a real icon and draw `stack`. */
  private swapIcon(stack: ItemStack): void {
    this.icon.el.remove();
    this.icon.dispose();
    const factory = this.environment.createIcon!;
    this.icon = factory(stack, { size: this.size, className: cls('slot-icon') });
    this.placeholderIcon = false;
    this.icon.setStack(stack);
    this.el.prepend(this.icon.el);
  }

  /** Build the icon; subclasses may override to draw something else. */
  protected createIcon(): IconHandle {
    const factory = this.environment.createIcon;
    return factory ? factory(null, { size: this.size, className: cls('slot-icon') }) : placeholderIcon(null);
  }
}

/**
 * A slot that shows a fake item the player can take without ever consuming it.
 *
 * The trick is entirely in the menu: this widget only displays. That is why the
 * catalogue can be re-filtered by swapping the picker source instead of rebuilding
 * every widget.
 */
export class ItemPickerSlotWidget extends SlotWidget {
  private itemId: string | null = null;

  /** Set the catalogue entry shown in this slot. */
  setItem(stack: ItemStack | null): void {
    this.el.classList.add(cls('picker-slot'));
    this.itemId = stack?.id ?? null;
    this.setStack(stack);
    if (!stack) this.el.setAttribute('aria-label', 'empty slot');
  }

  /** The catalogue item currently shown, or `null`. */
  getItemId(): string | null {
    return this.itemId;
  }
}

/**
 * The destroy slot.
 *
 * Visually empty; the tooltip explains it. The description stays visible while the
 * player carries something, unlike an item tooltip — that is the vanilla behaviour
 * and the reason the widget takes its tooltip from the menu rather than the stack.
 */
export class DestroyItemSlotWidget extends SlotWidget {
  constructor(options: Omit<SlotWidgetOptions, 'tooltip'> & { label?: string }) {
    super({ ...options, tooltip: () => ({ stack: null, description: options.label ?? 'destroy' }) });
    this.el.dataset.kind = 'destroy';
    this.el.classList.add(cls('destroy-slot'));
  }
}

