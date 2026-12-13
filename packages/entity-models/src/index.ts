/**
 * `@itemframe/entity-models` — optional 3D stand-ins for entity-rendered items.
 *
 * Vanilla does not draw chests, beds, banners, shulker boxes, skulls, conduits,
 * decorated pots, shields or copper golem statues from block geometry: their item
 * definitions are either a `builtin/entity` placeholder or a `type: "special"`
 * node, and a client-side renderer draws an entity. A web page has no entity
 * renderer, so those icons come out blank or flat. This package supplies
 * hand-authored cube geometry for exactly those kinds, and **nothing else**.
 *
 * There is one base model per special renderer kind, not one per item. The item
 * model definition carries the parameters (`color` for banners, `texture` for
 * chests, shulkers and statues, `kind` for heads), and `@itemframe/model` combines
 * the base with those values — so every waxed copper chest or dyed shulker box is
 * covered by the same few models.
 *
 * Two properties make it safe to ship and to combine with any pack:
 *
 * 1. **Geometry only.** No textures, no sounds, no language files. The base models
 *    reference texture ids the user's own pack must provide (`entity/chest/*`,
 *    `entity/banner/banner_base`, `entity/player/wide/steve`, …), with a
 *    `\u0000texture\u0000` token where the definition supplies the path.
 * 2. **It is a fallback layer, not an override.** Mount it at the *bottom* of the
 *    pack stack. `ModelResolver` skips unrenderable placeholders, and special
 *    items resolve through this package only when they are `special` definitions.
 *    A resource pack that ships its own geometry keeps working untouched.
 *
 * ```
 * packs: [createEntityModelOverlay(), userPack]   // overlay lowest priority
 * ```
 *
 * @see PROVENANCE.md for the per-file audit that decided what may be included.
 */

import { MemorySource } from '@itemframe/assets';
import type { PackSource } from '@itemframe/assets';
import { SPECIAL_BASE_MODELS } from './special-bases.ts';

export { SPECIAL_BASE_MODELS } from './special-bases.ts';

/** Token inside a base model's texture ids that the resolver substitutes. */
export const BASE_TEXTURE_TOKEN = '\u0000texture\u0000';

/** Namespace every base model lives under. */
export const BASE_MODEL_NAMESPACE = 'itemframe';

/** The prefix every emitted path lives under. */
const MODEL_PREFIX = `assets/${BASE_MODEL_NAMESPACE}/models/`;

/** Options for {@link materializeEntityModels}. */
export interface EntityModelOverlayOptions {
  /**
   * Restrict the overlay to these base ids (`chest`, `head/skeleton`, …).
   *
   * Ids are the keys of {@link SPECIAL_BASE_MODELS} without the `special/` prefix.
   */
  readonly include?: readonly string[];
  /** Drop these base ids from the overlay. */
  readonly exclude?: readonly string[];
  /** Source name shown in diagnostics. Defaults to `entity-models`. */
  readonly name?: string;
  /** Emit indented JSON instead of the compact form. */
  readonly pretty?: boolean;
}

/** Base id (`special/chest`) → filter id (`chest`). */
function shortId(baseId: string): string {
  return baseId.startsWith('special/') ? baseId.slice('special/'.length) : baseId;
}

/** True when `baseId` passes the include/exclude filters. */
function selected(baseId: string, options: EntityModelOverlayOptions): boolean {
  const short = shortId(baseId);
  if (options.include && !options.include.includes(short)) return false;
  if (options.exclude && options.exclude.includes(short)) return false;
  return true;
}

/**
 * The overlay's base models, keyed by model id inside `itemframe:`.
 *
 * Returned as a `Map`, so callers can inspect or transform the models before
 * turning them into a pack.
 */
export function materializeEntityModels(
  options: EntityModelOverlayOptions = {},
): Map<string, unknown> {
  const models = new Map<string, unknown>();
  for (const [baseId, model] of Object.entries(SPECIAL_BASE_MODELS)) {
    if (selected(baseId, options)) models.set(baseId, model);
  }
  return models;
}

/** Every base model id the overlay can provide, sorted. */
export function entityModelItems(options: EntityModelOverlayOptions = {}): string[] {
  return [...materializeEntityModels(options).keys()].sort();
}

/**
 * The overlay as a path → JSON-text map, which is exactly what a pack source
 * needs and what a build script would write to disk.
 */
export function entityModelFiles(options: EntityModelOverlayOptions = {}): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [baseId, model] of materializeEntityModels(options)) {
    files[`${MODEL_PREFIX}${baseId}.json`] = options.pretty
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
      namespaces: [BASE_MODEL_NAMESPACE],
    },
  });
}

/** Summary of what the overlay covers, for docs, CLIs and tests. */
export function describeEntityModels(): {
  readonly bases: readonly { readonly id: string; readonly hasGeometry: boolean }[];
  readonly total: number;
} {
  const bases = Object.entries(SPECIAL_BASE_MODELS).map(([baseId, model]) => ({
    id: baseId,
    hasGeometry:
      Boolean(model) &&
      typeof model === 'object' &&
      Array.isArray((model as { elements?: unknown }).elements) &&
      ((model as { elements: unknown[] }).elements.length > 0),
  }));
  return { bases, total: bases.length };
}
