/**
 * `itemframe` — the umbrella package.
 *
 * It re-exports every public package so a host can `import { ... } from 'itemframe'`
 * and get the whole library, while bundlers still tree-shake unused sub-packages
 * away because every export is a module binding.
 *
 * ```ts
 * import { createItemFrame } from 'itemframe';
 *
 * const app = await createItemFrame({
 *   packs: [{ type: 'dir', baseUrl: '/packs/vanilla' }],
 * });
 * document.body.append(app.createIcon({ id: 'minecraft:diamond' }).el);
 * ```
 *
 * Sub-path imports stay available for hosts that want a smaller graph:
 * `itemframe/render`, `itemframe/inventory`, `itemframe/presets`.
 */

// --- the assembled app ------------------------------------------------------
export {
  ItemFrameApp,
  createItemFrame,
  describeId,
  type CreateInventoryOptions,
  type ItemFrameOptions,
  type OpenScreenOptions,
  type ScreenHandle,
} from './app.ts';

export {
  createPackSource,
  isPackSource,
  type ItemFrameDiagnostic,
  type PackInput,
  type PackInputLike,
} from './packs.ts';

export {
  createRecipeRuntime,
  loadRecipeIndex,
  type CraftingConfig,
  type RecipeRuntime,
} from './recipe-index.ts';

// --- re-exports, one line per package --------------------------------------
export * from '@itemframe/core';
export * from '@itemframe/assets';
export * from '@itemframe/model';
export * from '@itemframe/render';
export * from '@itemframe/inventory';
export * from '@itemframe/recipes';
export * from '@itemframe/ui';
export * from '@itemframe/presets';

/** Library version, kept in sync with `package.json` by the release script. */
export const VERSION = '0.1.0';
