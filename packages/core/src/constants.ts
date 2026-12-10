/**
 * Library-wide constants.
 *
 * These are facts about Minecraft's presentation that both backends and every
 * preset must agree on. Keeping them in one place is what stops the Canvas and
 * CSS 3D renderers from drifting apart by a pixel.
 */

/** One game tick in milliseconds. Animation timing is always expressed in ticks. */
export const TICK_MS = 50;

/** A model is authored in a 16×16×16 grid (1 unit = 1/16 block). */
export const MODEL_SIZE = 16;

/** Default item stack size when no item data is available. */
export const DEFAULT_STACK_LIMIT = 64;

/** Distance between slot origins in a vanilla GUI, in GUI pixels. */
export const SLOT_SIZE = 18;

/** The 16×16 item sprite that sits inside a slot. */
export const ITEM_SIZE = 16;

/** Vanilla inventory GUI width in GUI pixels. */
export const GUI_WIDTH = 176;

/** Height of the standard player inventory GUI. */
export const INVENTORY_GUI_HEIGHT = 166;

/** Longest distance (in GUI pixels) a pointer may travel and still be a click. */
export const CLICK_SLOP = 4;

/** Tooltip line height in GUI pixels (vanilla `9` text + leading). */
export const TOOLTIP_LINE_HEIGHT = 10;

/** Maximum nesting depth for model `parent` chains before we assume a cycle. */
export const MAX_MODEL_PARENT_DEPTH = 64;

/** Maximum nesting depth for tag → tag references. */
export const MAX_TAG_DEPTH = 64;
