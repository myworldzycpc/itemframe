/**
 * DOM-free inventory state machine.
 *
 * The original sites mixed three concerns in one file: slot coordinates, drawing
 * and click handling. This module owns only the middle one — *what happens* when
 * a slot is clicked — so the behaviour can be tested without a browser, and the
 * same state can be driven by a DOM binding, a bot or a test.
 *
 * The semantics deliberately follow vanilla Minecraft:
 *
 * - left click takes a whole stack, right click takes `ceil(n / 2)`;
 * - a held stack merges into a matching slot, one item at a time on right click;
 * - a different item swaps on left click and does nothing on right click;
 * - Shift + left click quick-moves through {@link QuickMoveRule} data;
 * - double click collects matching stacks from the whole inventory;
 * - left drag places one item per slot, right drag splits evenly;
 * - number keys swap heat with the hotbar, `F` with the offhand, `Q` drops.
 *
 * Every public mutation is a single transaction: listeners see `slot:change`
 * events for the slots that really changed, one `held:change`, one
 * `result:taken` per crafted output, and exactly one `changed` event, in that
 * order. No-ops emit no state events at all.
 */

import {
  Emitter,
  ItemFrameError,
  createStackLimitResolver,
  graphicKey,
  normalizeId,
  normalizeStack,
  sameItem,
  stacksEqual,
  type ItemComponents,
  type ItemStack,
  type ItemStackInput,
  type StackLimitResolver,
} from '@itemframe/core';

import { Cursor } from './cursor.ts';

import type {
  ChangeReason,
  ClickModifiers,
  ContainerDefinition,
  InventoryEventMap,
  InventoryResultProvider,
  InventorySnapshot,
  InventoryStateOptions,
  OperationResult,
  PointerButton,
  QuickMoveRule,
  SlotDefinition,
  SlotId,
} from './types.ts';

/** Container name assumed for slot definitions that do not declare one. */
const DEFAULT_CONTAINER = 'player';

/**
 * Upper bound for one craft-all (Shift-click on an output slot) gesture.
 *
 * A provider that takes the result but never consumes inputs would otherwise
 * loop forever. The same guard exists as a before/after item-count check; this
 * constant is the belt-and-braces version.
 */
const MAX_CRAFT_ITERATIONS = 4096;

/** One mutable slot: the frozen definition plus the current stack. */
interface SlotRecord {
  readonly definition: SlotDefinition;
  readonly container: string;
  /** False for picker slots: they must never feed a double-click collect. */
  readonly collectable: boolean;
  stack: ItemStack | null;
}

/**
 * Accumulated changes for one public operation.
 *
 * Public methods never emit directly; they record here and {@link InventoryState.flush}
 * diffs the final state against the captured "previous" values. That is what
 * makes a merge click emit exactly `slot:change` (target), `held:change`,
 * `changed` regardless of how many internal steps it took.
 */
interface Journal {
  readonly reason: ChangeReason;
  /** Slot id → stack before its first mutation in this operation. */
  readonly previous: Map<SlotId, ItemStack | null>;
  heldTouched: boolean;
  heldPrevious: ItemStack | null;
  /** Virtual outputs actually taken, in take order. */
  readonly taken: { readonly slotId: SlotId; readonly stack: ItemStack }[];
}

/** One pointer-drag gesture. The visited order decides right-drag remainders. */
interface DragSession {
  readonly button: PointerButton;
  readonly visited: SlotId[];
}

/**
 * Copy a stack without the `components: undefined` key that `core.cloneStack`
 * deliberately keeps for ergonomic mutation. Events and snapshots are compared
 * with `deepEqual` in tests and persisted by hosts, so absent must stay absent.
 */
function copyStack(stack: ItemStack | null | undefined): ItemStack | null {
  if (!stack) return null;
  const copy: ItemStack = { id: stack.id, count: stack.count };
  if (stack.components && Object.keys(stack.components).length > 0) {
    copy.components = { ...stack.components };
  }
  return copy;
}

/**
 * The inventory state machine.
 *
 * ```ts
 * const state = new InventoryState({
 *   slots: [...playerInventoryWithHotbar(), ...craftingGrid(3), resultSlot()],
 *   items: { 'main.0': ['minecraft:oak_planks', 32] },
 *   resultProvider: recipes,
 * });
 * state.click('main.0', { button: 'left' });
 * state.events.on('slot:change', ({ slotId, stack }) => render(slotId, stack));
 * ```
 *
 * Quick-move destinations are not hard-coded: pass `quickMove` rules that list
 * source slots and ordered target groups. The class exposes the options it was
 * built from (except that the rules are available as `quickMoveRules`, because
 * `quickMove()` is the shift-click method) so a host can inspect the layout and
 * rules it will drive; `items` is the *current* contents rather than the
 * construction input.
 */
export class InventoryState {
  /** Typed event source. Treat as read-only; subscribe with `state.events.on(...)`. */
  readonly events = new Emitter<InventoryEventMap>();

  /** Slot definitions, in presentation order. */
  readonly slots: readonly SlotDefinition[];
  /** Effective container grouping: implicit slot groups plus explicit definitions. */
  readonly containers: readonly ContainerDefinition[];
  /**
   * Quick-move rules, first match wins.
   *
   * Named differently from `InventoryStateOptions.quickMove` because
   * {@link quickMove} is the Shift-click operation itself. Replaceable through
   * {@link setQuickMoveRules} so several container screens can share one
   * inventory and still shift-click like the container the player is looking at.
   */
  get quickMoveRules(): readonly QuickMoveRule[] {
    return this.rules;
  }

  private rules: readonly QuickMoveRule[] = [];
  /** Stack limit resolver used for held stacks and slots without `maxStack`. */
  readonly limits: StackLimitResolver;
  /**
   * Virtual output provider, if any.
   *
   * Mutable through {@link setResultProvider} so a screen can be attached to an
   * already-constructed inventory: a player inventory shared between several
   * station screens has to gain and lose its crafting provider as the host moves
   * between them, without being rebuilt (and without copying stacks).
   */
  resultProvider: InventoryResultProvider | undefined;
  /** Slot ids bound to the hotbar swap keys (index = key - 1). */
  readonly hotbar: readonly SlotId[];
  /** Slot bound to the offhand swap key. */
  readonly offhand: SlotId | undefined;

  private readonly store = new Map<SlotId, SlotRecord>();
  /** Container id → slot ids, in layout order. */
  private readonly containersById = new Map<string, SlotId[]>();
  /**
   * The carried stack.
   *
   * Injectable so several menus can drive one cursor: a player inventory shared by
   * a crafting table and a furnace overlay must not grow a second carried stack,
   * which would put two held-item layers on screen.
   */
  readonly cursor: Cursor;
  private ownsCursor = false;
  private journal: Journal | null = null;
  private drag: DragSession | null = null;
  private disposed = false;

  constructor(options: InventoryStateOptions) {
    if (!options || typeof options !== 'object') {
      throw new ItemFrameError('core/invalid-argument', 'InventoryState requires an options object');
    }
    if (!options.slots || options.slots.length === 0) {
      throw new ItemFrameError('core/invalid-argument', 'InventoryState requires at least one slot definition');
    }

    this.limits = options.limits ?? createStackLimitResolver();
    this.ownsCursor = options.cursor === undefined;
    this.cursor = options.cursor ?? new Cursor({ limits: this.limits });
    this.resultProvider = options.resultProvider;
    this.slots = Object.freeze([...options.slots]);

    for (const definition of this.slots) {
      if (!definition || typeof definition.id !== 'string' || definition.id.length === 0) {
        throw new ItemFrameError('inventory/unknown-slot', 'Every slot definition needs a non-empty id');
      }
      if (this.store.has(definition.id)) {
        throw new ItemFrameError('inventory/unknown-slot', `Duplicate slot id "${definition.id}"`, {
          resource: definition.id,
        });
      }
      this.store.set(definition.id, {
        definition,
        container: definition.container ?? DEFAULT_CONTAINER,
        collectable: definition.collectable !== false,
        stack: null,
      });
    }

    // Implicit groups first, so explicit container definitions can override a
    // grouping without changing the container order used by double-click.
    for (const [slotId, record] of this.store) {
      let ids = this.containersById.get(record.container);
      if (!ids) {
        ids = [];
        this.containersById.set(record.container, ids);
      }
      ids.push(slotId);
    }
    if (options.containers) {
      for (const container of options.containers) {
        if (!container || typeof container.id !== 'string' || container.id.length === 0) {
          throw new ItemFrameError('core/invalid-argument', 'Container definitions need a non-empty id');
        }
        for (const slotId of container.slots) this.requireRecord(slotId);
        this.containersById.set(container.id, [...new Set(container.slots)]);
      }
    }
    this.containers = Object.freeze(
      [...this.containersById].map(([id, slots]) =>
        Object.freeze({ id, slots: Object.freeze([...slots]) }),
      ),
    );

    this.hotbar = Object.freeze(
      (options.hotbar ?? []).map((slotId) => {
        this.requireRecord(slotId);
        return slotId;
      }),
    );
    if (options.offhand !== undefined) {
      this.requireRecord(options.offhand);
      this.offhand = options.offhand;
    } else {
      this.offhand = undefined;
    }

    this.rules = Object.freeze(
      (options.quickMove ?? []).map((rule) => {
        for (const slotId of rule.sources) this.requireRecord(slotId);
        const targets = rule.targets.map((target) => {
          for (const slotId of target) this.requireRecord(slotId);
          return Object.freeze([...target]);
        });
        return Object.freeze({ sources: Object.freeze([...rule.sources]), targets: Object.freeze(targets) });
      }),
    );

    // Initial contents are data, not clicks: read-only view slots keep what they
    // are given (they simply refuse later insertion), while virtual result slots
    // are skipped because their contents come from the provider.
    if (options.items) {
      for (const [slotId, input] of Object.entries(options.items)) {
        const record = this.store.get(slotId);
        if (!record) {
          throw new ItemFrameError('inventory/unknown-slot', `Initial item for unknown slot "${slotId}"`, {
            resource: slotId,
          });
        }
        if (this.isVirtual(record)) continue;
        const stack = normalizeStack(input);
        if (!stack) continue;
        const limit = this.limitFor(record, stack);
        record.stack = copyStack(stack.count > limit ? { ...stack, count: limit } : stack);
      }
    }
  }

  // ------------------------------------------------------------------ reads

  /** Current contents keyed by slot id; virtual result slots report `null`. */
  get items(): Readonly<Record<SlotId, ItemStackInput>> {
    const contents: Record<SlotId, ItemStackInput> = {};
    for (const record of this.store.values()) contents[record.definition.id] = copyStack(record.stack);
    return contents;
  }

  /** Slot ids in layout order. */
  /**
   * Replace (or clear) the virtual output provider.
   *
   * This is what lets a screen attach its own engine to a shared inventory instead
   * of demanding a freshly built one. Passing undefined detaches it, which is
   * the right thing to do when the host switches away from the screen.
   */
  setResultProvider(provider: InventoryResultProvider | undefined): void {
    this.resultProvider = provider;
  }
  get slotIds(): readonly SlotId[] {
    return [...this.store.keys()];
  }

  /** The stack in `slotId`, or `null` for empty/unknown slots. Always a copy. */
  get(slotId: SlotId): ItemStack | null {
    const record = this.store.get(slotId);
    if (!record) return null;
    return this.isVirtual(record) ? this.readProviderResult(record) : copyStack(record.stack);
  }

  /** The frozen definition of `slotId`, if it exists. */
  getSlot(slotId: SlotId): SlotDefinition | undefined {
    return this.store.get(slotId)?.definition;
  }

  /** The slot ids of a container, or `undefined` when the container is unknown. */
  getContainer(containerId: string): readonly SlotId[] | undefined {
    const ids = this.containersById.get(containerId);
    return ids ? [...ids] : undefined;
  }

  /** Internal read-through to the shared cursor. */
  private get heldStack(): ItemStack | null {
    return this.cursor.stack;
  }

  /** The stack on the cursor, or `null`. Always a copy. */
  get held(): ItemStack | null {
    return copyStack(this.heldStack);
  }

  /** Replace the cursor stack. Fires `held:change` + `changed` when it differs. */
  set held(value: ItemStackInput) {
    this.assertActive();
    this.transaction('programmatic', () => {
      const stack = normalizeStack(value);
      if (!stack) {
        this.writeHeld(null);
        return;
      }
      const limit = this.limits.forStack(stack);
      if (stack.count > limit) stack.count = limit;
      this.writeHeld(stack);
    });
  }

  /** True after {@link dispose}; further mutations throw. */
  get isDisposed(): boolean {
    return this.disposed;
  }

  // -------------------------------------------------------------- mutations

  /**
   * Programmatically write a slot.
   *
   * Throws {@link ItemFrameError} for unknown, read-only and virtual result
   * slots — programmatic writers should hear about configuration mistakes,
   * unlike gameplay refusals (a `canPlace` predicate returning `false` is a
   * silent no-op, because that is normal gameplay).
   */
  set(slotId: SlotId, stack: ItemStackInput, reason: ChangeReason = 'programmatic'): OperationResult {
    this.assertActive();
    const record = this.requireRecord(slotId);
    return this.transaction(reason, () => {
      if (this.isVirtual(record)) {
        throw new ItemFrameError('inventory/read-only-slot', `Slot "${slotId}" is a virtual result slot`, {
          resource: slotId,
        });
      }
      if (record.definition.readOnly) {
        throw new ItemFrameError('inventory/read-only-slot', `Slot "${slotId}" is read-only`, {
          resource: slotId,
        });
      }
      const normalized = normalizeStack(stack);
      if (!normalized) {
        this.recordSlot(slotId, null);
        return;
      }
      const limit = this.limitFor(record, normalized);
      const next = normalized.count > limit ? { ...normalized, count: limit } : normalized;
      if (!this.canInsert(record, next)) return;
      this.recordSlot(slotId, next);
    }).result;
  }

  /** Empty every slot and the cursor. */
  clear(): OperationResult {
    this.assertActive();
    return this.transaction('programmatic', () => {
      for (const [slotId, record] of this.store) {
        if (this.isVirtual(record)) continue;
        this.recordSlot(slotId, null);
      }
      this.writeHeld(null);
    }).result;
  }

  /**
   * Interpret a pointer click on a slot.
   *
   * This is the whole click matrix: take, place, merge, swap, collect and
   * quick-move. `modifiers.doubleClick` marks the second click of a double
   * click; the binding layer is responsible for detecting it.
   */
  click(slotId: SlotId, modifiers: ClickModifiers = {}): OperationResult {
    this.assertActive();
    const record = this.requireRecord(slotId);
    this.events.emit('slot:click', { slotId, modifiers: { ...modifiers } });

    const button: PointerButton = modifiers.button ?? 'left';
    const shiftLeft = modifiers.shift === true && button === 'left';
    const virtual = this.isVirtual(record);
    const reason: ChangeReason = shiftLeft ? 'quick-move' : virtual ? 'take-result' : 'click';
    return this.transaction(reason, () => {
      if (shiftLeft) {
        if (!virtual) this.quickMoveInternal(record);
        else this.quickMoveResult(record);
        return;
      }
      if (virtual) {
        this.takeResult(record, modifiers);
        return;
      }
      if (modifiers.doubleClick) {
        // A binding may coalesce the first click when both land in one frame;
        // picking up first keeps the gesture useful instead of silently failing.
        if (!this.heldStack) this.applySlotClick(record, button);
        this.collectIntoHeld(record);
        return;
      }
      this.applySlotClick(record, button);
    }).result;
  }

  /**
   * Shift-click a slot: move its stack through the first matching
   * {@link QuickMoveRule}.
   *
   * Returns the number of items that could not be moved (`0` when everything
   * moved). For virtual output slots it means "items left undelivered": `0`
   * when at least one craft was delivered, the result count while nothing fits.
   */
  quickMove(slotId: SlotId): number {
    this.assertActive();
    const record = this.requireRecord(slotId);
    const { value } = this.transaction('quick-move', () => this.quickMoveInternal(record));
    return value;
  }

  /**
   * Replace the shift-click rules.
   *
   * A player inventory shared by a crafting table and a furnace overlay keeps one
   * set of stacks but has to shift-click differently depending on which container
   * is open; this is the hook for that switch.
   */
  setQuickMoveRules(rules: readonly QuickMoveRule[]): void {
    this.assertActive();
    this.rules = Object.freeze(
      [...rules].map((rule) => {
        for (const slotId of rule.sources) this.requireRecord(slotId);
        const targets = rule.targets.map((target) => {
          for (const slotId of target) this.requireRecord(slotId);
          return Object.freeze([...target]);
        });
        return Object.freeze({ sources: Object.freeze([...rule.sources]), targets: Object.freeze(targets) });
      }),
    );
  }

  /** Swap a slot with `hotbar[hotbarIndex]` (0-based, i.e. number key minus 1). */
  swapWithHotbar(slotId: SlotId, hotbarIndex: number): OperationResult {
    this.assertActive();
    const targetId: SlotId | undefined = this.hotbar[Math.floor(hotbarIndex)];
    if (targetId === undefined) return { changed: false, slots: [], reason: 'hotbar index out of range' };
    return this.transaction('swap-hotbar', () => {
      this.swapSlots(slotId, targetId);
    }).result;
  }

  /** Swap a slot with the configured offhand slot. No-op without one. */
  swapOffhand(slotId: SlotId): OperationResult {
    this.assertActive();
    if (this.offhand === undefined) return { changed: false, slots: [], reason: 'no offhand slot configured' };
    return this.transaction('swap-hotbar', () => {
      this.swapSlots(slotId, this.offhand as SlotId);
    }).result;
  }

  /**
   * Drop from a slot (`Q`): one item by default, the whole stack with `all`
   * (Ctrl+Q). The dropped items leave the state; a host that renders a world is
   * expected to read the stack before calling.
   */
  drop(slotId: SlotId, all = false): OperationResult {
    this.assertActive();
    const record = this.requireRecord(slotId);
    return this.transaction('drop', () => {
      if (this.isVirtual(record)) return;
      const stack = copyStack(record.stack);
      if (!stack) return;
      if (!this.canExtract(record, stack)) return;
      const remaining = stack.count - (all ? stack.count : 1);
      this.recordSlot(slotId, remaining > 0 ? { ...stack, count: remaining } : null);
    }).result;
  }

  /** Drop from the cursor (`Q` while hovering nothing): one item or the whole stack. */
  dropHeld(all = false): OperationResult {
    this.assertActive();
    return this.transaction('drop', () => {
      const held = copyStack(this.heldStack);
      if (!held) return;
      const remaining = held.count - (all ? held.count : 1);
      this.writeHeld(remaining > 0 ? { ...held, count: remaining } : null);
    }).result;
  }

  // ------------------------------------------------------------------ drags

  /**
   * Begin a cursor drag. Returns `false` (and does nothing) when the cursor is
   * empty; a drag is meaningless without something to distribute.
   */
  beginDrag(button: PointerButton = 'left'): boolean {
    this.assertActive();
    if (!this.heldStack) return false;
    this.drag = { button, visited: [] };
    return true;
  }

  /** Register a slot the pointer passed over during this drag; duplicates are ignored. */
  dragOver(slotId: SlotId): void {
    this.assertActive();
    if (!this.drag) return;
    if (!this.store.has(slotId)) return;
    if (!this.drag.visited.includes(slotId)) this.drag.visited.push(slotId);
  }

  /**
   * Finish the current drag.
   *
   * Left drag puts one item into every visited slot, in visit order; right drag
   * splits the held stack evenly (vanilla: `floor(count / slots)` each, the
   * remainder going to the earliest visited slots). Slots that cannot accept the
   * item are skipped, and the distribution only spends what is still held.
   */
  endDrag(): OperationResult {
    this.assertActive();
    const drag = this.drag;
    this.drag = null;
    if (!drag || drag.visited.length === 0) return { changed: false, slots: [], reason: 'drag' };
    return this.transaction('drag', () => this.applyDrag(drag)).result;
  }

  /** Abandon the current drag without changing anything (`Esc`). */
  cancelDrag(): void {
    this.drag = null;
  }

  // ---------------------------------------------------------------- queries

  /** Total number of `id` items stored across all slots (the cursor is excluded). */
  countItem(id: string): number {
    const target = normalizeId(id);
    let total = 0;
    for (const record of this.store.values()) {
      if (record.stack?.id === target) total += record.stack.count;
    }
    return total;
  }

  /**
   * Remove up to `count` of `id` from all slots, in layout order.
   * Returns how many were actually removed.
   */
  removeItem(id: string, count: number): number {
    this.assertActive();
    const target = normalizeId(id);
    const requested = Math.max(0, Math.floor(count));
    if (requested <= 0) return 0;
    let removed = 0;
    this.transaction('programmatic', () => {
      for (const record of this.store.values()) {
        if (removed >= requested) break;
        if (this.isVirtual(record)) continue;
        const current = record.stack;
        if (!current || current.id !== target) continue;
        if (!this.canExtract(record, current)) continue;
        const take = Math.min(current.count, requested - removed);
        const remaining = current.count - take;
        this.recordSlot(record.definition.id, remaining > 0 ? { ...current, count: remaining } : null);
        removed += take;
      }
    });
    return removed;
  }

  /**
   * Add items to any slot that accepts them: existing partial stacks first, then
   * empty slots, in layout order. Returns the leftover that did not fit.
   *
   * Accepts the same loose shapes as `InventoryStateOptions.items`, so
   * `addItem('minecraft:arrow', 32)` works as well as a full stack record.
   */
  addItem(input: ItemStackInput, count?: number): number {
    this.assertActive();
    const stack = this.toStack(input, count);
    if (!stack) return 0;
    let added = 0;
    this.transaction('programmatic', () => {
      const targets = [...this.store.values()].filter((record) => !this.isVirtual(record));
      added = this.distributeInto(targets, stack);
    });
    return stack.count - added;
  }

  /** Like {@link addItem}, restricted to one container. Returns the leftover. */
  addToContainer(containerId: string, input: ItemStackInput): number {
    this.assertActive();
    const stack = this.toStack(input);
    if (!stack) return 0;
    const slotIds = this.containersById.get(containerId);
    if (!slotIds) return stack.count;
    let added = 0;
    this.transaction('programmatic', () => {
      const targets: SlotRecord[] = [];
      for (const slotId of slotIds) {
        const record = this.store.get(slotId);
        if (record && !this.isVirtual(record)) targets.push(record);
      }
      added = this.distributeInto(targets, stack);
    });
    return stack.count - added;
  }

  /** Slot ids whose current stack (or `null`) matches `predicate`. */
  findSlots(predicate: (stack: ItemStack | null, slot: SlotDefinition) => boolean): SlotId[] {
    const result: SlotId[] = [];
    for (const record of this.store.values()) {
      const stack = this.isVirtual(record) ? this.readProviderResult(record) : copyStack(record.stack);
      if (predicate(stack, record.definition)) result.push(record.definition.id);
    }
    return result;
  }

  // --------------------------------------------------------------- lifecycle

  /** Deep copy of every slot and the cursor, safe to persist or diff. */
  snapshot(): InventorySnapshot {
    const slots: Record<SlotId, ItemStack | null> = {};
    for (const record of this.store.values()) slots[record.definition.id] = copyStack(record.stack);
    return { slots, held: copyStack(this.heldStack) };
  }

  /**
   * Replace all contents from a snapshot. Unknown snapshot keys are ignored and
   * missing slots are cleared; emits one `changed` with reason `external`.
   */
  restore(snapshot: InventorySnapshot): OperationResult {
    this.assertActive();
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.slots) {
      throw new ItemFrameError('core/invalid-argument', 'restore() requires an InventorySnapshot');
    }
    return this.transaction('external', () => {
      for (const [slotId, record] of this.store) {
        if (this.isVirtual(record)) continue;
        const stack = normalizeStack(snapshot.slots[slotId] ?? null);
        if (!stack) {
          this.recordSlot(slotId, null);
          continue;
        }
        const limit = this.limitFor(record, stack);
        this.recordSlot(slotId, stack.count > limit ? { ...stack, count: limit } : stack);
      }
      const held = normalizeStack(snapshot.held);
      if (held) {
        const limit = this.limits.forStack(held);
        this.writeHeld(held.count > limit ? { ...held, count: limit } : held);
      } else {
        this.writeHeld(null);
      }
    }).result;
  }

  /** Drop listeners and reject further mutations. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // A shared cursor belongs to the scene; only dispose the one we created.
    if (this.ownsCursor) this.cursor.dispose();
    this.drag = null;
    this.events.dispose();
  }

  // ------------------------------------------------------- click internals

  /** Left/right click on a non-virtual slot. Mutates through the journal. */
  private applySlotClick(record: SlotRecord, button: PointerButton): void {
    const held = copyStack(this.heldStack);
    const current = copyStack(record.stack);

    // Empty hand: take the whole stack (left) or half rounded up (right).
    if (!held) {
      if (!current) return;
      if (!this.canExtract(record, current)) return;
      const take = button === 'right' ? Math.ceil(current.count / 2) : current.count;
      const remaining = current.count - take;
      this.recordSlot(record.definition.id, remaining > 0 ? { ...current, count: remaining } : null);
      this.writeHeld({ ...current, count: take });
      return;
    }

    // Empty slot: place everything that fits (left) or one item (right).
    if (!current) {
      if (!this.canInsert(record, held)) return;
      const limit = this.limitFor(record, held);
      const amount = button === 'right' ? 1 : Math.min(held.count, limit);
      if (amount <= 0) return;
      this.recordSlot(record.definition.id, { ...held, count: amount });
      const left = held.count - amount;
      this.writeHeld(left > 0 ? { ...held, count: left } : null);
      return;
    }

    // Matching item: top up the slot as far as the stack limit allows.
    if (sameItem(current, held)) {
      if (!this.canInsert(record, held)) return;
      const limit = this.limitFor(record, current);
      const space = limit - current.count;
      if (space <= 0) return;
      const amount = button === 'right' ? 1 : Math.min(space, held.count);
      if (amount <= 0) return;
      this.recordSlot(record.definition.id, { ...current, count: current.count + amount });
      const left = held.count - amount;
      this.writeHeld(left > 0 ? { ...held, count: left } : null);
      return;
    }

    // Different item: left click swaps, right click does nothing.
    if (button === 'right') return;
    if (!this.canInsert(record, held)) return;
    if (!this.canExtract(record, current)) return;
    this.recordSlot(record.definition.id, held);
    this.writeHeld(current);
  }

  /**
   * Double-click pickup: pull matching stacks from the whole inventory into the
   * cursor.
   *
   * Scanning is per container and stops at the first non-matching stack inside a
   * container. That reproduces the feature players rely on (gathering arrows)
   * without letting a double click pull from unrelated containers forever.
   */
  private collectIntoHeld(clicked: SlotRecord): void {
    const held = copyStack(this.heldStack);
    if (!held) return;
    const limit = this.limits.forStack(held);

    scan: for (const container of this.containers) {
      for (const slotId of container.slots) {
        if (held.count >= limit) break scan;
        if (slotId === clicked.definition.id) continue;
        const record = this.store.get(slotId);
        if (!record || this.isVirtual(record) || !record.collectable) continue;
        const stack = record.stack;
        if (!stack) continue;
        if (!sameItem(stack, held)) break; // first non-matching stack ends this container
        if (!this.canExtract(record, stack)) continue;
        const space = limit - held.count;
        const take = Math.min(space, stack.count);
        if (take <= 0) break scan;
        const remaining = stack.count - take;
        this.recordSlot(slotId, remaining > 0 ? { ...stack, count: remaining } : null);
        held.count += take;
      }
    }
    this.writeHeld(held);
  }

  /**
   * Left click on a virtual output slot.
   *
   * The reference implementation (and a simple mental model) rejects right
   * click on outputs: a craft cannot be half-taken. The whole result must fit
   * either on the cursor or into the cursor's matching stack, exactly like the
   * vanilla result slot, and the inputs are consumed only after the take
   * succeeds.
   */
  private takeResult(record: SlotRecord, modifiers: ClickModifiers): void {
    const provider = this.resultProvider;
    if (!provider) return;
    if ((modifiers.button ?? 'left') === 'right') return;
    const result = this.readProviderResult(record);
    if (!result) return;
    const count = Math.min(result.count, this.limitFor(record, result));
    const held = copyStack(this.heldStack);
    if (!held) {
      this.writeHeld({ ...result, count });
    } else {
      if (!sameItem(held, result)) return;
      const limit = this.limits.forStack(held);
      if (held.count + count > limit) return;
      this.writeHeld({ ...held, count: held.count + count });
    }
    provider.consume(record.definition.id);
    this.journal?.taken.push({ slotId: record.definition.id, stack: { ...result, count } });
  }

  // ------------------------------------------------------ quick-move internals

  /** Shift-click body shared by `click()` and `quickMove()`. */
  private quickMoveInternal(source: SlotRecord): number {
    if (this.isVirtual(source)) return this.quickMoveResult(source);

    const stack = copyStack(source.stack);
    if (!stack) return 0;
    const rule = this.ruleFor(source.definition.id);
    if (!rule) return stack.count;
    if (!this.canExtract(source, stack)) return stack.count;

    const targets = this.expandTargets(rule, source.definition.id);
    const moved = this.distributeInto(targets, stack);
    if (moved <= 0) return stack.count;
    const remaining = stack.count - moved;
    this.recordSlot(source.definition.id, remaining > 0 ? { ...stack, count: remaining } : null);
    return remaining;
  }

  /**
   * Shift-click on an output slot: craft repeatedly while the *whole* result
   * still fits into the targets, then consume inputs.
   *
   * Crafting stops as soon as the recipe output changes (some inputs produce a
   * different item once consumed), so the new result can be inspected instead
   * of being silently swallowed.
   */
  private quickMoveResult(source: SlotRecord): number {
    const provider = this.resultProvider;
    if (!provider) return 0;
    const rule = this.ruleFor(source.definition.id);
    if (!rule) return this.readProviderResult(source)?.count ?? 0;
    const targets = this.expandTargets(rule, source.definition.id);

    let leftover = 0;
    let firstKey: string | null = null;
    for (let iteration = 0; iteration < MAX_CRAFT_ITERATIONS; iteration += 1) {
      const result = this.readProviderResult(source);
      if (!result) {
        leftover = 0;
        break;
      }
      const key = graphicKey(result);
      if (firstKey === null) firstKey = key;
      else if (key !== firstKey) {
        leftover = result.count;
        break;
      }
      const count = Math.min(result.count, this.limitFor(source, result));
      leftover = count;
      if (this.capacityFor(result, targets) < count) break;

      this.distributeInto(targets, { ...result, count });
      const before = this.storedItemCount();
      provider.consume(source.definition.id);
      const after = this.storedItemCount();
      this.journal?.taken.push({ slotId: source.definition.id, stack: { ...result, count } });
      leftover = 0;
      // A provider that accepts a take but consumes nothing would spin forever.
      if (before === after) break;
    }
    return leftover;
  }

  /** First rule whose sources contain `slotId`, if any. */
  private ruleFor(slotId: SlotId): QuickMoveRule | undefined {
    return this.quickMoveRules.find((rule) => rule.sources.includes(slotId));
  }

  /** Flatten a rule's target lists into slot records, de-duplicated, source excluded. */
  private expandTargets(rule: QuickMoveRule, sourceId: SlotId): SlotRecord[] {
    const records: SlotRecord[] = [];
    const seen = new Set<SlotId>();
    for (const target of rule.targets) {
      for (const slotId of target) {
        if (slotId === sourceId || seen.has(slotId)) continue;
        seen.add(slotId);
        const record = this.store.get(slotId);
        if (record && !this.isVirtual(record)) records.push(record);
      }
    }
    return records;
  }

  /**
   * Move as much of `stack` into the targets as possible.
   *
   * Vanilla quick-move is two passes: top up every matching partial stack first,
   * then fill empty slots. Both passes walk the target order, which is why the
   * main inventory fills before the hotbar for a typical crafting-table rule.
   */
  private distributeInto(targets: readonly SlotRecord[], stack: ItemStack): number {
    let remaining = stack.count;

    for (const record of targets) {
      if (remaining <= 0) break;
      const current = record.stack;
      if (!current || !sameItem(current, stack)) continue;
      if (!this.canInsert(record, stack)) continue;
      const space = this.limitFor(record, current) - current.count;
      if (space <= 0) continue;
      const move = Math.min(space, remaining);
      this.recordSlot(record.definition.id, { ...current, count: current.count + move });
      remaining -= move;
    }

    for (const record of targets) {
      if (remaining <= 0) break;
      if (record.stack) continue;
      if (!this.canInsert(record, stack)) continue;
      const limit = this.limitFor(record, stack);
      const move = Math.min(limit, remaining);
      if (move <= 0) continue;
      this.recordSlot(record.definition.id, { ...stack, count: move });
      remaining -= move;
    }

    return stack.count - remaining;
  }

  /** How many `stack` items the targets could still hold (for craft-all gating). */
  private capacityFor(stack: ItemStack, targets: readonly SlotRecord[]): number {
    let capacity = 0;
    for (const record of targets) {
      if (!this.canInsert(record, stack)) continue;
      const current = record.stack;
      if (!current) {
        capacity += this.limitFor(record, stack);
      } else if (sameItem(current, stack)) {
        capacity += Math.max(0, this.limitFor(record, current) - current.count);
      }
    }
    return capacity;
  }

  // --------------------------------------------------------- swap internals

  /** Swap two non-virtual slots when both sides accept each other's contents. */
  private swapSlots(firstId: SlotId, secondId: SlotId): void {
    if (firstId === secondId) return;
    const first = this.requireRecord(firstId);
    const second = this.requireRecord(secondId);
    if (this.isVirtual(first) || this.isVirtual(second)) return;
    const firstStack = copyStack(first.stack);
    const secondStack = copyStack(second.stack);
    if (firstStack && !this.canExtract(first, firstStack)) return;
    if (secondStack && !this.canExtract(second, secondStack)) return;
    if (secondStack && !this.canInsert(first, secondStack)) return;
    if (firstStack && !this.canInsert(second, firstStack)) return;
    if (firstStack && firstStack.count > this.limitFor(second, firstStack)) return;
    if (secondStack && secondStack.count > this.limitFor(first, secondStack)) return;
    this.recordSlot(firstId, secondStack);
    this.recordSlot(secondId, firstStack);
  }

  // --------------------------------------------------------- drag internals

  private applyDrag(drag: DragSession): void {
    const held = copyStack(this.heldStack);
    if (!held) return;

    if (drag.button === 'right') {
      this.applyRightDrag(drag, held);
    } else {
      this.applyLeftDrag(drag, held);
    }
  }

  /** One item per visited slot, in visit order, until the cursor runs dry. */
  private applyLeftDrag(drag: DragSession, held: ItemStack): void {
    let remaining = held.count;
    for (const slotId of drag.visited) {
      if (remaining <= 0) break;
      const record = this.store.get(slotId);
      if (!record || this.isVirtual(record) || !record.collectable) continue;
      if (!this.canInsert(record, held)) continue;
      const current = record.stack;
      if (current) {
        if (!sameItem(current, held)) continue;
        if (current.count >= this.limitFor(record, current)) continue;
        this.recordSlot(slotId, { ...current, count: current.count + 1 });
      } else {
        if (this.limitFor(record, held) < 1) continue;
        this.recordSlot(slotId, { ...held, count: 1 });
      }
      remaining -= 1;
    }
    this.writeHeld(remaining > 0 ? { ...held, count: remaining } : null);
  }

  /** Even split across eligible slots; remainders go to the earliest visited slots. */
  private applyRightDrag(drag: DragSession, held: ItemStack): void {
    const eligible: SlotRecord[] = [];
    for (const slotId of drag.visited) {
      const record = this.store.get(slotId);
      if (!record || this.isVirtual(record) || !this.canInsert(record, held)) continue;
      const current = record.stack;
      if (current && !sameItem(current, held)) continue;
      const limit = this.limitFor(record, current ?? held);
      const space = current ? limit - current.count : limit;
      if (space <= 0) continue;
      eligible.push(record);
    }
    if (eligible.length === 0) return;

    const slots = eligible.length;
    const base = Math.floor(held.count / slots);
    const remainder = held.count % slots;
    let assigned = 0;
    for (let index = 0; index < slots; index += 1) {
      const wanted = base + (index < remainder ? 1 : 0);
      if (wanted <= 0) continue;
      const record = eligible[index];
      const current = record.stack;
      const limit = this.limitFor(record, current ?? held);
      const space = current ? limit - current.count : limit;
      const amount = Math.min(wanted, space);
      if (amount <= 0) continue;
      this.recordSlot(
        record.definition.id,
        current ? { ...current, count: current.count + amount } : { ...held, count: amount },
      );
      assigned += amount;
    }
    this.writeHeld(assigned >= held.count ? null : { ...held, count: held.count - assigned });
  }

  // ------------------------------------------------------- mutation plumbing

  private transaction<T>(reason: ChangeReason, body: () => T): { value: T; result: OperationResult } {
    const active = this.journal;
    if (active) {
      // Re-entrant mutation, normally a result provider consuming inputs through
      // the public API: share the outer journal so the host still observes one
      // `changed` event for the whole gesture.
      const value = body();
      return { value, result: { ...this.resultOf(active), reason } };
    }
    const journal: Journal = {
      reason,
      previous: new Map(),
      heldTouched: false,
      heldPrevious: null,
      taken: [],
    };
    this.journal = journal;
    let value!: T;
    try {
      value = body();
    } finally {
      this.journal = null;
      this.flush(journal);
    }
    return { value, result: this.resultOf(journal) };
  }

  /** Emit the net changes of `journal`, in a stable order. */
  private flush(journal: Journal): void {
    const changes: { slotId: SlotId; stack: ItemStack | null; previous: ItemStack | null }[] = [];
    for (const [slotId, previous] of journal.previous) {
      const current = this.store.get(slotId)?.stack ?? null;
      if (stacksEqual(previous, current)) continue;
      changes.push({ slotId, stack: copyStack(current), previous: copyStack(previous) });
    }
    const heldChanged = journal.heldTouched && !stacksEqual(journal.heldPrevious, this.heldStack);

    if (changes.length === 0 && !heldChanged && journal.taken.length === 0) return;
    for (const change of changes) {
      this.events.emit('slot:change', { ...change, reason: journal.reason });
    }
    if (heldChanged) {
      this.events.emit('held:change', {
        held: copyStack(this.heldStack),
        previous: copyStack(journal.heldPrevious),
        reason: journal.reason,
      });
    }
    for (const taken of journal.taken) {
      this.events.emit('result:taken', { slotId: taken.slotId, stack: copyStack(taken.stack) as ItemStack });
    }
    this.events.emit('changed', { reason: journal.reason });
  }

  private resultOf(journal: Journal): OperationResult {
    const slots: SlotId[] = [];
    for (const [slotId, previous] of journal.previous) {
      if (!stacksEqual(previous, this.store.get(slotId)?.stack ?? null)) slots.push(slotId);
    }
    const heldChanged = journal.heldTouched && !stacksEqual(journal.heldPrevious, this.heldStack);
    return {
      changed: slots.length > 0 || heldChanged || journal.taken.length > 0,
      slots,
      reason: journal.reason,
    };
  }

  private recordSlot(slotId: SlotId, next: ItemStack | null): void {
    const record = this.requireRecord(slotId);
    if (this.isVirtual(record)) {
      throw new ItemFrameError('inventory/read-only-slot', `Slot "${slotId}" is a virtual result slot`, {
        resource: slotId,
      });
    }
    const journal = this.requireJournal();
    if (!journal.previous.has(slotId)) journal.previous.set(slotId, copyStack(record.stack));
    record.stack = copyStack(next);
  }

  private writeHeld(next: ItemStack | null): void {
    const journal = this.requireJournal();
    if (!journal.heldTouched) {
      journal.heldTouched = true;
      journal.heldPrevious = copyStack(this.heldStack);
    }
    this.cursor.set(copyStack(next));
  }

  private requireJournal(): Journal {
    if (!this.journal) {
      throw new ItemFrameError('core/aborted', 'InventoryState mutated outside a transaction');
    }
    return this.journal;
  }

  // ------------------------------------------------------------- primitives

  private requireRecord(slotId: SlotId): SlotRecord {
    const record = this.store.get(slotId);
    if (!record) {
      throw new ItemFrameError('inventory/unknown-slot', `Unknown slot "${slotId}"`, { resource: slotId });
    }
    return record;
  }

  /** True when a slot's contents are supplied by the result provider. */
  private isVirtual(record: SlotRecord): boolean {
    if (!this.resultProvider) return false;
    const role = record.definition.role;
    return role === 'result' || role === 'output';
  }

  private readProviderResult(record: SlotRecord): ItemStack | null {
    const provider = this.resultProvider;
    if (!provider || !this.isVirtual(record)) return null;
    const raw = provider.get(record.definition.id);
    if (!raw) return null;
    const stack = normalizeStack(raw);
    if (!stack) return null;
    const limit = this.limitFor(record, stack);
    if (stack.count > limit) stack.count = limit;
    return stack;
  }

  /** Stack limit for a concrete slot; `maxStack` overrides the item resolver. */
  private limitFor(record: SlotRecord, stack: ItemStack): number {
    const override = record.definition.maxStack;
    if (override !== undefined) return Math.max(1, Math.floor(override));
    return this.limits.forStack(stack);
  }

  private canInsert(record: SlotRecord, stack: ItemStack): boolean {
    if (record.definition.readOnly) return false;
    if (this.isVirtual(record)) return false;
    const predicate = record.definition.canPlace;
    return !predicate || predicate(stack);
  }

  private canExtract(record: SlotRecord, stack: ItemStack): boolean {
    const predicate = record.definition.canTake;
    return !predicate || predicate(stack);
  }

  private storedItemCount(): number {
    let total = 0;
    for (const record of this.store.values()) {
      if (record.stack) total += record.stack.count;
    }
    return total;
  }

  /**
   * Normalise `addItem`-style input, honouring an explicit count override.
   *
   * Unlike `normalizeStack`'s default the total is *not* clamped to one stack:
   * `addItem('diamond', 100)` is expected to fill two slots, not to add 64. The
   * per-slot limit is applied when `distributeInto` places the items.
   */
  private toStack(input: ItemStackInput, count?: number): ItemStack | null {
    const unbounded = { limit: Number.MAX_SAFE_INTEGER };
    if (typeof input === 'string') return normalizeStack([input, count ?? 1], unbounded);
    if (Array.isArray(input)) {
      const tuple = input as readonly [string, number, ItemComponents?];
      const amount = count ?? tuple[1];
      return tuple[2] === undefined
        ? normalizeStack([tuple[0], amount], unbounded)
        : normalizeStack([tuple[0], amount, tuple[2]], unbounded);
    }
    if (input && typeof input === 'object') {
      const object = input as { count?: number };
      return normalizeStack({ ...object, count: count ?? object.count } as ItemStackInput, unbounded);
    }
    return null;
  }

  private assertActive(): void {
    if (this.disposed) {
      throw new ItemFrameError('core/aborted', 'InventoryState has been disposed');
    }
  }
}
