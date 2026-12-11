/**
 * `@itemframe/presets` — playable vanilla screens for ItemFrame.
 *
 * Five building blocks, usable independently and together:
 *
 * - {@link FurnaceSimulation}: the furnace-family game loop (fuel, cooking,
 *   output stacking, experience), DOM-free and tick-driven;
 * - {@link CreativeInventoryModel}: tabs, 9×5 paging and search for a creative
 *   item catalogue;
 * - {@link RecipeBookModel}: categories, search, paging and one-click grid
 *   placement for a recipe index;
 * - {@link CalculatorModel}: target list + stock → crafted-items plan, summary
 *   and table rows;
 * - screen factories: definitions from `definitions.ts` turned into live
 *   inventory state ({@link createScreenModel}) or a rendered screen
 *   ({@link createScreenPreset}).
 *
 * Definitions, models and the furnace simulation are all DOM-free; only
 * `createScreenPreset` and the three concrete preset factories touch the DOM
 * (through `@itemframe/ui`).
 */

// Vanilla geometry and screen definitions (data only) ------------------------
export {
  ARMOR_SLOT_IDS,
  GUI_H,
  GUI_W,
  HOTBAR_SLOT_IDS,
  MAIN_SLOT_IDS,
  anvilScreen,
  brewingScreen,
  buildGrid,
  builtinScreens,
  cartographyScreen,
  chestScreen,
  craftingTableScreen,
  defaultQuickMove,
  dispenserScreen,
  furnaceScreen,
  grindstoneScreen,
  hopperScreen,
  loomScreen,
  playerInventoryScreen,
  playerSlots,
  shulkerScreen,
  smithingScreen,
  stonecutterScreen,
  titleWidget,
} from './definitions.ts';

// Furnace-family simulation ---------------------------------------------------
export {
  COOK_TIMES,
  COOKING_KINDS,
  DEFAULT_FUEL_RESIDUE,
  DEFAULT_FUEL_TAGS,
  FurnaceSimulation,
  VANILLA_BURN_TICKS,
  createFuelLookup,
  createSmeltLookup,
  fuelLookupFrom,
  type CookingKind,
  type FuelLookup,
  type FuelLookupOptions,
  type FuelTagMembers,
  type FurnaceSimulationOptions,
  type SmeltLookup,
  type SmeltLookupOptions,
  type SmeltRecipe,
} from './furnace.ts';

// Creative inventory ----------------------------------------------------------
export {
  CREATIVE_COLUMNS,
  CREATIVE_PAGE_SIZE,
  CREATIVE_ROWS,
  CreativeInventoryModel,
  type CreativeChangeEvent,
  type CreativeChangeReason,
  type CreativeEventMap,
  type CreativeInventoryOptions,
  type CreativeItem,
  type CreativeTab,
} from './creative.ts';

// Recipe book -----------------------------------------------------------------
export {
  RecipeBookModel,
  categoryOfRecipe,
  categoryTitle,
  inferRecipeGrid,
  type PlaceIntoOptions,
  type RecipeBookCategory,
  type RecipeBookChangeEvent,
  type RecipeBookChangeReason,
  type RecipeBookEventMap,
  type RecipeBookGrid,
  type RecipeBookOptions,
} from './recipe-book.ts';

// Creative inventory preset ---------------------------------------------------
export {
  DEFAULT_PERSISTENT_TABS,
  LAYOUT as CREATIVE_LAYOUT,
  createCreativeInventoryPreset,
  type CreativeInventoryPreset,
  type CreativeInventoryPresetOptions,
  type CreativePersistentKind,
  type CreativePersistentTab,
  type CreativePickAction,
} from './creative-inventory.ts';

// Preset stylesheets ----------------------------------------------------------
export { CREATIVE_STYLES_KEY, creativeCss, ensureCreativeStyles } from './creative-styles.ts';
export { RECIPE_BOOK_STYLES_KEY, ensureRecipeBookStyles } from './recipe-book-styles.ts';
export { injectPresetStyles, removePresetStyles } from './preset-styles.ts';

// Recipe book preset ----------------------------------------------------------
export {
  DEFAULT_RECIPE_BOOK_TABS,
  createRecipeBookPreset,
  type RecipeBookPreset,
  type RecipeBookPresetOptions,
  type RecipeBookTab,
} from './recipe-book-preset.ts';

// Crafting calculator ---------------------------------------------------------
export {
  CalculatorModel,
  type CalculatorChangeEvent,
  type CalculatorChangeReason,
  type CalculatorEventMap,
  type CalculatorOptions,
  type CalculatorRow,
  type CalculatorRowKind,
  type CalculatorSummary,
  type CalculatorTarget,
} from './calculator.ts';

// Screens ---------------------------------------------------------------------
export {
  cookingKindsFor,
  createCraftingTablePreset,
  createFurnacePreset,
  createPlayerInventoryPreset,
  createScreenModel,
  createScreenPreset,
  createSharedInventory,
  readCraftingGrid,
  readFurnaceIo,
  screenSlots,
  type CraftingGridSpec,
  type FurnaceKind,
  type FurnaceScreenPreset,
  type FurnaceSlotSpec,
  type ScreenModel,
  type ScreenPreset,
  type ScreenPresetOptions,
} from './screens.ts';
