/**
 * Pack inputs.
 *
 * A host should not have to know that "a directory" means a different thing in a
 * browser (`fetch` per file) and in Node (`fs.readdir`). The umbrella exposes a
 * small discriminated union and maps it to the right source here — the one place
 * that is allowed to know about both worlds.
 *
 * A ready-made {@link PackSource} is also accepted directly, which is how
 * `@itemframe/entity-models` and Node-side `DirectorySource` users plug in:
 *
 * ```ts
 * packs: [createEntityModelOverlay(), { type: 'dir', baseUrl: '/packs/vanilla' }]
 * ```
 */

import { MemorySource, ZipSource, createFetchSource, type PackSource } from '@itemframe/assets';

/** How a pack is described to `createItemFrame`. */
export type PackInput =
  /**
   * A directory served over HTTP(S). Works in the browser and in Node 18+.
   * The URL must be the *root* of the pack (the folder containing `assets/`).
   */
  | { readonly type: 'url'; readonly baseUrl: string; readonly name?: string }
  /**
   * Alias of `'url'` for readability when the host serves a prebuilt pack.
   * Kept because every example and doc says `type: 'dir'`.
   */
  | { readonly type: 'dir'; readonly baseUrl: string; readonly name?: string }
  /** A resource pack or client jar in memory. */
  | { readonly type: 'zip'; readonly data: ArrayBuffer | Uint8Array | Blob; readonly name?: string }
  /** Files as an explicit map; used by tests, demos and drag-and-drop. */
  | {
      readonly type: 'memory';
      readonly files:
        | Iterable<readonly [string, string | Uint8Array]>
        | Readonly<Record<string, string | Uint8Array>>;
      readonly name?: string;
    }
  /** An already-constructed source. */
  | { readonly type: 'source'; readonly source: PackSource };

/** Anything accepted in `packs`: a descriptor, or a source ready to use. */
export type PackInputLike = PackInput | PackSource;

/** Diagnostic reported by any layer while loading or rendering. */
export interface ItemFrameDiagnostic {
  readonly source: 'packs' | 'models' | 'render' | 'textures';
  readonly code: string;
  readonly message: string;
  readonly resource?: string;
}

/**
 * True when a value is a {@link PackSource} rather than a {@link PackInput}
 * descriptor.
 *
 * Structural rather than `instanceof`, because sources can come from another copy
 * of `@itemframe/assets` (two bundles on one page, a plugin, a test double).
 */
export function isPackSource(value: unknown): value is PackSource {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<PackSource>;
  return (
    typeof candidate.read === 'function' &&
    typeof candidate.list === 'function' &&
    typeof candidate.has === 'function' &&
    typeof candidate.name === 'string'
  );
}

/**
 * Turn a {@link PackInputLike} into a source.
 *
 * The `options` parameter is kept for symmetry with the other factory helpers and
 * for hosts that want to observe source construction; sources themselves report
 * failures through the reader.
 */
export async function createPackSource(
  input: PackInputLike,
  options: { onDiagnostic?: (diagnostic: ItemFrameDiagnostic) => void } = {},
): Promise<PackSource> {
  void options;

  if (isPackSource(input)) return input;
  const descriptor: PackInput = input;

  switch (descriptor.type) {
    case 'source':
      return descriptor.source;

    case 'url':
    case 'dir':
      // The HTTP source reports 404s through the reader's diagnostic sink rather
      // than its own: a missing file is a pack-level fact, not a source defect.
      return createFetchSource({
        baseUrl: descriptor.baseUrl,
        ...(descriptor.name ? { name: descriptor.name } : {}),
      });

    case 'zip': {
      const bytes =
        descriptor.data instanceof Uint8Array
          ? descriptor.data
          : descriptor.data instanceof ArrayBuffer
            ? new Uint8Array(descriptor.data)
            : new Uint8Array(await descriptor.data.arrayBuffer());
      return new ZipSource(bytes, { name: descriptor.name ?? 'zip' });
    }

    case 'memory':
      return new MemorySource(descriptor.files, { name: descriptor.name ?? 'memory' });
  }
}
