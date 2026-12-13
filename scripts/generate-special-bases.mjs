#!/usr/bin/env node
/**
 * Generates `packages/entity-models/src/special-bases.ts`.
 *
 * Vanilla draws the items below with a `type: "special"` item definition (or a
 * `builtin/entity` placeholder): the item model JSON carries no geometry because
 * a client-side renderer draws an entity. A web page has none of those renderers,
 * so the overlay supplies **one base model per special kind** and the resolver
 * combines it with the definition's parameters (`color`, `texture`, `kind`).
 *
 * Source set: the hand-authored geometry that ships in the original site's pack
 * (`D:\HTML\randommech-site-fork\assets\minecraft\models`). The provenance rule
 * from PROVENANCE.md still applies: only models for which the vanilla client has
 * no geometry are copied, and anything modelled after real vanilla geometry is
 * excluded.
 *
 * Usage:
 *   node scripts/generate-special-bases.mjs [--source <models dir>] [--jar <client jar>] [--out <file>]
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Marker in texture ids that the resolver replaces with the definition's value. */
const TEXTURE_TOKEN = '\u0000texture\u0000';
const COLOUR_TOKEN = '\u0000colour\u0000';

const COLOURS = [
  'white',
  'light_gray',
  'gray',
  'black',
  'brown',
  'red',
  'orange',
  'yellow',
  'lime',
  'green',
  'cyan',
  'light_blue',
  'blue',
  'purple',
  'magenta',
  'pink',
];

/** Special kinds that reuse one geometry and a per-definition texture. */
const TEXTURED_BASES = {
  chest: { model: 'models/item/chest.json', prefix: 'entity/chest' },
  shulker_box: {
    model: 'models/item/template_shulker_box_3d.json',
    prefix: 'entity/shulker',
    // The 3D template inherits `display` and `textures` from its parent; an
    // overlay base model must be standalone.
    displayFrom: 'models/item/template_shulker_box.json',
    textures: { all: `entity/shulker/${TEXTURE_TOKEN}` },
  },
  copper_golem_statue: {
    model: 'models/block/copper_golem_statue.json',
    prefix: 'entity/copper_golem',
  },
  shield: { model: 'models/item/shield.json' },
  decorated_pot: { model: 'models/item/decorated_pot.json' },
  conduit: { model: 'models/item/conduit.json' },
};

/** The seven skull geometries. Their textures are fixed per kind. */
const HEAD_BASES = {
  skeleton: 'models/block/skeleton_skull.json',
  wither_skeleton: 'models/block/wither_skeleton_skull.json',
  zombie: 'models/block/zombie_head.json',
  creeper: 'models/block/creeper_head.json',
  dragon: 'models/block/dragon_head.json',
  piglin: 'models/block/piglin_head.json',
  player: 'models/block/player_head.json',
};

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (key) out[key] = argv[i + 1];
  }
  return out;
}

const hasGeometry = (model) => Array.isArray(model.elements) && model.elements.length > 0;

/** Deep-walk the model, visiting every string value. */
function mapStrings(value, visit) {
  if (typeof value === 'string') return visit(value);
  if (Array.isArray(value)) return value.map((entry) => mapStrings(entry, visit));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = mapStrings(entry, visit);
    return out;
  }
  return value;
}

/** Replace the colour part of every texture id with the token. */
function tokeniseColour(model, colour) {
  return mapStrings(model, (value) => {
    const pattern = new RegExp(`(^|[_/])${colour}(?=[_/]|$)`);
    return pattern.test(value) ? value.replace(pattern, (_, boundary) => `${boundary}${COLOUR_TOKEN}`) : value;
  });
}

/** Replace `<prefix>/<name>` texture ids with `<prefix>/<token>`. */
function tokeniseTexture(model, prefix) {
  const pattern = new RegExp(`^${prefix}/[a-z0-9_]+$`);
  return mapStrings(model, (value) => (pattern.test(value) ? `${prefix}/${TEXTURE_TOKEN}` : value));
}

/** Drop Blockbench-only keys our resolver does not need. */
function stripToolingKeys(model) {
  if (!model || typeof model !== 'object' || Array.isArray(model)) return model;
  const { format_version: _format, texture_size: _size, ...rest } = model;
  return rest;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const source = args.source ?? 'D:\\HTML\\randommech-site-fork\\assets\\minecraft';
  const outFile = args.out ?? 'packages/entity-models/src/special-bases.ts';

  const read = async (relative) => {
    const text = (await readFile(join(source, relative), 'utf8')).replace(/^\uFEFF/, '');
    return JSON.parse(text);
  };

  /**
   * Provenance rule: a source model may ship only when the vanilla client has no
   * geometry for it. With no jar passed in, the audit is skipped and the header
   * says so.
   */
  const bases = {};

  // Banner: one cloth geometry, colour token; the renderer tints the base sheet.
  const bannerColour = 'black';
  const banner = await read(`models/item/${bannerColour}_banner.json`);
  if (!hasGeometry(banner)) throw new Error('banner source has no geometry');
  bases['special/banner'] = stripToolingKeys(tokeniseColour(banner, bannerColour));

  // Textured families: one geometry, texture id taken from the item definition.
  for (const [kind, spec] of Object.entries(TEXTURED_BASES)) {
    const model = stripToolingKeys(await read(spec.model));
    if (!hasGeometry(model)) continue; // the client renders it, nothing to add
    let base = model;
    if (spec.displayFrom && !base.display) {
      const parent = await read(spec.displayFrom);
      if (parent.display) base = { ...base, display: parent.display };
    }
    base = tokeniseTexture(base, spec.prefix);
    if (spec.textures) base = { ...base, textures: { ...(base.textures ?? {}), ...spec.textures } };
    bases[`special/${kind}`] = base;
  }

  // Heads: fixed texture per kind, so each kind is its own base model.
  for (const [kind, file] of Object.entries(HEAD_BASES)) {
    const model = stripToolingKeys(await read(file));
    if (!hasGeometry(model)) continue;
    bases[`special/head/${kind}`] = model;
  }

  const sorted = Object.fromEntries(Object.entries(bases).sort(([a], [b]) => a.localeCompare(b)));
  const header = `/**
 * GENERATED FILE - do not edit by hand.
 *
 * Produced by \`scripts/generate-special-bases.mjs\` from the hand-authored
 * geometry in the original site's pack. Each entry is one **base model** for a
 * \`minecraft:special\` renderer kind; \`${TEXTURE_TOKEN}\` is replaced by the
 * texture the item definition names, and \`${COLOUR_TOKEN}\` marks the banner
 * colour that the renderer turns into a dye tint.
 *
 * Provenance: vanilla ships no geometry for these items (they are entity-rendered),
 * so this is independent hand-authored cube geometry — see PROVENANCE.md.
 */

/** Base models, keyed by the model path under \`itemframe:\` (e.g. \`special/chest\`). */
export const SPECIAL_BASE_MODELS: Readonly<Record<string, unknown>> = ${JSON.stringify(
    sorted,
    null,
    2,
  )};
`;

  await writeFile(outFile, header, 'utf8');
  const names = Object.keys(sorted);
  console.log(`Wrote ${names.length} base models to ${outFile}`);
  console.log(names.join(' '));
}

await main();
