/**
 * Pure GUI layout helpers.
 *
 * The state machine has no opinion about where slots are drawn, but every
 * preset and every renderer needs the same numbers: vanilla GUIs are a 176×166
 * pixel frame whose slots sit on an 18 px pitch. Those coordinates are data here
 * so that a DOM-free test can assert them, a Canvas renderer can paint slot
 * highlights and a preset can be described without importing a single renderer.
 *
 * Layouts are plain arrays of {@link PositionedSlotDefinition}; concatenating
 * the pieces (e.g. crafting grid + result + player inventory) builds a screen.
 * Ids are stable and human readable (`main.12`, `craft.3`, `craft.result`) so
 * quick-move rules can be written as literals.
 */

import { SLOT_SIZE } from '@itemframe/core';

import type { PositionedSlotDefinition, SlotDefinition, SlotId, SlotRole } from './types.ts';

/** A point in GUI pixel space (`0,0` is the frame's top-left corner). */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Extra slot fields accepted by {@link slot}. */
export type SlotExtras = Omit<PositionedSlotDefinition, 'id' | 'x' | 'y'>;

/** Options for {@link grid}. */
export interface GridLayoutOptions {
  readonly rows: number;
  readonly cols: number;
  /** Top-left of the first cell. Defaults to `{ x: 0, y: 0 }`. */
  readonly origin?: Point;
  /** Distance between slot origins; one number or per-axis. Defaults to 18. */
  readonly spacing?: number | Point;
  /** Prefix for generated ids; the index appended is row-major. */
  readonly idPrefix?: string;
  readonly container?: string;
  readonly role?: SlotRole;
  readonly group?: string;
  readonly readOnly?: boolean;
  readonly maxStack?: number;
  readonly canPlace?: SlotDefinition['canPlace'];
  readonly canTake?: SlotDefinition['canTake'];
}

/** Options shared by the player-inventory helpers. */
export interface PlayerInventoryOptions {
  /** Top-left of the main 3×9 grid. Defaults to the vanilla `8,84`. */
  readonly origin?: Point;
  readonly container?: string;
}

/** Options for {@link playerInventoryWithHotbar}. */
export interface PlayerInventoryWithHotbarOptions extends PlayerInventoryOptions {
  /**
   * Top-left of the 1×9 hotbar row. Defaults to the vanilla position relative to
   * the main grid (`origin.y + 58`), which leaves the 4 px gap of the texture.
   */
  readonly hotbarOrigin?: Point;
}

/** Options for {@link hotbar}. */
export interface HotbarOptions {
  /** Top-left of the 1×9 row. Defaults to the vanilla `8,142`. */
  readonly origin?: Point;
  readonly container?: string;
}

/** Options for {@link craftingGrid}. */
export interface CraftingGridOptions {
  /**
   * Top-left of the grid. Defaults match vanilla: `98,18` for the 2×2 grid in
   * the player inventory and `30,17` for the 3×3 grid in the crafting table.
   */
  readonly origin?: Point;
  readonly idPrefix?: string;
  readonly container?: string;
  /** Slot roles for the grid cells; defaults to `normal`. */
  readonly role?: SlotRole;
  readonly group?: string;
}

/** Options for {@link resultSlot}. */
export interface ResultSlotOptions {
  /**
   * Top-left of the output slot. Defaults to the player-inventory 2×2 result at
   * `154,28`; pass `{ x: 124, y: 35 }` for the crafting table's 3×3 result.
   */
  readonly origin?: Point;
  readonly id?: SlotId;
  readonly container?: string;
  readonly role?: SlotRole;
}

/** Options for {@link armorSlots}. */
export interface ArmorSlotsOptions {
  /** Top-left of the first armor slot. Defaults to the vanilla `8,8`. */
  readonly origin?: Point;
  readonly idPrefix?: string;
  readonly container?: string;
}

/** Options for {@link offhandSlot}. */
export interface OffhandSlotOptions {
  /** Top-left of the offhand slot. Defaults to the vanilla `77,62`. */
  readonly origin?: Point;
  readonly id?: SlotId;
  readonly container?: string;
}

/** Options for {@link furnaceSlots} and {@link furnaceIo}. */
export interface FurnaceSlotsOptions {
  /** Top-left of the furnace GUI. Defaults to `{ x: 0, y: 0 }`. */
  readonly origin?: Point;
  /** Prefix for generated ids. Defaults to `furnace.`. */
  readonly idPrefix?: string;
  readonly container?: string;
}

// Vanilla texture coordinates. Kept as named constants so the `why` of each
// number is obvious and a future resize only has to touch one place.
const PLAYER_ORIGIN: Point = { x: 8, y: 84 };
const PLAYER_HOTBAR_ORIGIN: Point = { x: 8, y: 142 };
/** Main grid rows sit 18 px apart; the hotbar starts 58 px below the main top. */
const PLAYER_ROW_PITCH = 18;
const HOTBAR_GAP = PLAYER_HOTBAR_ORIGIN.y - PLAYER_ORIGIN.y;
const CRAFTING_2X2_ORIGIN: Point = { x: 98, y: 18 };
const CRAFTING_3X3_ORIGIN: Point = { x: 30, y: 17 };
const PLAYER_RESULT_ORIGIN: Point = { x: 154, y: 28 };
const ARMOR_ORIGIN: Point = { x: 8, y: 8 };
const OFFHAND_ORIGIN: Point = { x: 77, y: 62 };
const FURNACE_INPUT_ORIGIN: Point = { x: 56, y: 17 };
const FURNACE_FUEL_ORIGIN: Point = { x: 56, y: 53 };
const FURNACE_OUTPUT_ORIGIN: Point = { x: 116, y: 35 };

/**
 * Copy an object without its `undefined`-valued fields.
 *
 * Layout objects are compared with `deepEqual` in tests and persisted in
 * snapshots; an absent option must stay truly absent instead of becoming an
 * `undefined` key.
 */
function compact<T extends object>(value: T): T {
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (record[key] === undefined) delete record[key];
  }
  return value;
}

/**
 * Build one positioned slot.
 *
 * ```ts
 * slot('main.0', 8, 84);
 * slot({ id: 'craft.0', x: 98, y: 18, container: 'craft' });
 * ```
 */
export function slot(id: SlotId, x: number, y: number, extra?: SlotExtras): PositionedSlotDefinition;
export function slot(definition: PositionedSlotDefinition): PositionedSlotDefinition;
export function slot(
  idOrDefinition: SlotId | PositionedSlotDefinition,
  x = 0,
  y = 0,
  extra: SlotExtras = {},
): PositionedSlotDefinition {
  if (typeof idOrDefinition === 'string') {
    return { ...extra, id: idOrDefinition, x, y };
  }
  return { ...idOrDefinition };
}

/**
 * Build a rectangular grid of slots, row-major.
 *
 * This is the primitive every vanilla layout is built from; keeping it generic
 * means modded GUIs can reuse the same coordinate maths.
 */
export function grid(options: GridLayoutOptions): PositionedSlotDefinition[] {
  const {
    rows,
    cols,
    origin = { x: 0, y: 0 },
    spacing = SLOT_SIZE,
    idPrefix = '',
    container,
    role,
    group,
    readOnly,
    maxStack,
    canPlace,
    canTake,
  } = options;
  const stepX = typeof spacing === 'number' ? spacing : spacing.x;
  const stepY = typeof spacing === 'number' ? spacing : spacing.y;
  const result: PositionedSlotDefinition[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      result.push(
        compact({
          id: `${idPrefix}${row * cols + col}`,
          x: origin.x + col * stepX,
          y: origin.y + row * stepY,
          container,
          role,
          group,
          readOnly,
          maxStack,
          canPlace,
          canTake,
        }),
      );
    }
  }
  return result;
}

/**
 * The player's main 3×9 storage grid (`main.0` … `main.26`).
 *
 * The hotbar is deliberately *not* included: see {@link playerInventoryWithHotbar}.
 * Both are the same container for quick-move purposes, but presets usually need
 * to route between them explicitly.
 */
export function playerInventory(options: PlayerInventoryOptions = {}): PositionedSlotDefinition[] {
  return grid({
    rows: 3,
    cols: 9,
    origin: options.origin ?? PLAYER_ORIGIN,
    spacing: PLAYER_ROW_PITCH,
    idPrefix: 'main.',
    container: options.container ?? 'player',
    role: 'player-inventory',
    group: 'main',
  });
}

/** The 1×9 hotbar row (`hotbar.0` … `hotbar.8`). */
export function hotbar(options: HotbarOptions = {}): PositionedSlotDefinition[] {
  return grid({
    rows: 1,
    cols: 9,
    origin: options.origin ?? PLAYER_HOTBAR_ORIGIN,
    spacing: SLOT_SIZE,
    idPrefix: 'hotbar.',
    container: options.container ?? 'player',
    role: 'player-inventory',
    group: 'hotbar',
  });
}

/** The full player inventory: 27 main slots followed by the 9 hotbar slots. */
export function playerInventoryWithHotbar(
  options: PlayerInventoryWithHotbarOptions = {},
): PositionedSlotDefinition[] {
  const origin = options.origin ?? PLAYER_ORIGIN;
  const hotbarOrigin = options.hotbarOrigin ?? { x: origin.x, y: origin.y + HOTBAR_GAP };
  return [
    ...playerInventory({ origin, container: options.container }),
    ...hotbar({ origin: hotbarOrigin, container: options.container }),
  ];
}

/**
 * A square crafting grid (`craft.0` … `craft.8` for the 3×3 table).
 *
 * Only size 2 and 3 exist in vanilla, and they have different origins, so the
 * size is the discriminant instead of asking callers to remember coordinates.
 */
export function craftingGrid(
  size: 2 | 3,
  options: CraftingGridOptions = {},
): PositionedSlotDefinition[] {
  const origin = options.origin ?? (size === 2 ? CRAFTING_2X2_ORIGIN : CRAFTING_3X3_ORIGIN);
  return grid({
    rows: size,
    cols: size,
    origin,
    spacing: SLOT_SIZE,
    idPrefix: options.idPrefix ?? 'craft.',
    container: options.container ?? 'craft',
    role: options.role ?? 'normal',
    group: options.group ?? 'crafting',
  });
}

/**
 * The virtual crafting result slot (`craft.result`).
 *
 * Its contents come from an {@link InventoryResultProvider}, never from the
 * slot map, so it is marked `readOnly` to make accidental insertion impossible.
 */
export function resultSlot(options: ResultSlotOptions = {}): PositionedSlotDefinition {
  const origin = options.origin ?? PLAYER_RESULT_ORIGIN;
  return {
    id: options.id ?? 'craft.result',
    x: origin.x,
    y: origin.y,
    container: options.container ?? 'craft',
    role: options.role ?? 'result',
    readOnly: true,
  };
}

/** The four armor columns (`armor.0` … `armor.3`, top to bottom). */
export function armorSlots(options: ArmorSlotsOptions = {}): PositionedSlotDefinition[] {
  return grid({
    rows: 4,
    cols: 1,
    origin: options.origin ?? ARMOR_ORIGIN,
    spacing: SLOT_SIZE,
    idPrefix: options.idPrefix ?? 'armor.',
    container: options.container ?? 'player',
    role: 'armor',
    group: 'armor',
  });
}

/** The offhand slot shown next to the player crafting grid (`offhand`). */
export function offhandSlot(options: OffhandSlotOptions = {}): PositionedSlotDefinition {
  const origin = options.origin ?? OFFHAND_ORIGIN;
  return {
    id: options.id ?? 'offhand',
    x: origin.x,
    y: origin.y,
    container: options.container ?? 'player',
    role: 'offhand',
    group: 'offhand',
  };
}

/**
 * The three furnace slots: input, fuel and output.
 *
 * Output is a virtual slot like the crafting result and is therefore read-only.
 * Use {@link furnaceIo} when a preset manages the fuel slot itself.
 */
export function furnaceSlots(options: FurnaceSlotsOptions = {}): PositionedSlotDefinition[] {
  const origin = options.origin ?? { x: 0, y: 0 };
  const prefix = options.idPrefix ?? 'furnace.';
  const container = options.container ?? 'furnace';
  return [
    {
      id: `${prefix}input`,
      x: origin.x + FURNACE_INPUT_ORIGIN.x,
      y: origin.y + FURNACE_INPUT_ORIGIN.y,
      container,
      role: 'input',
      group: 'furnace',
    },
    {
      id: `${prefix}fuel`,
      x: origin.x + FURNACE_FUEL_ORIGIN.x,
      y: origin.y + FURNACE_FUEL_ORIGIN.y,
      container,
      role: 'fuel',
      group: 'furnace',
    },
    {
      id: `${prefix}output`,
      x: origin.x + FURNACE_OUTPUT_ORIGIN.x,
      y: origin.y + FURNACE_OUTPUT_ORIGIN.y,
      container,
      role: 'output',
      group: 'furnace',
      readOnly: true,
    },
  ];
}

/**
 * The furnace item-flow pair: input and output, without fuel.
 *
 * Presets that simulate fuel separately (creative furnaces, shared fuel pools)
 * use this instead of the full {@link furnaceSlots} layout.
 */
export function furnaceIo(options: FurnaceSlotsOptions = {}): PositionedSlotDefinition[] {
  const slots = furnaceSlots(options);
  return slots.filter((definition) => definition.role === 'input' || definition.role === 'output');
}
