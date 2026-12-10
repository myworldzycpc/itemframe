/**
 * Tinting.
 *
 * Tint sources come from two eras and both must work:
 *
 * - **legacy**: a face has `tintindex: 0`, the *item id* decides the colour
 *   (grass, leaves, vines), and mods patch a hard-coded table;
 * - **modern (1.21.4+)**: the item definition declares an ordered `tints` array
 *   and `tintindex` indexes into it, so a single item can tint its layers
 *   differently and derive colours from components.
 *
 * {@link TintSource} normalises both. Resolution is pure: give it the stack's
 * components and, optionally, a biome colour, and it returns `0xRRGGBB` or
 * `null` (meaning "leave the texture alone").
 */

import { getComponent, type ItemStack, type ItemComponents } from '@itemframe/core';

/** Where a tint colour comes from. */
export type TintSource =
  | { readonly type: 'constant'; readonly value: number }
  | { readonly type: 'grass' }
  | { readonly type: 'foliage' }
  | { readonly type: 'water' }
  /** `minecraft:dyed_color`-style: component, with a fallback colour. */
  | { readonly type: 'dyed'; readonly defaultColor: number; readonly component?: string }
  /** `custom_model_data` colour list, indexed. */
  | { readonly type: 'custom_model_data'; readonly index: number; readonly defaultColor?: number }
  /** A named tint the host resolves (mods, team colours). */
  | { readonly type: 'named'; readonly name: string }
  | { readonly type: 'none' };

/**
 * Default grass/foliage/water colours.
 *
 * These are the plains biome values vanilla uses when no biome is known — which
 * is exactly the situation for an icon in a wiki.
 */
export const DEFAULT_TINTS = Object.freeze({
  grass: 0x91bd59,
  foliage: 0x48b518,
  water: 0x3f76e4,
  lily_pad: 0x208030,
  spruce_foliage: 0x619961,
  birch_foliage: 0x80a755,
});

/**
 * Legacy item → tint table.
 *
 * Modern packs should not need this: `assets/<ns>/items/<id>.json` carries the
 * tint list. It exists so packs from 1.21.3 and earlier (and the two sites this
 * library grew out of) still tint grass and leaves correctly.
 */
export const LEGACY_ITEM_TINTS: Readonly<Record<string, number>> = Object.freeze({
  'minecraft:grass_block': DEFAULT_TINTS.grass,
  'minecraft:short_grass': DEFAULT_TINTS.grass,
  'minecraft:tall_grass': DEFAULT_TINTS.grass,
  'minecraft:fern': DEFAULT_TINTS.grass,
  'minecraft:large_fern': DEFAULT_TINTS.grass,
  'minecraft:oak_leaves': DEFAULT_TINTS.foliage,
  'minecraft:jungle_leaves': DEFAULT_TINTS.foliage,
  'minecraft:acacia_leaves': DEFAULT_TINTS.foliage,
  'minecraft:dark_oak_leaves': DEFAULT_TINTS.foliage,
  'minecraft:mangrove_leaves': DEFAULT_TINTS.foliage,
  'minecraft:birch_leaves': DEFAULT_TINTS.birch_foliage,
  'minecraft:spruce_leaves': DEFAULT_TINTS.spruce_foliage,
  'minecraft:lily_pad': DEFAULT_TINTS.lily_pad,
  'minecraft:vine': DEFAULT_TINTS.foliage,
});

/** Context for {@link resolveTint}. */
export interface TintContext {
  readonly stack?: ItemStack | null;
  /** Biome-dependent colour overrides supplied by the host. */
  readonly biome?: { grass?: number; foliage?: number; water?: number };
  /** Custom resolver for `named` tints. */
  readonly named?: (name: string) => number | null;
}

/**
 * Resolve a tint to `0xRRGGBB`, or `null` for "no tint".
 *
 * `null` is distinct from black: an untinted layer must be drawn with the raw
 * texture, and painting it black would delete the icon.
 */
export function resolveTint(source: TintSource, context: TintContext = {}): number | null {
  switch (source.type) {
    case 'constant':
      return source.value >>> 0;
    case 'grass':
      return context.biome?.grass ?? DEFAULT_TINTS.grass;
    case 'foliage':
      return context.biome?.foliage ?? DEFAULT_TINTS.foliage;
    case 'water':
      return context.biome?.water ?? DEFAULT_TINTS.water;
    case 'dyed': {
      const raw = getComponent<number | { rgb?: number }>(
        context.stack,
        source.component ?? 'minecraft:dyed_color',
      );
      if (typeof raw === 'number') return raw >>> 0;
      if (raw && typeof raw === 'object' && typeof raw.rgb === 'number') return raw.rgb >>> 0;
      return source.defaultColor >>> 0;
    }
    case 'custom_model_data': {
      const raw = getComponent<unknown>(context.stack, 'minecraft:custom_model_data');
      if (raw && typeof raw === 'object' && Array.isArray((raw as { colors?: unknown[] }).colors)) {
        const color = (raw as { colors: unknown[] }).colors[source.index];
        if (typeof color === 'number') return color >>> 0;
      }
      return source.defaultColor === undefined ? null : source.defaultColor >>> 0;
    }
    case 'named':
      return context.named?.(source.name) ?? null;
    case 'none':
      return null;
  }
}

/**
 * Parse a vanilla 1.21.4+ `tints` entry.
 * Unknown types degrade to `none` rather than throwing, so a modded tint never
 * breaks an entire icon.
 */
export function parseTintSource(raw: unknown): TintSource {
  if (typeof raw === 'number') return { type: 'constant', value: raw };
  if (!raw || typeof raw !== 'object') return { type: 'none' };
  const record = raw as Record<string, unknown>;
  const type = String(record.type ?? 'minecraft:none').replace(/^minecraft:/, '');
  switch (type) {
    case 'constant':
      return { type: 'constant', value: Number(record.value ?? 0xffffff) >>> 0 };
    case 'grass':
      return { type: 'grass' };
    case 'foliage':
      return { type: 'foliage' };
    case 'water':
      return { type: 'water' };
    case 'dyed':
      return {
        type: 'dyed',
        defaultColor: Number(record.default ?? 0xa06540) >>> 0,
        component: typeof record.component === 'string' ? record.component : undefined,
      };
    case 'custom_model_data':
      return {
        type: 'custom_model_data',
        index: Number(record.index ?? 0) || 0,
        defaultColor:
          record.default === undefined ? undefined : Number(record.default) >>> 0,
      };
    case 'none':
      return { type: 'none' };
    default:
      return { type: 'named', name: type };
  }
}

/** Resolve the tint colour for a face of a legacy model. */
export function legacyTintFor(itemId: string): number | null {
  return LEGACY_ITEM_TINTS[itemId] ?? null;
}

/** Read a per-stack tint override (used by hosts that inject colours). */
export function tintFromComponents(
  components: ItemComponents | undefined,
  key = 'itemframe:tint',
): number | null {
  if (!components) return null;
  const value = components[key] ?? components['minecraft:tint'];
  return typeof value === 'number' ? value >>> 0 : null;
}
