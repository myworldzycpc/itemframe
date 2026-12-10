/**
 * `@itemframe/assets/node` — Node-only entry point.
 *
 * Adds {@link DirectorySource} (a `node:fs/promises` backed pack source) and
 * {@link createAssetIndexSource} (the `.minecraft/assets` object store) on top
 * of the browser-safe API. Import this subpath from the CLI, tests and any
 * server-side tooling; import the package root everywhere else, because these
 * sources cannot be bundled for the browser without a filesystem shim.
 */

import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ItemFrameError } from '@itemframe/core';
import { decodeText, parseJson } from './json.ts';
import { DirectorySource } from './sources/directory.ts';
import { createHasherSource, type HasherSource } from './sources/hashed.ts';
import type { DiagnosticSink } from './types.ts';

export * from './index.ts';

export {
  DirectorySource,
  createDirectorySource,
  type DirectorySourceOptions,
} from './sources/directory.ts';

/** Options for {@link createAssetIndexSource}. */
export interface AssetIndexSourceOptions {
  /**
   * The `.minecraft/assets` directory: the one containing `indexes/` and
   * `objects/`, usually next to the launcher's `versions/` folder.
   */
  readonly assetsRoot: string | URL;
  /**
   * Index file name without the extension, e.g. `36`, `17` or `1.21`.
   * The launcher names these after the asset version, not the game version.
   */
  readonly indexId: string;
  /** Display name used in diagnostics. Defaults to `assets-<indexId>`. */
  readonly name?: string;
  /** Receives diagnostics for missing objects (default: ignored). */
  readonly onDiagnostic?: DiagnosticSink;
}

/**
 * Open `.minecraft/assets/indexes/<indexId>.json` as a pack source.
 *
 * The returned source serves every indexed object at its pack path
 * (`minecraft/lang/zh_cn.json` -> `assets/minecraft/lang/zh_cn.json`), which is
 * how language files and sounds that are *not* inside the client jar get into a
 * prebuilt pack. Objects are read lazily from disk, one file per request, so
 * constructing the source costs one index read regardless of store size.
 *
 * A missing or unparsable index rejects with a stable `ItemFrameError`
 * (`pack/not-found`, `pack/invalid-json`) because that is a caller mistake, not
 * a partial pack: unlike a missing object, it cannot be worked around.
 */
export async function createAssetIndexSource(
  options: AssetIndexSourceOptions,
): Promise<HasherSource> {
  const root = resolveRoot(options.assetsRoot);
  const indexId = normalizeIndexId(options.indexId);
  const indexResource = `indexes/${indexId}.json`;
  const indexFile = join(root, 'indexes', `${indexId}.json`);

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(indexFile));
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException | null | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new ItemFrameError(
        'pack/not-found',
        `Asset index "${indexId}" not found under "${root}"`,
        { resource: indexResource, source: root },
        { cause },
      );
    }
    throw new ItemFrameError(
      'pack/read-error',
      `Failed to read asset index "${indexResource}" under "${root}"`,
      { resource: indexResource, source: root },
      { cause },
    );
  }

  const text = decodeText(bytes, indexResource, indexId);
  const parsed = parseJson<unknown>(text, indexResource, indexId);

  return createHasherSource(new DirectorySource(root, { name: `${indexId} objects` }), parsed, {
    name: options.name ?? `assets-${indexId}`,
    onDiagnostic: options.onDiagnostic,
  });
}

/** Resolve the assets root, refusing relative nonsense early. */
function resolveRoot(root: string | URL): string {
  if (root instanceof URL) return resolve(fileURLToPath(root));
  if (typeof root !== 'string' || root.length === 0) {
    throw new ItemFrameError('core/invalid-argument', 'createAssetIndexSource requires assetsRoot');
  }
  return resolve(root);
}

/**
 * Accept `36` or `36.json`, reject anything that could escape `indexes/`.
 *
 * The index id is concatenated into a file name, so this is the only place that
 * has to be strict about it.
 */
function normalizeIndexId(indexId: string): string {
  const bare = typeof indexId === 'string' ? indexId.replace(/\.json$/, '') : '';
  if (!/^[A-Za-z0-9._-]+$/.test(bare) || bare === '.' || bare === '..') {
    throw new ItemFrameError(
      'core/invalid-argument',
      `Invalid asset index id: ${JSON.stringify(indexId)}`,
      { resource: indexId },
    );
  }
  return bare;
}
