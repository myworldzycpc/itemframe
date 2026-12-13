/**
 * Vanilla screen geometry.
 *
 * Every preset is data: a {@link ScreenDefinition} with authored GUI coordinates
 * plus the container routing for Shift-click. Keeping the numbers here (rather
 * than scattered through behaviour code) means a host can re-skin a screen by
 * overriding one object, and a test can assert geometry without a DOM.
 *
 * Coordinates are the ones the vanilla client uses, so the slot overlay lines up
 * with the GUI texture pixel-for-pixel. They were cross-checked against the slot
 * backgrounds in the vanilla textures: the 18px pitch, the (8, 84) inventory
 * origin and the (8, 142) hotbar are exact.
 */

import type { ScreenDefinition, SlotPlacement, WidgetDefinition } from '@itemframe/ui';

/** Standard container dimensions. */
export const GUI_W = 176;
export const GUI_H = 166;

/** Horizontal/vertical distance between slot origins. */
const PITCH = 18;

/** Build a rectangular slot group. */
function grid(
  prefix: string,
  columns: number,
  rows: number,
  originX: number,
  originY: number,
  extra: Partial<SlotPlacement> = {},
): SlotPlacement[] {
  const out: SlotPlacement[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      out.push({
        id: `${prefix}.${row * columns + col}`,
        x: originX + col * PITCH,
        y: originY + row * PITCH,
        ...extra,
      });
    }
  }
  return out;
}

/** The player main inventory (27 slots) plus hotbar (9 slots). */
export function playerSlots(
  mainY = 84,
  hotbarY = 142,
  container = 'player',
): SlotPlacement[] {
  return [
    ...grid('main', 9, 3, 8, mainY, { container, role: 'normal' }),
    ...grid('hotbar', 9, 1, 8, hotbarY, { container, role: 'normal' }),
  ];
}

/** Ids of the 27 main-inventory slots. */
export const MAIN_SLOT_IDS = Array.from({ length: 27 }, (_, i) => `main.${i}`);
/** Ids of the 9 hotbar slots. */
export const HOTBAR_SLOT_IDS = Array.from({ length: 9 }, (_, i) => `hotbar.${i}`);
/** Ids of the armour slots, helmet first. */
export const ARMOR_SLOT_IDS = Array.from({ length: 4 }, (_, i) => `armor.${i}`);

/**
 * Shift-click routing for a screen that owns a 3×3-style crafting grid.
 *
 * Mirrors the vanilla rules: inventory → crafting grid, hotbar → inventory,
 * grid/result → inventory. Declared as data so a modded machine can reuse it.
 */
export function defaultQuickMove(
  stationSlots: readonly string[],
  resultSlot?: string,
): ScreenDefinition['quickMove'] {
  const station = [...stationSlots, ...(resultSlot ? [resultSlot] : [])];
  return [
    { sources: MAIN_SLOT_IDS, targets: [station, HOTBAR_SLOT_IDS] },
    { sources: HOTBAR_SLOT_IDS, targets: [station, MAIN_SLOT_IDS] },
    { sources: station, targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
  ];
}

/**
 * Translation keys for the labels every container draws.
 *
 * Labels are emitted as `translate` components rather than baked strings: the
 * vanilla keys already exist in every language file, so a Chinese pack shows 合成
 * where an English one shows Crafting. Hard-coded English here was a bug the
 * rewrite surfaced — the labels looked right only in English.
 */
const LABEL_KEYS: Readonly<Record<string, string>> = Object.freeze({
  Crafting: 'container.crafting',
  Inventory: 'container.inventory',
  Furnace: 'container.furnace',
  'Blast Furnace': 'container.blast_furnace',
  Smoker: 'container.smoker',
  Stonecutter: 'container.stonecutter',
  'Upgrade Gear': 'container.upgrade',
  'Repair & Name': 'container.repair',
  'Repair & Disenchant': 'container.grindstone_title',
  Loom: 'container.loom',
  'Cartography Table': 'container.cartography_table',
  'Brewing Stand': 'container.brewing',
  Dispenser: 'container.dispenser',
  Dropper: 'container.dropper',
  'Shulker Box': 'container.shulkerBox',
  'Item Hopper': 'container.hopper',
  Chest: 'container.chest',
});

/**
 * A cropped-sprite progress bar.
 *
 * The furnace flame and cook arrow are sprites that vanilla crops rather than
 * stretches; authoring them as widgets keeps the definition data-only and lets the
 * preset update them from the simulation each tick.
 */
function progressWidget(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  texture: string,
  direction: 'right' | 'up',
): WidgetDefinition {
  return { type: 'progress', id, x, y, width, height, texture, direction };
}

/** Title labels drawn above the GUI, at the vanilla positions. */
function titleWidget(text: string, x: number, y: number): WidgetDefinition {
  const key = LABEL_KEYS[text];
  return {
    type: 'label',
    x,
    y,
    text: key ? { translate: key, fallback: text } : text,
    color: '#404040',
  };
}

// ---------------------------------------------------------------- screens

/**
 * Survival player inventory.
 *
 * Includes the 2×2 crafting grid, the armour column, the offhand slot and both
 * the result slot and its position, because all of them are part of the same
 * screen in vanilla and users expect to see them.
 */
export function playerInventoryScreen(): ScreenDefinition {
  const craft = grid('craft', 2, 2, 98, 18, { container: 'craft' });
  return {
    id: 'minecraft:inventory',
    title: { translate: 'container.inventory', fallback: 'Inventory' },
    titleHidden: true,
    texture: 'minecraft:gui/container/inventory',
    size: [GUI_W, GUI_H],
    slots: [
      ...ARMOR_SLOT_IDS.map((id, index) => ({
        id,
        x: 8,
        y: 8 + index * PITCH,
        role: 'armor' as const,
        container: 'player',
      })),
      ...craft,
      { id: 'craft.result', x: 154, y: 28, role: 'result', readOnly: true },
      { id: 'offhand', x: 77, y: 62, role: 'offhand', container: 'player' },
      ...playerSlots(),
    ],
    widgets: [
      titleWidget('Crafting', 97, 6),
      { type: 'label', x: 8, y: 74, text: { translate: 'container.inventory', fallback: 'Inventory' }, color: '#404040' },
    ],
    quickMove: [
      { sources: MAIN_SLOT_IDS, targets: [['craft.0', 'craft.1', 'craft.2', 'craft.3'], HOTBAR_SLOT_IDS] },
      { sources: HOTBAR_SLOT_IDS, targets: [['craft.0', 'craft.1', 'craft.2', 'craft.3'], MAIN_SLOT_IDS] },
      { sources: ['craft.0', 'craft.1', 'craft.2', 'craft.3', 'craft.result'], targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
      { sources: ARMOR_SLOT_IDS, targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
      { sources: ['offhand'], targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
    ],
    flags: { crafting: { width: 2, height: 2, slots: ['craft.0', 'craft.1', 'craft.2', 'craft.3'], result: 'craft.result' } },
  };
}

/** 3×3 crafting table. */
export function craftingTableScreen(): ScreenDefinition {
  const craft = grid('craft', 3, 3, 30, 17, { container: 'craft' });
  const ids = craft.map((slot) => slot.id);
  return {
    id: 'minecraft:crafting_table',
    title: { translate: 'container.crafting', fallback: 'Crafting' },
    titleHidden: true,
    texture: 'minecraft:gui/container/crafting_table',
    size: [GUI_W, GUI_H],
    slots: [...craft, { id: 'craft.result', x: 124, y: 35, role: 'result', readOnly: true }, ...playerSlots()],
    widgets: [titleWidget('Crafting', 29, 5), titleWidget('Inventory', 8, 72)],
    quickMove: defaultQuickMove(ids, 'craft.result'),
    flags: { crafting: { width: 3, height: 3, slots: ids, result: 'craft.result' } },
  };
}

/** Furnace-family screen; `texture` picks furnace / blast furnace / smoker. */
export function furnaceScreen(kind: 'furnace' | 'blast_furnace' | 'smoker' = 'furnace'): ScreenDefinition {
  const titles: Record<string, string> = {
    furnace: 'Furnace',
    blast_furnace: 'Blast Furnace',
    smoker: 'Smoker',
  };
  const slots: SlotPlacement[] = [
    { id: 'furnace.input', x: 56, y: 17, role: 'input', container: 'furnace' },
    { id: 'furnace.fuel', x: 56, y: 53, role: 'fuel', container: 'furnace' },
    { id: 'furnace.output', x: 116, y: 35, role: 'result', readOnly: true, container: 'furnace' },
    ...playerSlots(),
  ];
  return {
    id: `minecraft:${kind}`,
    // Same key as the in-GUI label: a screen opened with a zh_cn pack must not
    // show an English window title above a Chinese panel.
    title: { translate: 'container.furnace', fallback: titles[kind] ?? 'Furnace' },
    titleHidden: true,
    texture: `minecraft:gui/container/${kind}`,
    size: [GUI_W, GUI_H],
    slots,
    widgets: [
      titleWidget(titles[kind] ?? 'Furnace', 60, 4),
      titleWidget('Inventory', 8, 72),
      // Vanilla crops the flame from the bottom up and the arrow from the left.
      progressWidget('furnace.lit', 56, 36, 14, 14, `minecraft:gui/sprites/container/${kind}/lit_progress`, 'up'),
      progressWidget('furnace.cook', 79, 34, 24, 16, `minecraft:gui/sprites/container/${kind}/burn_progress`, 'right'),
    ],
    quickMove: [
      { sources: MAIN_SLOT_IDS, targets: [['furnace.input'], HOTBAR_SLOT_IDS] },
      { sources: HOTBAR_SLOT_IDS, targets: [['furnace.input'], MAIN_SLOT_IDS] },
      { sources: ['furnace.input', 'furnace.fuel', 'furnace.output'], targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
    ],
    flags: { furnace: { input: 'furnace.input', fuel: 'furnace.fuel', output: 'furnace.output', kind } },
  };
}

/** Stonecutter: single input, single output. */
export function stonecutterScreen(): ScreenDefinition {
  return {
    id: 'minecraft:stonecutter',
    title: { translate: 'container.stonecutter', fallback: 'Stonecutter' },
    titleHidden: true,
    texture: 'minecraft:gui/container/stonecutter',
    size: [GUI_W, GUI_H],
    slots: [
      { id: 'stonecutter.input', x: 20, y: 33, role: 'input', container: 'station' },
      { id: 'stonecutter.result', x: 143, y: 33, role: 'result', readOnly: true, container: 'station' },
      ...playerSlots(),
    ],
    widgets: [titleWidget('Stonecutter', 8, 6)],
    quickMove: defaultQuickMove(['stonecutter.input'], 'stonecutter.result'),
  };
}

/** Smithing table (template / base / addition / result). */
export function smithingScreen(): ScreenDefinition {
  return {
    id: 'minecraft:smithing',
    title: { translate: 'container.upgrade', fallback: 'Upgrade Gear' },
    titleHidden: true,
    texture: 'minecraft:gui/container/smithing',
    size: [GUI_W, GUI_H],
    slots: [
      { id: 'smithing.template', x: 8, y: 48, role: 'input', container: 'station' },
      { id: 'smithing.base', x: 26, y: 48, role: 'input', container: 'station' },
      { id: 'smithing.addition', x: 44, y: 48, role: 'input', container: 'station' },
      { id: 'smithing.result', x: 98, y: 48, role: 'result', readOnly: true, container: 'station' },
      ...playerSlots(),
    ],
    widgets: [titleWidget('Upgrade Gear', 8, 6)],
    quickMove: defaultQuickMove(
      ['smithing.template', 'smithing.base', 'smithing.addition'],
      'smithing.result',
    ),
  };
}

/** Anvil (two inputs, one result). Costs experience in vanilla; not modelled. */
export function anvilScreen(): ScreenDefinition {
  return {
    id: 'minecraft:anvil',
    title: { translate: 'container.repair', fallback: 'Repair & Name' },
    titleHidden: true,
    texture: 'minecraft:gui/container/anvil',
    size: [GUI_W, GUI_H],
    slots: [
      { id: 'anvil.input1', x: 27, y: 47, role: 'input', container: 'station' },
      { id: 'anvil.input2', x: 76, y: 47, role: 'input', container: 'station' },
      { id: 'anvil.result', x: 134, y: 47, role: 'result', readOnly: true, container: 'station' },
      ...playerSlots(),
    ],
    widgets: [titleWidget('Repair & Name', 59, 6)],
    quickMove: defaultQuickMove(['anvil.input1', 'anvil.input2'], 'anvil.result'),
  };
}

/** Grindstone. */
export function grindstoneScreen(): ScreenDefinition {
  return {
    id: 'minecraft:grindstone',
    title: { translate: 'container.grindstone_title', fallback: 'Repair & Disenchant' },
    titleHidden: true,
    texture: 'minecraft:gui/container/grindstone',
    size: [GUI_W, GUI_H],
    slots: [
      { id: 'grindstone.input1', x: 49, y: 19, role: 'input', container: 'station' },
      { id: 'grindstone.input2', x: 49, y: 40, role: 'input', container: 'station' },
      { id: 'grindstone.result', x: 129, y: 34, role: 'result', readOnly: true, container: 'station' },
      ...playerSlots(),
    ],
    widgets: [titleWidget('Repair & Disenchant', 8, 6)],
    quickMove: defaultQuickMove(['grindstone.input1', 'grindstone.input2'], 'grindstone.result'),
  };
}

/** Loom. */
export function loomScreen(): ScreenDefinition {
  return {
    id: 'minecraft:loom',
    title: { translate: 'container.loom', fallback: 'Loom' },
    titleHidden: true,
    texture: 'minecraft:gui/container/loom',
    size: [GUI_W, GUI_H],
    slots: [
      { id: 'loom.banner', x: 13, y: 26, role: 'input', container: 'station' },
      { id: 'loom.dye', x: 33, y: 26, role: 'input', container: 'station' },
      { id: 'loom.pattern', x: 23, y: 45, role: 'input', container: 'station' },
      { id: 'loom.result', x: 143, y: 57, role: 'result', readOnly: true, container: 'station' },
      ...playerSlots(),
    ],
    widgets: [titleWidget('Loom', 8, 6)],
    quickMove: defaultQuickMove(['loom.banner', 'loom.dye', 'loom.pattern'], 'loom.result'),
  };
}

/** Cartography table. */
export function cartographyScreen(): ScreenDefinition {
  return {
    id: 'minecraft:cartography_table',
    title: { translate: 'container.cartography_table', fallback: 'Cartography Table' },
    titleHidden: true,
    texture: 'minecraft:gui/container/cartography_table',
    size: [GUI_W, GUI_H],
    slots: [
      { id: 'cartography.map', x: 15, y: 15, role: 'input', container: 'station' },
      { id: 'cartography.paper', x: 15, y: 52, role: 'input', container: 'station' },
      { id: 'cartography.result', x: 141, y: 35, role: 'result', readOnly: true, container: 'station' },
      ...playerSlots(),
    ],
    widgets: [titleWidget('Cartography Table', 8, 6)],
    quickMove: defaultQuickMove(['cartography.map', 'cartography.paper'], 'cartography.result'),
  };
}

/** Brewing stand (ingredient, fuel, three bottles). */
export function brewingScreen(): ScreenDefinition {
  return {
    id: 'minecraft:brewing_stand',
    title: { translate: 'container.brewing', fallback: 'Brewing Stand' },
    titleHidden: true,
    texture: 'minecraft:gui/container/brewing_stand',
    size: [GUI_W, GUI_H],
    slots: [
      { id: 'brewing.fuel', x: 17, y: 17, role: 'fuel', container: 'station' },
      { id: 'brewing.ingredient', x: 79, y: 17, role: 'input', container: 'station' },
      { id: 'brewing.bottle0', x: 56, y: 51, role: 'output', container: 'station' },
      { id: 'brewing.bottle1', x: 79, y: 58, role: 'output', container: 'station' },
      { id: 'brewing.bottle2', x: 102, y: 51, role: 'output', container: 'station' },
      ...playerSlots(),
    ],
    widgets: [titleWidget('Brewing Stand', 8, 6)],
    quickMove: defaultQuickMove(['brewing.fuel', 'brewing.ingredient'], 'brewing.bottle1'),
  };
}

/** Dispenser / dropper: 3×3 grid plus player inventory. */
export function dispenserScreen(texture: 'dispenser' | 'dropper' = 'dispenser'): ScreenDefinition {
  const slots = grid('dispenser', 3, 3, 62, 17, { container: 'station' });
  return {
    id: `minecraft:${texture}`,
    title: {
      translate: texture === 'dropper' ? 'container.dropper' : 'container.dispenser',
      fallback: texture === 'dropper' ? 'Dropper' : 'Dispenser',
    },
    titleHidden: true,
    texture: `minecraft:gui/container/${texture === 'dropper' ? 'dispenser' : texture}`,
    size: [GUI_W, GUI_H],
    slots: [...slots, ...playerSlots()],
    widgets: [titleWidget(texture === 'dropper' ? 'Dropper' : 'Dispenser', 61, 6)],
    quickMove: [
      { sources: MAIN_SLOT_IDS, targets: [slots.map((slot) => slot.id), HOTBAR_SLOT_IDS] },
      { sources: HOTBAR_SLOT_IDS, targets: [slots.map((slot) => slot.id), MAIN_SLOT_IDS] },
      { sources: slots.map((slot) => slot.id), targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
    ],
  };
}

/** Shulker box: 3×3 grid plus player inventory. */
export function shulkerScreen(): ScreenDefinition {
  const slots = grid('shulker', 3, 3, 62, 17, { container: 'station' });
  return {
    id: 'minecraft:shulker_box',
    title: { translate: 'container.shulkerBox', fallback: 'Shulker Box' },
    titleHidden: true,
    texture: 'minecraft:gui/container/shulker_box',
    size: [GUI_W, GUI_H],
    slots: [...slots, ...playerSlots()],
    widgets: [titleWidget('Shulker Box', 8, 6)],
    quickMove: [
      { sources: MAIN_SLOT_IDS, targets: [slots.map((slot) => slot.id), HOTBAR_SLOT_IDS] },
      { sources: HOTBAR_SLOT_IDS, targets: [slots.map((slot) => slot.id), MAIN_SLOT_IDS] },
      { sources: slots.map((slot) => slot.id), targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
    ],
  };
}

/** Hopper: five slots. */
export function hopperScreen(): ScreenDefinition {
  const slots = grid('hopper', 5, 1, 44, 20, { container: 'station' });
  return {
    id: 'minecraft:hopper',
    title: { translate: 'container.hopper', fallback: 'Item Hopper' },
    titleHidden: true,
    texture: 'minecraft:gui/container/hopper',
    size: [GUI_W, 133],
    slots: [...slots, ...playerSlots(51, 109).map((slot) => ({ ...slot }))],
    widgets: [titleWidget('Item Hopper', 8, 6)],
    quickMove: [
      { sources: MAIN_SLOT_IDS, targets: [slots.map((slot) => slot.id), HOTBAR_SLOT_IDS] },
      { sources: HOTBAR_SLOT_IDS, targets: [slots.map((slot) => slot.id), MAIN_SLOT_IDS] },
      { sources: slots.map((slot) => slot.id), targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
    ],
  };
}

/**
 * Generic 54-slot chest.
 * The workhorse for "any container" screens; shulker boxes and double chests
 * reuse it with a different texture and size.
 */
export function chestScreen(rows = 6): ScreenDefinition {
  const slots = grid('chest', 9, rows, 8, 18, { container: 'chest' });
  const height = 114 + rows * 18;
  const playerY = 18 + rows * 18 + 13;
  return {
    id: 'minecraft:chest',
    title: { translate: 'container.chest', fallback: 'Chest' },
    titleHidden: true,
    texture: rows > 3 ? 'minecraft:gui/container/generic_54' : 'minecraft:gui/container/generic_54',
    size: [GUI_W, height],
    slots: [...slots, ...playerSlots(playerY, playerY + 58)],
    widgets: [titleWidget('Chest', 8, 6)],
    quickMove: [
      { sources: MAIN_SLOT_IDS, targets: [slots.map((slot) => slot.id), HOTBAR_SLOT_IDS] },
      { sources: HOTBAR_SLOT_IDS, targets: [slots.map((slot) => slot.id), MAIN_SLOT_IDS] },
      { sources: slots.map((slot) => slot.id), targets: [MAIN_SLOT_IDS, HOTBAR_SLOT_IDS] },
    ],
  };
}

/** Every built-in screen, keyed by id, for the preset registry. */
export function builtinScreens(): ScreenDefinition[] {
  return [
    playerInventoryScreen(),
    craftingTableScreen(),
    furnaceScreen('furnace'),
    furnaceScreen('blast_furnace'),
    furnaceScreen('smoker'),
    stonecutterScreen(),
    smithingScreen(),
    anvilScreen(),
    grindstoneScreen(),
    loomScreen(),
    cartographyScreen(),
    brewingScreen(),
    dispenserScreen('dispenser'),
    shulkerScreen(),
    hopperScreen(),
    chestScreen(6),
  ];
}

export { grid as buildGrid, titleWidget };
