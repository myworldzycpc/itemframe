/**
 * Banner texture aliasing and dye colours.
 *
 * Vanilla ships exactly one banner cloth sheet, `entity/banner_base`, and the
 * renderer colourises it with the dye colour (`BannerRenderer` multiplies the
 * white base texture by `DyeColor`'s diffuse colour). There are no
 * `entity/banner/<colour>` textures in the game.
 *
 * The optional `@itemframe/entity-models` overlay, however, is authored the way
 * model JSON is authored: each face names its texture path, so its banner
 * template references `entity/banner/<colour>` and a real pack has no such file.
 * The projection pipeline is the one place that knows both the texture identity
 * and the tint that must be applied, so the alias lives here and the draw list it
 * emits points at the base sheet plus the dye tint. Every backend then tints the
 * same texels: the Canvas/software surfaces multiply per pixel, and the CSS 3D
 * backend bakes a tinted sprite URL.
 *
 * Keeping the alias out of `TextureProvider` is deliberate: the provider is a
 * generic byte cache and lives below the model layer, while "a red banner is the
 * base sheet tinted red" is geometry/presentation knowledge that belongs next to
 * the `tintindex` resolution in `pipeline.ts`.
 */

/**
 * The single banner sheet vanilla ships.
 *
 * 1.21.4+ moved it to `entity/banner/banner_base`; older packs keep the flat
 * `entity/banner_base`. The texture provider falls back to the legacy path when the
 * modern one is absent, so the alias can always name the modern id.
 */
export const BANNER_BASE_TEXTURE = 'minecraft:entity/banner/banner_base';

/** Pre-1.21.4 location of the same sheet. */
export const BANNER_BASE_TEXTURE_LEGACY = 'minecraft:entity/banner_base';

/** The sixteen dye colour names vanilla accepts for banners. */
export type BannerColor =
  | 'white'
  | 'orange'
  | 'magenta'
  | 'light_blue'
  | 'yellow'
  | 'lime'
  | 'pink'
  | 'gray'
  | 'light_gray'
  | 'cyan'
  | 'purple'
  | 'blue'
  | 'brown'
  | 'green'
  | 'red'
  | 'black';

/**
 * Vanilla `DyeColor` diffuse colours (`0xRRGGBB`).
 *
 * These are the exact multipliers `BannerRenderer` applies to the white base
 * sheet, so a tinted `entity/banner_base` matches the in-game banner colour.
 * Get one of them wrong and every banner of that colour is visibly off; the
 * `BANNER_DYE_COLORS` table is therefore kept complete rather than inferred
 * from the colour name.
 */
export const BANNER_DYE_COLORS: Readonly<Record<BannerColor, number>> = Object.freeze({
  white: 0xf9fffe,
  orange: 0xf9801d,
  magenta: 0xc74ebd,
  light_blue: 0x3ab3da,
  yellow: 0xfed83d,
  lime: 0x80c71f,
  pink: 0xf38baa,
  gray: 0x474f52,
  light_gray: 0x9d9d97,
  cyan: 0x169c9c,
  purple: 0x8932b8,
  blue: 0x3c44aa,
  brown: 0x835432,
  green: 0x5e7c16,
  red: 0xb02e26,
  black: 0x1d1d21,
});

/** Where an aliased per-colour banner face should draw instead. */
export interface BannerTextureAlias {
  /** Canonical id of the base sheet. */
  readonly texture: string;
  /** Dye colour to multiply into it, `0xRRGGBB`. */
  readonly tint: number;
}

/**
 * Resolve an `entity/banner/<colour>` texture id to the base sheet + dye tint.
 *
 * Accepts both the bare path the entity-model overlay writes
 * (`entity/banner/red`) and the canonical form with a namespace
 * (`minecraft:entity/banner/red`). Anything else returns `null`, so a pack that
 * really does ship a per-colour sheet (none does by default) is left alone as
 * long as it does not use this exact id shape.
 */
export function bannerTextureAlias(textureId: string): BannerTextureAlias | null {
  const path = textureId.startsWith('minecraft:')
    ? textureId.slice('minecraft:'.length)
    : textureId;
  const prefix = 'entity/banner/';
  if (!path.startsWith(prefix)) return null;
  const colour = path.slice(prefix.length);
  const tint = (BANNER_DYE_COLORS as Readonly<Record<string, number | undefined>>)[colour];
  if (tint === undefined) return null;
  return { texture: BANNER_BASE_TEXTURE, tint };
}
