/**
 * `itemframe-cli` —build reproducible packs from files you already own.
 *
 * Programmatic use (tests, build scripts):
 *
 * ```ts
 * import { buildPack, validatePack } from 'itemframe-cli';
 *
 * const report = await buildPack({ client: '1.21.5.jar', out: './packs/vanilla' });
 * const check = await validatePack('./packs/vanilla');
 * ```
 */

export { buildPack, mergePacks, resolveBuildSources, validatePack } from './commands/pack.ts';

export {
  collectAllItems,
  exportIcons,
  iconPathFor,
  parseItemList,
  type IconExportOptions,
  type IconExportReport,
  type IconSkip,
} from './commands/icons.ts';
export type {
  PackBuildOptions,
  PackBuildReport,
  PackMergeOptions,
  PackValidationReport,
} from './commands/pack.ts';

export {
  FilteredSource,
  filterSources,
  globMatch,
  prepareFilters,
  type PreparedFilters,
} from './filters.ts';

export {
  buildIndexes,
  classifyCreativeTabs,
  type BuildIndexOptions,
  type BuiltIndexes,
  type CreativeTab,
} from './indexers.ts';

export { run, parseArgs, type ParsedArgs } from './bin.ts';

export {
  copySubtree,
  formatBytes,
  isDirectory,
  jarsInDirectory,
  readerFrom,
  sourceFromPath,
  sourcesFromPaths,
  writeJson,
  type InputSource,
} from './fs-utils.ts';
