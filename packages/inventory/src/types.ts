/**
 * Inventory contracts.
 *
 * The inventory is split into two strictly separated halves:
 *
 * - **state** (`InventoryState`) — pure data plus the vanilla interaction
 *   semantics. No DOM, no timers, no rendering. Everything here is directly
 *   unit-testable, which is how the click matrix is verified.
 * - **binding** (`@itemframe/ui`) — turns pointer/keyboard input into the intent
 *   calls below, and paints the result. It owns the DOM and nothing else.
 *
 * The state machine is also container-aware: a slot belongs to a container, and
 * containers declare quick-move destinations. That is the difference between
 * "clicking works" and "Shift-click works like the game".
 */

import type { ItemStack, ItemStackInput, StackLimitResolver } from '@itemframe/core';
import type { Cursor } from './cursor.ts';

/** Slot ids are opaque strings: `main.12`, `craft.3`, `craft.result`. */
export type SlotId = string;

/**
 * Semantic role of a slot. Roles drive default placement rules and which
 * quick-move chain applies; they are *not* a layout.
 */
export type SlotRole =
  | 'normal'
  | 'result'
  | 'output'
  | 'armor'
  | 'offhand'
  | 'fuel'
  | 'input'
  | 'player-inventory';

/** Which pointer button an interaction uses. */
export type PointerButton = 'left' | 'right';

/** One slot in a container layout. */
export interface SlotDefinition {
  readonly id: SlotId;
  /** Container this slot belongs to; defaults to `'player'`. */
  readonly container?: string;
  readonly role?: SlotRole;
  /** When true the slot cannot receive items (crafting output, read-only views). */
  readonly readOnly?: boolean;
  /**
   * Whether a double-click may pull this slot's stack into the cursor.
   *
   * Defaults to `true`. The creative picker is the reason this exists: its slots
   * represent an infinite catalogue, so collecting from them would conjure items.
   * The crafting output is virtual and never collected from.
   */
  readonly collectable?: boolean;
  /**
   * Per-slot placement predicate. Return `false` to refuse a stack.
   * Used for armor slots, fuel slots and modded slot filters.
   */
  readonly canPlace?: (stack: ItemStack) => boolean;
  /** Per-slot extraction predicate (e.g. a fuel slot with a burning item). */
  readonly canTake?: (stack: ItemStack) => boolean;
  /** Overrides the resolved stack limit for this slot. */
  readonly maxStack?: number;
  /** Free-form grouping used by presets for quick-move sources. */
  readonly group?: string;
}

/**
 * A slot definition plus its position in the GUI's pixel coordinate system.
 *
 * Layout helpers return these; `InventoryState` itself never reads `x`/`y`, so a
 * layout can be described and unit-tested with no DOM and no renderer running.
 * Coordinates are relative to the GUI frame origin and use the vanilla 18 px
 * slot pitch.
 */
export interface PositionedSlotDefinition extends SlotDefinition {
  /** Left edge of the slot, in GUI pixels. */
  readonly x: number;
  /** Top edge of the slot, in GUI pixels. */
  readonly y: number;
}

/** A named group of slots that can be targeted as a whole. */
export interface ContainerDefinition {
  readonly id: string;
  readonly slots: readonly SlotId[];
}

/**
 * Quick-move (Shift-click) routing.
 *
 * `sources` is matched against the clicked slot; `targets` are tried in order,
 * each target list filled in its own order. This is exactly the model the
 * original site used for its crafting table, generalised so every preset can
 * declare its own routing as data.
 */
export interface QuickMoveRule {
  readonly sources: readonly SlotId[];
  readonly targets: readonly (readonly SlotId[])[];
}

/** Modifier state captured from an input event. */
export interface ClickModifiers {
  readonly shift?: boolean;
  readonly doubleClick?: boolean;
  readonly button?: PointerButton;
}

/** Why a change happened; carried on every `changed` event. */
export type ChangeReason =
  | 'click'
  | 'quick-move'
  | 'swap-hotbar'
  | 'drop'
  | 'drag'
  | 'collect'
  | 'take-result'
  | 'programmatic'
  | 'external';

/** Payload of `slot:change`. */
export interface SlotChangeEvent {
  readonly slotId: SlotId;
  readonly stack: ItemStack | null;
  readonly previous: ItemStack | null;
  readonly reason: ChangeReason;
}

/** Payload of `held:change`. */
export interface HeldChangeEvent {
  readonly held: ItemStack | null;
  readonly previous: ItemStack | null;
  readonly reason: ChangeReason;
}

/**
 * Events emitted by {@link InventoryState}.
 *
 * Declared as a type alias rather than an interface so it satisfies the
 * `Record<string, unknown>` constraint of `@itemframe/core`'s `Emitter`
 * (interfaces do not get an implicit index signature).
 */
export type InventoryEventMap = {
  'slot:change': SlotChangeEvent;
  'held:change': HeldChangeEvent;
  changed: { readonly reason: ChangeReason };
  /** A click was interpreted; useful for sound effects and analytics. */
  'slot:click': { readonly slotId: SlotId; readonly modifiers: ClickModifiers };
  /** A crafting result was taken from a virtual output slot. */
  'result:taken': { readonly slotId: SlotId; readonly stack: ItemStack };
};

/**
 * Supplies stacks for virtual slots (crafting output, furnace output).
 *
 * The state machine asks the provider whenever it reads such a slot, and calls
 * {@link InventoryResultProvider.consume} after a successful take. This is the
 * seam that keeps `@itemframe/inventory` free of any recipe dependency.
 */
export interface InventoryResultProvider {
  /** Current result for `slotId`, or `null`. */
  get(slotId: SlotId): ItemStack | null;
  /** Called after the result was taken; should consume inputs. */
  consume(slotId: SlotId): void;
}

/** Options for {@link InventoryState}. */
export interface InventoryStateOptions {
  /** Slot definitions, in presentation order. */
  readonly slots: readonly SlotDefinition[];
  /** Containers for quick-move routing and bulk operations. */
  readonly containers?: readonly ContainerDefinition[];
  /** Quick-move rules; the first matching rule wins. */
  readonly quickMove?: readonly QuickMoveRule[];
  /** Stack limit resolution; defaults to a vanilla-ish resolver. */
  readonly limits?: StackLimitResolver;
  /** Initial contents. */
  readonly items?: Readonly<Record<SlotId, ItemStackInput>>;
  /** Virtual output slots backed by a recipe engine. */
  readonly resultProvider?: InventoryResultProvider;
  /** Slots that the hotbar-swap keys (1–9) map onto. */
  readonly hotbar?: readonly SlotId[];
  /** Slot bound to the offhand swap (F). */
  readonly offhand?: SlotId;
  /**
   * Shared carried stack.
   *
   * Defaults to a cursor owned by this state. Pass the same instance to several
   * states so one held item serves every screen a scene keeps alive.
   */
  readonly cursor?: Cursor;
}

/** Result of an operation, so callers can react without diffing state. */
export interface OperationResult {
  /** True when anything changed. */
  readonly changed: boolean;
  /** Slots whose contents changed. */
  readonly slots: readonly SlotId[];
  /** Human readable reason for debugging. */
  readonly reason?: string;
}

/** Immutable snapshot, for persistence and tests. */
export interface InventorySnapshot {
  readonly slots: Readonly<Record<SlotId, ItemStack | null>>;
  readonly held: ItemStack | null;
}
