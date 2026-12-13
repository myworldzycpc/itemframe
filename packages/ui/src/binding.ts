/**
 * Input binding.
 *
 * The only module that knows both about DOM events and about menu intents — which is
 * why it is its own module. It owns no semantics: every click is handed to a
 * {@link Menu}, which decides what it means for a bound slot, a picker slot or the
 * destroy slot.
 *
 * The conversion rules:
 *
 * | input                          | intent                                  |
 * |--------------------------------|-----------------------------------------|
 * | left click                     | `menu.click(slot, { button: 'left' })`  |
 * | right click                    | `menu.click(slot, { button: 'right' })` |
 * | middle click                   | `menu.click(slot, { middle: true })`    |
 * | shift + left click             | `menu.quickMove(slot)`                  |
 * | double click                   | `menu.click(slot, { doubleClick: true })` |
 * | press + drag across slots      | `menu.beginDrag` / `dragOver` / `endDrag` |
 * | 1–9 over a slot                | `menu.swapWithHotbar(slot, n - 1)`      |
 * | F over a slot                  | `menu.swapOffhand(slot)`                |
 * | Q over a slot / Q with item    | `menu.dropSlot` / `menu.dropCursor`     |
 *
 * Floating layers (tooltip, held item) are document-wide singletons; creating them
 * per binding is what used to leave two held items on screen after opening and
 * closing an overlay.
 */

import type { ItemStack } from '@itemframe/core';
import { toDisposable, type Disposable } from '@itemframe/core';
import type { InventoryState } from '@itemframe/inventory';
import { Menu, type MenuOptions } from '@itemframe/inventory';
import { cls } from './dom.ts';
import { CursorLayer } from './cursor-layer.ts';
import type { ScreenView } from './screen.ts';
import { TooltipManager } from './tooltip-manager.ts';
import { ponderAccentColor, type PonderPrompt } from './ponder.ts';
import type { IconHandle } from './types.ts';

/** Options for {@link SlotBinding}. */
export interface SlotBindingOptions {
  readonly view: ScreenView;
  /** The menu this screen drives. Preferred over `inventory`. */
  readonly menu?: Menu;
  /** Convenience: build a plain menu over this inventory. */
  readonly inventory?: InventoryState;
  /** Enable keyboard shortcuts. Defaults to `true`. */
  readonly keyboard?: boolean;
  /** Called after any user action, e.g. to play a click sound. */
  readonly onInteraction?: (detail: { slotId?: string; kind: string }) => void;
  /**
   * Ponder prompt shared by the screen.
   *
   * When present, hovering a ponderable slot whose item has a registered scene shows
   * "hold W to ponder", and holding the key fills the bar. Completion emits on the
   * shared registry so the host can react however it likes.
   */
  readonly ponder?: PonderPrompt;
  /**
   * Effective GUI scale, if the screen is scaled by an outer layer rather than by
   * the view itself.
   */
  readonly getScale?: () => number;
}

/** Milliseconds within which two clicks on the same slot count as a double click. */
const DOUBLE_CLICK_MS = 320;

/**
 * Wires pointer and keyboard input on a {@link ScreenView} to a {@link Menu}, and
 * keeps the rendered slots, the held item and the tooltip in sync.
 */
export class SlotBinding implements Disposable {
  /** The menu this binding drives. */
  readonly menu: Menu;
  private readonly view: ScreenView;
  private readonly getScaleOption: () => number;
  private readonly tooltips: TooltipManager;
  private readonly tooltipRegistrations: Disposable[] = [];
  private readonly cursorLayer: CursorLayer;
  private readonly cursorAttachment: Disposable;
  private readonly disposables: Disposable[] = [];
  private readonly listeners: (() => void)[] = [];

  private dragging = false;
  private dragButton: 'left' | 'right' = 'left';
  private lastClickSlot: string | null = null;
  private lastClickTime = 0;
  private hoverSlot: string | null = null;
  private readonly ponder: PonderPrompt | undefined;
  /**
   * True while *this* binding's gesture is the shared prompt's current one.
   *
   * A host can mount several screens on one document (the site has a crafting
   * page plus overlays) and they all share one `PonderPrompt`. Without this flag
   * every binding reacts to every `drained`/`reset`, and the idle screens clear
   * the prompt line the active screen just restored.
   */
  private ponderOwned = false;
  private readonly ponderSubscriptions: Disposable[] = [];
  private disposed = false;

  constructor(options: SlotBindingOptions) {
    this.view = options.view;
    this.getScaleOption = options.getScale ?? (() => this.view.currentScale);
    this.menu = options.menu ?? menuOverInventory(options.inventory, options.view);

    const doc = this.view.environmentRef.document ?? document;
    this.ponder = options.ponder;
    this.tooltips = TooltipManager.for(doc, this.view.environmentRef.locale, this.view.environmentRef);
    this.cursorLayer = CursorLayer.for(doc);
    this.cursorAttachment = this.cursorLayer.attach(
      this.menu.cursor,
      this.view.environmentRef.createIcon,
    );

    for (const [slotId, el] of this.view.slotElements) {
      this.tooltipRegistrations.push(
      this.tooltips.register(el, () => this.menu.describe(slotId), { scale: () => this.scale() }),
    );
    }

    // The prompt line and the ponder bar share the single tooltip: the binding owns
    // the key state, the shared PonderPrompt owns the timing and the registry.
    if (this.ponder) {
      this.ponderSubscriptions.push(
        this.ponder.events.on('start', () => {
          if (!this.ponderOwned) return;
          this.tooltips.setPrompt(null);
        }),
        this.ponder.events.on('progress', ({ value, segments }) => {
          if (!this.ponderOwned) return;
          this.tooltips.setHold(segments, true, ponderAccentColor(value));
        }),
        // Releasing no longer clears the bar: it decays in place and the prompt
        // line only comes back when the bar reaches zero (`drained`).
        this.ponder.events.on('drained', () => {
          if (!this.ponderOwned) return;
          this.ponderOwned = false;
          this.tooltips.setHold(null);
          this.syncPonderPrompt();
        }),
        this.ponder.events.on('reset', () => {
          if (!this.ponderOwned) return;
          this.ponderOwned = false;
          this.tooltips.setHold(null);
          this.syncPonderPrompt();
        }),
        this.ponder.registry.events.on('complete', () => {
          if (!this.ponderOwned) return;
          // `PonderPrompt` resets the hold right after this event, which emits
          // `reset`; that handler restores the prompt line and clears ownership.
          this.tooltips.setHold(null);
          this.tooltips.setPrompt(null);
        }),
      );
    }
    this.tooltips.setCarrying(this.menu.cursor.stack !== null);
    this.tooltips.setScale(this.scale());

    this.bindPointer(options);
    if (options.keyboard !== false) this.bindKeyboard(options);
    this.bindState(options);

    this.view.refresh();
  }

  /** Remove every listener and detach from the shared floating layers. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.listeners) off();
    this.listeners.length = 0;
    for (const registration of this.tooltipRegistrations) registration.dispose();
    this.tooltipRegistrations.length = 0;
    this.tooltips.hide();
    for (const subscription of this.ponderSubscriptions) subscription.dispose();
    this.ponderSubscriptions.length = 0;
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.length = 0;
    this.cursorAttachment.dispose();
  }

  // ------------------------------------------------------------- pointer

  private scale(): number {
    const scale = this.getScaleOption();
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  private bindPointer(options: SlotBindingOptions): void {
    const el = this.view.el;

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
      const slotId = this.view.slotFromEvent(event);
      if (!slotId) return;
      event.preventDefault();
      el.focus({ preventScroll: true });

      const button: 'left' | 'right' = event.button === 2 ? 'right' : 'left';
      const middle = event.button === 1;

      if (event.shiftKey && button === 'left') {
        this.menu.quickMove(slotId);
        this.afterChange();
        return;
      }

      const now = Date.now();
      const isDouble = this.lastClickSlot === slotId && now - this.lastClickTime < DOUBLE_CLICK_MS;
      this.lastClickSlot = isDouble ? null : slotId;
      this.lastClickTime = now;

      this.menu.beginDrag(button);
      this.dragging = true;
      this.dragButton = button;
      this.menu.click(slotId, {
        button,
        ...(middle ? { middle: true } : {}),
        ...(isDouble && !middle ? { doubleClick: true } : {}),
      });
      this.afterChange();
      this.cursorLayer.move(event.clientX, event.clientY);
    };

    const onPointerOver = (event: PointerEvent) => {
      const slotId = this.view.slotFromEvent(event);
      if (slotId === this.hoverSlot) return;
      this.hoverSlot = slotId;
      this.view.setHighlight(slotId);
      this.resetPonderProgress();
      this.syncPonderPrompt();
      if (slotId && this.dragging) {
        this.menu.dragOver(slotId);
        this.afterChange();
      }
    };

    const onPointerLeave = () => {
      this.hoverSlot = null;
      this.view.setHighlight(null);
      this.resetPonderProgress();
      this.tooltips.setPrompt(null);
      this.tooltips.hide();
    };

    const onPointerUp = () => {
      if (!this.dragging) return;
      this.dragging = false;
      this.menu.endDrag();
      this.afterChange();
    };

    const onPointerMove = (event: PointerEvent) => {
      this.cursorLayer.setScale(this.scale());
      this.cursorLayer.move(event.clientX, event.clientY);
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
    // Keys are handled at the document level as well as on the view, so hovering a
    // slot is enough after page load: the player does not have to click the GUI
    // first just to give its element focus. The view-level listener stays because
    // a widget can be embedded in a host that does not deliver document events.
    const viewDocument =
      (el as { ownerDocument?: Document | null }).ownerDocument ??
      (globalThis as { document?: Document }).document;
    /** One event reaches both listeners; only the first one acts on it. */
    const handled = new WeakSet<Event>();

    const isEditableTarget = (target: EventTarget | null): boolean => {
      const element = target as (Element & { isContentEditable?: boolean }) | null;
      if (!element || typeof element.tagName !== 'string') return false;
      const tag = element.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
      return element.isContentEditable === true;
    };

    /**
     * True when this screen should react to the key.
     *
     * Pointer hover wins (the player is looking at this screen), and a focused
     * view keeps working for keyboard-only navigation. Typing into a real form
     * field is never swallowed, or the search box could not take a "w".
     */
    const ownsEvent = (event: KeyboardEvent): boolean => {
      if (isEditableTarget(event.target)) return false;
      const target = (event.target as Node | null) ?? null;
      const active = (viewDocument as { activeElement?: unknown } | undefined)?.activeElement ?? null;
      return (
        this.hoverSlot !== null ||
        active === el ||
        (target !== null && (target === el || el.contains(target)))
      );
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (handled.has(event) || !ownsEvent(event)) return;
      handled.add(event);
      const slotId = this.hoverSlot;
      const key = event.key.toLowerCase();
      const ctrl = event.ctrlKey || event.metaKey;

      if (/^[1-9]$/.test(key)) {
        if (!slotId) return;
        event.preventDefault();
        this.menu.swapWithHotbar(slotId, Number(key) - 1);
        this.afterChange();
        return;
      }

      switch (key) {
        case 'f':
          if (!slotId) return;
          event.preventDefault();
          this.menu.swapOffhand(slotId);
          this.afterChange();
          return;
        case 'q':
          event.preventDefault();
          if (slotId) this.menu.dropSlot(slotId, ctrl);
          else this.menu.dropCursor(ctrl);
          this.afterChange();
          return;
        case 'w': {
          if (event.repeat || !this.ponder || !slotId) return;
          const item = this.menu.get(slotId);
          const widget = this.view.widgetFor(slotId);
          if (!item || !widget?.ponderable()) return;
          event.preventDefault();
          // Claim the shared prompt before `start` emits its `start` event.
          this.ponderOwned = true;
          if (this.ponder.start(item.id, slotId)) this.tooltips.setPrompt(null);
          else this.ponderOwned = false;
          return;
        }
        case 'escape':
          this.ponder?.stop();
          this.tooltips.hide();
          return;
        default:
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (handled.has(event) || !ownsEvent(event)) return;
      handled.add(event);
      if (event.key.toLowerCase() === 'w') this.ponder?.stop();
    };

    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('keyup', onKeyUp);
    viewDocument?.addEventListener('keydown', onKeyDown as EventListener);
    viewDocument?.addEventListener('keyup', onKeyUp as EventListener);
    this.listeners.push(
      () => el.removeEventListener('keydown', onKeyDown),
      () => el.removeEventListener('keyup', onKeyUp),
      () => viewDocument?.removeEventListener('keydown', onKeyDown as EventListener),
      () => viewDocument?.removeEventListener('keyup', onKeyUp as EventListener),
    );
  }

  // --------------------------------------------------------------- state

  private bindState(options: SlotBindingOptions): void {
    // Action events are the single place hosts hang sounds on: slot changes do not
    // play anything by default, user actions do.
    this.disposables.push(
      this.menu.events.on('action', (action) => {
        options.onInteraction?.({
          ...(action.slotId !== undefined ? { slotId: action.slotId } : {}),
          kind: action.kind,
        });
      }),
    );

    this.disposables.push(
      this.menu.cursor.events.on('change', ({ stack }) => {
        // The gesture belongs to the stack that was hovered: a pick-up or a place
        // changes it, so the progress bar must not survive into the next state.
        this.resetPonderProgress();
        this.tooltips.setCarrying(stack !== null);
        if (stack) this.tooltips.setPrompt(null);
        else this.syncPonderPrompt();
      }),
    );

    const inventory = this.menu.inventory;
    if (!inventory) return;
    this.disposables.push(
      inventory.events.on('slot:change', ({ slotId, stack }) => {
        this.view.setStack(slotId, stack);
        // A stack that changed under the pointer is a new ponder target (or none):
        // keep the prompt honest and drop the old bar.
        if (slotId === this.hoverSlot) {
          this.resetPonderProgress();
          this.syncPonderPrompt();
        }
      }),
      inventory.events.on('changed', () => {
        this.view.refresh();
        // A ticking furnace in a background overlay fires `changed` constantly;
        // only the screen the pointer is on may re-read the prompt, otherwise an
        // idle screen clears the line the active one just restored.
        if (this.ponderOwned || this.ponder?.active) return;
        if (this.hoverSlot) this.syncPonderPrompt();
      }),
    );
  }

  /**
   * Drop the in-flight ponder gesture and its bar.
   *
   * Any slot mutation (picking a stack up, placing it back, a click, an inventory
   * change) invalidates the gesture: the bar belongs to the previous stack, and a
   * decaying bar that outlives its slot would render next to the restored prompt
   * line — two "bars" for one item.
   */
  private resetPonderProgress(): void {
    this.ponderOwned = false;
    this.ponder?.stop();
    this.ponder?.reset();
    this.tooltips.setHold(null);
  }

  /** Publish the ponder prompt for the hovered slot, or clear it. */
  private syncPonderPrompt(): void {
    if (!this.ponder) return;
    const slotId = this.hoverSlot;
    const item = slotId ? this.menu.get(slotId) : null;
    const widget = slotId ? this.view.widgetFor(slotId) : undefined;
    const line = item && widget?.ponderable() ? this.ponder.lineFor(item.id) : null;
    this.tooltips.setPrompt(line);
  }

  private afterChange(): void {
    this.view.refresh();
    this.cursorLayer.setScale(this.scale());
    this.tooltips.setScale(this.scale());
    // The click/placement has finished, so the hovered slot's contents are final:
    // re-read its tooltip. Without this, picking a stack up and placing it back
    // leaves the tooltip hidden (the cursor-change handler ran while the slot was
    // momentarily empty), and the ponder prompt line only came back on re-hover.
    this.resetPonderProgress();
    this.tooltips.setCarrying(this.menu.cursor.stack !== null);
    this.syncPonderPrompt();
    this.tooltips.refresh();
  }
}

/** Build a plain one-slot-per-definition menu when the host did not supply one. */
function menuOverInventory(inventory: InventoryState | undefined, view: ScreenView): Menu {
  if (!inventory) {
    throw new Error(
      'SlotBinding needs a `menu` or an `inventory`: a screen without slots has nothing to bind.',
    );
  }
  const options: MenuOptions = {
    slots: view.definition.slots.map((slot) => ({
      id: slot.id,
      ...(slot.role !== undefined ? { role: slot.role } : {}),
      ...(slot.readOnly ? { readOnly: true } : {}),
    })),
    inventory,
  };
  return new Menu(options);
}

/** Create a binding and return it together with a disposable handle. */
export function bindSlots(options: SlotBindingOptions): {
  binding: SlotBinding;
  dispose: Disposable;
} {
  const binding = new SlotBinding(options);
  return { binding, dispose: toDisposable(() => binding.dispose()) };
}

/** Placeholder icon used when the environment has no renderer. */
export function placeholderStackIcon(): IconHandle | null {
  return null;
}

/** Kept for source compatibility with hosts that typed against the old export. */
export type { ItemStack };
