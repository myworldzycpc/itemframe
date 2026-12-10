/**
 * `@itemframe/assets/node` — Node-only entry point.
 *
 * Adds {@link DirectorySource} (a `node:fs/promises` backed pack source) on top
 * of the browser-safe API. Import this subpath from the CLI, tests and any
 * server-side tooling; import the package root everywhere else, because the
 * directory source cannot be bundled for the browser without a filesystem
 * shim.
 */

export * from './index.ts';

export {
  DirectorySource,
  createDirectorySource,
  type DirectorySourceOptions,
} from './sources/directory.ts';
