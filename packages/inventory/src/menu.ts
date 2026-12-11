/**
 * Menus: the DOM-free layer between a container and a screen.
 *
 * Vanilla separates a `Menu` (slots, click routing, quick-move) from its
 * `Screen` (layout, widgets). ItemFrame used to blur that line: quick-move rules
 * lived on the `InventoryState` *and* screens re-declared them, so switching
 * screens meant re-installing rules, and a shared inventory could only ever have
 * one screen's rules.
 *
 * A {@link Menu} owns:
 *
 * - its **slots**, each optionally backed by a container slot (bound), a display
 *   item (picker) or nothing (destroy);
 * - a **quick-move provider** that the host can replace at any time (the creative
 *   screen's rule depends on the active tab);
 * - the shared {@link Cursor}, so several menus can drive one carried stack.
 *
 * Screens build DOM widgets from a menu; they never contain click logic.
 */

import { Emitter, type ItemStack } from '@itemframe/core';
import type { PointerButton } from './types.ts';
import type { InventoryState } from './state.ts';
import { Cursor, sameItem } from './cursor.ts';

/** What a slot is, from the click-routing point of view. */
export type MenuSlotKind = 'slot' | 'picker' | 'destroy';

/** One slot declared by a menu. */
export interface MenuSlot {
  /** Stable slot id, unique within the menu. */
  readonly id: string;
  /**
   * Click behaviour. Defaults to `'slot'`, which delegates to the container.
   * `'picker'` shows a fake item that can be taken infinitely; `'destroy'`
   * throws away whatever the cursor carries.
   */
  readonly kind?: MenuSlotKind;
  /** Container role (`result`, `input`, …) for bound slots. */
  readonly role?: string;
  /** Bound slots that refuse insertion (e.g. a station output). */
  readonly readOnly?: boolean;
}

/** Modifiers that change what a click means. */
export interface MenuClickModifiers {
  readonly button?: PointerButton;
  readonly shift?: boolean;
  readonly middle?: boolean;
  readonly doubleClick?: boolean;
}

/** One user action, reported for sounds and host bookkeeping. */
export interface MenuAction {
  readonly kind: 'click' | 'quick-move' | 'pick' | 'destroy' | 'drop' | 'swap-hotbar';
  readonly slotId?: string;
  readonly itemId?: string;
  readonly count?: number;
}

/** Events emitted by {@link Menu}. */
export type MenuEventMap = {
  /** A user action completed; screens play sounds from this. */
  readonly action: MenuAction;
};

/**
 * Quick-move behaviour.
 *
 * A function rather than a rule list because the creative screen's answer depends
 * on the active tab, and because a host may want to route to a different menu.
 */
export type QuickMoveProvider = (slotId: string) => number;

/** Options for {@link Menu}. */
export interface MenuOptions {
  /** Slots this menu exposes, in screen order. */
  readonly slots: readonly MenuSlot[];
  /**
   * Container state for bound slots. When omitted, the menu is inventory-less and
   * may only declare `picker`/`destroy` slots (the creative catalogue case).
   */
  readonly inventory?: InventoryState;
  /** Shared carried stack. Defaults to the inventory's own cursor. */
  readonly cursor?: Cursor;
  /**
   * Display item for a `picker` slot: the stack shown and handed out. Called on
   * every read so a host can re-filter the catalogue without rebuilding the menu.
   */
  readonly pickerItem?: (slotId: string) => ItemStack | null;
  /** Initial quick-move behaviour; defaults to the inventory's own rules. */
  readonly quickMove?: QuickMoveProvider;
  /** Maximum stack handed out by `picker` slots. Defaults to 64. */
  readonly pickerStackSize?: number;
}

/**
 * A menu: slots + click routing + quick-move, over a container and a cursor.
 *
 * All methods are safe to call from a DOM event handler; nothing here touches the
 * DOM, so the same menu drives a Canvas screen, a CSS 3D screen or a test.
 */
export class Menu {
  /** Typed event source. */
  readonly events = new Emitter<MenuEventMap>();
  /** Slots, in screen order. */
  readonly slots: readonly MenuSlot[];
  /** Container state for bound slots; every menu has one (possibly empty). */
  readonly inventory: InventoryState | undefined;
  /** Shared carried stack. */
  readonly cursor: Cursor;

  private readonly byId = new Map<string, MenuSlot>();
  private readonly pickerItem: ((slotId: string) => ItemStack | null) | undefined;
  private readonly pickerStackSize: number;
  private quickMoveProvider: QuickMoveProvider;

  constructor(options: MenuOptions) {
    this.slots = options.slots;
    this.inventory = options.inventory;
    this.cursor = options.cursor ?? options.inventory?.cursor ?? new Cursor();
    this.pickerItem = options.pickerItem;
    this.pickerStackSize = Math.max(1, Math.floor(options.pickerStackSize ?? 64));
    for (const slot of options.slots) this.byId.set(slot.id, slot);
    this.quickMoveProvider =
      options.quickMove ??
      ((slotId) => {
        if (!this.inventory) return 0;
        return this.inventory.quickMove(slotId);
      });
  }

  /** Replace the quick-move behaviour (e.g. when the creative tab changes). */
  setQuickMove(provider: QuickMoveProvider): void {
    this.quickMoveProvider = provider;
  }

  /** The current quick-move behaviour. */
  get quickMoveProviderRef(): QuickMoveProvider {
    return this.quickMoveProvider;
  }

  /** Slot metadata, or `undefined` for unknown ids. */
  slot(slotId: string): MenuSlot | undefined {
    return this.byId.get(slotId);
  }

  /** What the slot currently shows: the container stack or the picker item. */
  get(slotId: string): ItemStack | null {
    const slot = this.byId.get(slotId);
    if (!slot) return null;
    if (slot.kind === 'picker') return this.pickerItem?.(slotId) ?? null;
    if (slot.kind === 'destroy') return null;
    return this.inventory?.get(slotId) ?? null;
  }

  /** Handle a click on `slotId`. */
  click(slotId: string, modifiers: MenuClickModifiers = {}): void {
    const slot = this.byId.get(slotId);
    if (!slot) return;
    switch (slot.kind ?? 'slot') {
      case 'picker':
        this.clickPicker(slotId, modifiers);
        return;
      case 'destroy':
        this.clickDestroy(slotId, modifiers);
        return;
      default:
        if (!this.inventory) return;
        this.inventory.click(slotId, {
          ...(modifiers.button ? { button: modifiers.button } : {}),
          ...(modifiers.doubleClick ? { doubleClick: true } : {}),
        });
        this.report('click', slotId);
    }
  }

  /** Shift-click on `slotId`; the provider decides what that means. */
  quickMove(slotId: string): number {
    const slot = this.byId.get(slotId);
    if (!slot) return 0;
    if (slot.kind === 'picker') {
      // A picker has no destination; vanilla sends a full stack to the cursor.
      this.takeFromPicker(slotId, this.pickerStackSize);
      return 0;
    }
    const leftover = this.quickMoveProvider(slotId);
    this.report('quick-move', slotId);
    return leftover;
  }

  /** Send `slotId` to the hotbar slot at `index` (0-based). */
  swapWithHotbar(slotId: string, index: number): void {
    const slot = this.byId.get(slotId);
    if (!slot) return;
    if (slot.kind === 'picker') {
      // Vanilla: hovering a picker slot and pressing a number replaces that hotbar
      // slot with a fresh stack of the shown item.
      const item = this.get(slotId);
      const hotbarId = this.inventory?.hotbar[Math.floor(index)];
      if (!item || !hotbarId || !this.inventory) return;
      this.inventory.set(hotbarId, { ...item, count: Math.min(item.count, this.pickerStackSize) });
      this.report('swap-hotbar', slotId, item.id, item.count);
      return;
    }
    if (!this.inventory) return;
    this.inventory.swapWithHotbar(slotId, index);
    this.report('swap-hotbar', slotId);
  }

  /** Swap a slot with the offhand slot (the F key). */
  swapOffhand(slotId: string): void {
    if (!this.inventory) return;
    this.inventory.swapOffhand(slotId);
    this.report('swap-hotbar', slotId);
  }

  /** Pick up a `picker` slot: take one item onto the cursor. */
  pick(slotId: string, count = 1): void {
    this.takeFromPicker(slotId, count);
  }

  /** Throw away what the cursor carries (the destroy slot, or the Q key). */
  destroyCursor(): void {
    const stack = this.cursor.stack;
    if (!stack) return;
    this.cursor.clear();
    this.report('destroy', undefined, stack.id, stack.count);
  }

  /** Drop the stack in a slot (Q over a slot). */
  dropSlot(slotId: string, all = false): void {
    if (!this.inventory) return;
    this.inventory.drop(slotId, all);
    this.report('drop', slotId);
  }

  /** Drop from the cursor (Q with nothing hovered). */
  dropCursor(all = false): void {
    const stack = this.cursor.stack;
    if (!stack) return;
    const count = all ? stack.count : 1;
    this.cursor.take(count);
    this.report('drop', undefined, stack.id, count);
  }

  /** Begin/continue/end a drag gesture; routed to the container for bound slots. */
  beginDrag(button: PointerButton = 'left'): void {
    this.inventory?.beginDrag(button);
  }

  dragOver(slotId: string): void {
    const slot = this.byId.get(slotId);
    if (!slot || (slot.kind ?? 'slot') !== 'slot') return;
    this.inventory?.dragOver(slotId);
  }

  endDrag(): void {
    this.inventory?.endDrag();
  }

  /**
   * Cursor-visible description of a slot, for the tooltip.
   *
   * Returns the stack and, for non-bound slots, a description line: the vanilla
   * destroy slot explains itself when empty and never hides while something is
   * held.
   */
  describe(slotId: string): { stack: ItemStack | null; description?: string } {
    const slot = this.byId.get(slotId);
    if (!slot) return { stack: null };
    if (slot.kind === 'destroy') return { stack: null, description: 'destroy' };
    return { stack: this.get(slotId) };
  }

  /** Stop emitting events (the container and cursor are owned elsewhere). */
  dispose(): void {
    this.events.dispose();
  }

  // ------------------------------------------------------------- internals

  /**
   * Picker clicks implement the vanilla creative mouse rules.
   *
   * | cursor        | button | result                          |
   * |---------------|--------|---------------------------------|
   * | empty         | left   | take one                        |
   * | empty         | right  | take one                        |
   * | same item     | left   | add one                         |
   * | same item     | right  | destroy one from the cursor     |
   * | other item    | left   | destroy the cursor stack        |
   * | other item    | right  | destroy one from the cursor     |
   */
  private clickPicker(slotId: string, modifiers: MenuClickModifiers): void {
    const item = this.get(slotId);
    if (!item) return;
    if (modifiers.middle) {
      this.takeFromPicker(slotId, this.pickerStackSize);
      return;
    }
    const held = this.cursor.stack;
    const button = modifiers.button ?? 'left';
    if (!held) {
      this.takeFromPicker(slotId, button === 'right' ? 1 : 1);
      return;
    }
    if (sameItem(held, item)) {
      if (button === 'right') {
        this.cursor.take(1);
        this.report('destroy', slotId, held.id, 1);
      } else {
        const next = Math.min(this.pickerStackSize, held.count + 1);
        this.cursor.set({ ...held, count: next });
        this.report('pick', slotId, held.id, 1);
      }
      return;
    }
    // Different item: left wipes the cursor, right destroys a single unit.
    if (button === 'right') {
      this.cursor.take(1);
      this.report('destroy', slotId, held.id, 1);
    } else {
      this.cursor.clear();
      this.report('destroy', slotId, held.id, held.count);
    }
  }

  /** The destroy slot: throw away the carried stack. */
  private clickDestroy(slotId: string, _modifiers: MenuClickModifiers): void {
    const held = this.cursor.stack;
    if (!held) return;
    this.cursor.clear();
    this.report('destroy', slotId, held.id, held.count);
  }

  private takeFromPicker(slotId: string, count: number): void {
    const item = this.get(slotId);
    if (!item) return;
    const amount = Math.max(1, Math.min(count, this.pickerStackSize));
    const held = this.cursor.stack;
    if (held && !sameItem(held, item)) {
      // Taking a different item replaces the carried stack, as in vanilla.
      this.cursor.clear();
      this.report('destroy', slotId, held.id, held.count);
    }
    const current = this.cursor.stack;
    const total = Math.min(this.pickerStackSize, (current?.count ?? 0) + amount);
    this.cursor.set({ ...item, count: total });
    this.report('pick', slotId, item.id, amount);
  }

  private report(kind: MenuAction['kind'], slotId?: string, itemId?: string, count?: number): void {
    this.events.emit('action', {
      kind,
      ...(slotId !== undefined ? { slotId } : {}),
      ...(itemId !== undefined ? { itemId } : {}),
      ...(count !== undefined ? { count } : {}),
    });
  }
}
