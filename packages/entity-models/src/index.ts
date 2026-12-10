/**
 * `@itemframe/entity-models` — optional 3D stand-ins for entity-rendered items.
 *
 * A chest, bed, banner, shulker box or skull is not drawn from block geometry in
 * vanilla: the item is a `builtin/entity` placeholder and the client renders an
 * entity. A web page has no entity renderer, so those icons come out blank or
 * flat. This package supplies hand-authored cube geometry for exactly those
 * items, and **nothing else**.
 *
 * Two properties make it safe to ship and to combine with any pack:
 *
 * 1. **Geometry only.** No textures, no sounds, no language files. The models
 *    reference texture ids the user's own pack must provide (`entity/chest/*`,
 *    `block/<colour>_bed_*`, `entity/banner/*`).
 * 2. **It is a fallback layer, not an override.** Mount it at the *bottom* of the
 *    pack stack. `ModelResolver.resolveDrawable` skips unrenderable placeholders,
 *    so the user's pack wins wherever it actually has geometry, and this package
 *    only fills the gaps. A resource pack that ships its own chest model keeps
 *    working untouched.
 *
 * ```
 * packs: [createEntityModelOverlay(), userPack]   // overlay lowest priority
 * ```
 *
 * @see PROVENANCE.md for the per-file audit that decided what may be included.
 */

import { MemorySource } from '@itemframe/assets';
import type { PackSource } from '@itemframe/assets';
import {
  ENTITY_MODEL_FAMILIES,
  ENTITY_MODEL_SINGLES,
  type EntityModelFamily,
  type EntityModelSingle,
} from './models.generated.ts';

export type { EntityModelFamily, EntityModelSingle, EntityModelVariant } from './models.generated.ts';

/** Token used by the generator inside family templates. */
const COLOUR_TOKEN = '\u0000colour\u0000';

/** The prefix every emitted path lives under. */
const MODEL_PREFIX = 'assets/minecraft/models/item/';

/** Options for {@link materializeEntityModels}. */
export interface EntityModelOverlayOptions {
  /** Restrict the overlay to these item ids (`red_bed`, `chest`, ...). */
  readonly include?: readonly string[];
  /** Drop these item ids from the overlay. */
  readonly exclude?: readonly string[];
  /** Source name shown in diagnostics. Defaults to `entity-models`. */
  readonly name?: string;
  /** Emit indented JSON instead of the compact form. */
  readonly pretty?: boolean;
}

/** Substitute the colour token throughout a value. */
function detokenise(value: unknown, colour: string): unknown {
  if (typeof value === 'string') return value.split(COLOUR_TOKEN).join(colour);
  if (Array.isArray(value)) return value.map((entry) => detokenise(entry, colour));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) out[key] = detokenise(entry, colour);
    return out;
  }
  return value;
}

/** True when `item` passes the include/exclude filters. */
function selected(item: string, options: EntityModelOverlayOptions): boolean {
  if (options.include && !options.include.includes(item)) return false;
  if (options.exclude && options.exclude.includes(item)) return false;
  return true;
}

/**
 * Expand the generated families into one model per item.
 *
 * Returned as a `Map` keyed by item id, so callers can inspect or transform the
 * models before turning them into a pack.
 */
export function materializeEntityModels(
  options: EntityModelOverlayOptions = {},
): Map<string, unknown> {
  const models = new Map<string, unknown>();

  for (const family of ENTITY_MODEL_FAMILIES) {
    for (const variant of family.variants) {
      if (!selected(variant.item, options)) continue;
      models.set(variant.item, detokenise(family.template, variant.colour));
    }
  }

  for (const single of ENTITY_MODEL_SINGLES) {
    if (!selected(single.item, options)) continue;
    models.set(single.item, single.model);
  }

  return models;
}

/** Every item id the overlay can provide, sorted. */
export function entityModelItems(options: EntityModelOverlayOptions = {}): string[] {
  return [...materializeEntityModels(options).keys()].sort();
}

/**
 * The overlay as a path → JSON-text map, which is exactly what a pack source
 * needs and what a build script would write to disk.
 */
export function entityModelFiles(options: EntityModelOverlayOptions = {}): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [item, model] of materializeEntityModels(options)) {
    files[`${MODEL_PREFIX}${item}.json`] = options.pretty
      ? `${JSON.stringify(model, null, 2)}\n`
      : JSON.stringify(model);
  }
  return files;
}

/**
 * Create a pack source for the overlay.
 *
 * Mount it at the lowest priority in a pack stack:
 *
 * ```ts
 * const app = await createItemFrame({
 *   packs: [createEntityModelOverlay(), { type: 'dir', baseUrl: '/packs/vanilla' }],
 * });
 * ```
 */
export function createEntityModelOverlay(
  options: EntityModelOverlayOptions = {},
): PackSource {
  return new MemorySource(entityModelFiles(options), {
    name: options.name ?? 'entity-models',
    manifest: {
      schema: 1,
      name: 'ItemFrame entity model fallbacks',
      generator: 'itemframe/entity-models',
      features: ['models'],
      namespaces: ['minecraft'],
    },
  });
}

/** Summary of what the overlay covers, for docs, CLIs and tests. */
export function describeEntityModels(): {
  readonly families: readonly { readonly family: string; readonly count: number }[];
  readonly singles: readonly string[];
  readonly total: number;
} {
  return {
    families: ENTITY_MODEL_FAMILIES.map((family) => ({
      family: family.family,
      count: family.variants.length,
    })),
    singles: ENTITY_MODEL_SINGLES.map((single) => single.item),
    total:
      ENTITY_MODEL_FAMILIES.reduce((sum, family) => sum + family.variants.length, 0) +
      ENTITY_MODEL_SINGLES.length,
  };
}
