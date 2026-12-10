/**
 * Blockstates: how a block chooses a model.
 *
 * A block item with no `models/item/<id>.json` still needs an icon, and the only
 * description of its appearance is its blockstate. Vanilla's item renderer uses
 * the model of the block's *default state*; for GUI purposes that means picking a
 * representative variant rather than evaluating a real world state.
 *
 * Two formats exist and both appear in the wild:
 *
 * - `variants`: a map from state string to model, optionally weighted;
 * - `multipart`: a list of `{ when, apply }` parts, which must be merged.
 *
 * For a single icon, "merge every multipart part that has no condition, then the
 * first conditional part" is a good approximation: fences, walls and vines then
 * produce their base shape instead of nothing.
 */

/** One weighted model reference. */
export interface RawVariantModel {
  readonly model: string;
  readonly x?: number;
  readonly y?: number;
  readonly uvlock?: boolean;
  readonly weight?: number;
}

/** `variants`/`multipart` blockstate file. */
export interface RawBlockstate {
  readonly variants?: Readonly<Record<string, RawVariantModel | readonly RawVariantModel[]>>;
  readonly multipart?: readonly {
    readonly when?: unknown;
    readonly apply: RawVariantModel | readonly RawVariantModel[] | { model?: string };
  }[];
}

/**
 * Variant keys to try, in order, when looking for a representative model.
 *
 * Ordered by how "canonical" the state is: the empty state first, then the
 * common `facing=north` default, then anything that mentions only the properties
 * vanilla defaults to.
 */
const PREFERRED_VARIANT_KEYS: readonly string[] = [
  '',
  'normal',
  'facing=north',
  'facing=south',
  'half=bottom',
  'half=top',
  'powered=false',
  'open=false',
  'lit=false',
  'age=0',
  'stage=0',
];

/** Model ids referenced by a blockstate, resolved to a representative set. */
export function blockstateModels(blockstate: RawBlockstate | null | undefined): string[] {
  if (!blockstate) return [];

  if (blockstate.variants) {
    const keys = Object.keys(blockstate.variants);
    if (keys.length === 0) return [];
    for (const preferred of PREFERRED_VARIANT_KEYS) {
      const value = blockstate.variants[preferred];
      if (value) {
        const model = firstModel(value);
        if (model) return [model];
      }
    }
    // No canonical key: pick the key with the fewest properties, then alphabetical
    // order, so the choice is stable across packs.
    const sorted = keys.sort((a, b) => {
      const aCount = a ? a.split(',').length : 0;
      const bCount = b ? b.split(',').length : 0;
      return aCount - bCount || a.localeCompare(b);
    });
    for (const key of sorted) {
      const model = firstModel(blockstate.variants[key]);
      if (model) return [model];
    }
    return [];
  }

  if (blockstate.multipart) {
    const models: string[] = [];
    // Unconditional parts first: they are the base shape.
    for (const part of blockstate.multipart) {
      if (part.when !== undefined) continue;
      const model = firstModel(part.apply as RawVariantModel | readonly RawVariantModel[]);
      if (model && !models.includes(model)) models.push(model);
    }
    if (models.length) return models;
    for (const part of blockstate.multipart) {
      const model = firstModel(part.apply as RawVariantModel | readonly RawVariantModel[]);
      if (model) return [model];
    }
  }

  return [];
}

function firstModel(value: RawVariantModel | readonly RawVariantModel[] | { model?: string } | undefined): string | null {
  if (!value) return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const model = (entry as RawVariantModel).model;
      if (model) return model;
    }
    return null;
  }
  const model = (value as RawVariantModel).model;
  return typeof model === 'string' ? model : null;
}

/**
 * Vanilla's `block/<id>_inventory` / `_bottom` naming convention.
 *
 * Buttons and trapdoors have no plain `block/<id>` model; their GUI appearance
 * lives in a suffixed variant. Trying these before giving up is what makes an
 * oak button icon show a button instead of a blank slot.
 */
export function blockModelFallbacks(path: string): string[] {
  return [
    `block/${path}`,
    `block/${path}_inventory`,
    `block/${path}_bottom`,
    `block/${path}_top`,
    `block/${path}_open`,
    `block/${path}_stage0`,
    `block/${path}_0`,
  ];
}
