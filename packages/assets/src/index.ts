/**
 * `@itemframe/assets` — browser-safe entry point.
 *
 * Exports the whole pack stack except the Node filesystem source:
 *
 * - contracts: {@link PackSource}, {@link ResourcePack}, {@link PackReader}, ...
 * - sources: memory, zip (bytes), HTTP, content-addressed asset indexes
 * - composition: {@link createResourcePack}, {@link createPackReader}
 * - metadata: `pack.json` validation/serialisation and `pack.mcmeta`
 * - path helpers plus JSON parsing with stable error codes
 *
 * `DirectorySource` and `createAssetIndexSource` live in
 * `@itemframe/assets/node` because they import `node:fs/promises`; nothing
 * reachable from this module touches Node built-ins, which keeps browser
 * bundlers happy without configuration.
 */

export {
  type AssetKind,
  type DataKind,
  type DiagnosticSeverity,
  type DiagnosticSink,
  type PackDiagnostic,
  type PackFilters,
  type PackManifest,
  type PackMcmeta,
  type PackReader,
  type PackReaderOptions,
  type PackSource,
  type PackSourceInfo,
  type PackSourceKind,
  type ResourcePack,
} from './types.ts';

export {
  ASSET_KINDS,
  DATA_KINDS,
  assetPath,
  dataPath,
  hasPathPrefix,
  normalizeNamespace,
  normalizePath,
  splitAssetPath,
  type SplitAssetPath,
} from './paths.ts';

export { decodeText, parseJson } from './json.ts';

export {
  MANIFEST_FEATURES,
  MANIFEST_SCHEMA,
  parseManifest,
  serializeManifest,
  validateManifest,
  type ManifestValidationResult,
} from './manifest.ts';

export {
  MemorySource,
  createMemorySource,
  type MemoryFileData,
  type MemoryFiles,
  type MemorySourceOptions,
} from './sources/memory.ts';

export {
  FetchSource,
  createFetchSource,
  type FetchLike,
  type FetchSourceOptions,
} from './sources/fetch.ts';

export { ZipSource, createZipSource, type ZipSourceOptions } from './sources/zip.ts';

export {
  HasherSource,
  assetIndexPath,
  assetObjectPath,
  createHasherSource,
  type AssetIndex,
  type AssetIndexObject,
  type HashedObjectStore,
  type HashedSourceOptions,
} from './sources/hashed.ts';

export { createResourcePack } from './pack.ts';

export { createPackReader } from './reader.ts';
