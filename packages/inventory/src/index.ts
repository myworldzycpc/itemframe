/**
 * `@itemframe/inventory` — DOM-free inventory state and vanilla GUI layouts.
 *
 * Two halves, usable separately:
 *
 * - {@link InventoryState}: the interaction state machine (click matrix, quick
 *   moves, drags, drops, snapshots and typed events). No DOM, no timers.
 * - layout helpers: pure `SlotDefinition[]` builders for the vanilla 176×166
 *   GUIs, so presets and renderers share the same pixel coordinates.
 *
 * See the README for the click matrix and a usage example.
 */

export type {
  ChangeReason,
  ClickModifiers,
  ContainerDefinition,
  HeldChangeEvent,
  InventoryEventMap,
  InventoryResultProvider,
  InventorySnapshot,
  InventoryStateOptions,
  OperationResult,
  PointerButton,
  PositionedSlotDefinition,
  QuickMoveRule,
  SlotChangeEvent,
  SlotDefinition,
  SlotId,
  SlotRole,
} from './types.ts';

export { InventoryState } from './state.ts';
export { Cursor, type CursorEventMap, type CursorOptions } from './cursor.ts';
export {
  Menu,
  type MenuAction,
  type MenuClickModifiers,
  type MenuEventMap,
  type MenuOptions,
  type MenuSlot,
  type MenuSlotKind,
  type QuickMoveProvider,
} from './menu.ts';

export {
  armorSlots,
  craftingGrid,
  furnaceIo,
  furnaceSlots,
  grid,
  hotbar,
  offhandSlot,
  playerInventory,
  playerInventoryWithHotbar,
  resultSlot,
  slot,
  type ArmorSlotsOptions,
  type CraftingGridOptions,
  type FurnaceSlotsOptions,
  type GridLayoutOptions,
  type HotbarOptions,
  type OffhandSlotOptions,
  type PlayerInventoryOptions,
  type PlayerInventoryWithHotbarOptions,
  type Point,
  type ResultSlotOptions,
  type SlotExtras,
} from './layout.ts';
