#!/usr/bin/env node
/**
 * Generates `packages/entity-models/src/models.generated.ts`.
 *
 * Why a generator instead of hand-written data: the source repo contains 44 item
 * models, but they are only 15 distinct shapes — 16 beds and 16 banners differ
 * solely by the colour token inside their texture ids. Committing 113 KB of
 * near-identical JSON would make review impossible and hide a copy-paste mistake
 * forever. This script folds each family into one template plus a variant list,
 * and proves the fold is lossless by expanding it again and comparing.
 *
 * It also enforces the provenance rule that decides what may ship at all:
 *
 *   a model is included only when the vanilla client has **no geometry** for it
 *   (the file is absent, or its `elements` array is empty/absent).
 *
 * Anything byte-identical to the client jar, or derived from real vanilla
 * geometry, is excluded — that is what keeps this package free of Mojang assets.
 *
 * Usage:
 *   node scripts/generate-entity-models.mjs --source <models/item dir> --jar <client jar> [--out <file>]
 */

import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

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

/** Marker used inside templates; a NUL cannot appear in a Minecraft id. */
const TOKEN = '\u0000colour\u0000';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (key) out[key] = argv[i + 1];
  }
  return out;
}

/** Replace a colour name with the token, respecting `_`/`/` boundaries. */
function tokenise(value, colour) {
  if (typeof value === 'string') {
    const pattern = new RegExp(`(^|[_/])${colour}(?=[_/]|$)`, 'g');
    return value.replace(pattern, `$1${TOKEN}`);
  }
  if (Array.isArray(value)) return value.map((entry) => tokenise(entry, colour));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = tokenise(entry, colour);
    return out;
  }
  return value;
}

/** Inverse of {@link tokenise}, used to prove the fold is lossless. */
function detokenise(value, colour) {
  if (typeof value === 'string') return value.split(TOKEN).join(colour);
  if (Array.isArray(value)) return value.map((entry) => detokenise(entry, colour));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = detokenise(entry, colour);
    return out;
  }
  return value;
}

const stable = (value) => JSON.stringify(value);
const hasGeometry = (model) => Array.isArray(model.elements) && model.elements.length > 0;

/** Colour of an item id, longest match first so `light_blue` beats `blue`. */
function colourOf(item) {
  for (const colour of COLOURS) {
    if (item === colour) return colour;
    if (item.startsWith(`${colour}_`) || item.endsWith(`_${colour}`) || item.includes(`_${colour}_`)) {
      return colour;
    }
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const source = args.source ?? 'D:\\HTML\\randommech-site-fork\\assets\\minecraft\\models\\item';
  const jarPath = args.jar;
  const outFile = args.out ?? 'packages/entity-models/src/models.generated.ts';

  // Read the vanilla jar (central directory only; we never extract to disk).
  const vanilla = new Map();
  if (jarPath) {
    const { createZipSource } = await import('../packages/assets/src/index.ts');
    const zip = createZipSource(new Uint8Array(await readFile(jarPath)), { name: 'vanilla' });
    const decoder = new TextDecoder();
    for (const name of await readdir(source)) {
      if (!name.endsWith('.json')) continue;
      const bytes = await zip.read(`assets/minecraft/models/item/${name}`);
      if (bytes) vanilla.set(name.replace(/\.json$/, ''), decoder.decode(bytes));
    }
  }

  const included = [];
  const excluded = { identical: [], vanillaGeometry: [], noGeometry: [] };

  for (const file of (await readdir(source)).sort()) {
    if (!file.endsWith('.json')) continue;
    const item = file.replace(/\.json$/, '');
    const text = (await readFile(join(source, file), 'utf8')).replace(/^\uFEFF/, '');
    let model;
    try {
      model = JSON.parse(text);
    } catch {
      continue;
    }
    if (!hasGeometry(model)) {
      excluded.noGeometry.push(item);
      continue;
    }

    const vanillaText = vanilla.get(item);
    if (vanillaText !== undefined) {
      if (vanillaText.replace(/\s+/g, '') === text.replace(/\s+/g, '')) {
        excluded.identical.push(item);
        continue;
      }
      let vanillaModel = null;
      try {
        vanillaModel = JSON.parse(vanillaText);
      } catch {
        vanillaModel = null;
      }
      if (vanillaModel && hasGeometry(vanillaModel)) {
        // The local file re-models real vanilla geometry: too close to a
        // derivative to redistribute. Re-author it if it is ever needed.
        excluded.vanillaGeometry.push(item);
        continue;
      }
    }

    included.push({ item, model, colour: colourOf(item) });
  }

  // Fold colour variants into templates.
  const families = new Map();
  const singles = [];
  for (const entry of included) {
    if (!entry.colour) {
      singles.push({ item: entry.item, model: entry.model });
      continue;
    }
    const template = tokenise(entry.model, entry.colour);
    const key = stable(template);
    const family = families.get(key) ?? { template, variants: [] };
    family.variants.push({ item: entry.item, colour: entry.colour });
    families.set(key, family);
  }

  // Verify every family expands back to its members exactly.
  const familyList = [];
  for (const [key, family] of families) {
    for (const variant of family.variants) {
      const original = included.find((entry) => entry.item === variant.item);
      const expanded = stable(detokenise(family.template, variant.colour));
      if (!original || expanded !== stable(original.model)) {
        throw new Error(`family fold is lossy for "${variant.item}"`);
      }
    }
    const familyName = family.variants
      .map((variant) => variant.item.replace(new RegExp(`_?${variant.colour}_?`, 'g'), '').replace(/^_|_$/g, ''))
      .sort((a, b) => a.length - b.length)[0];
    familyList.push({ family: familyName || 'variant', template: JSON.parse(key), variants: family.variants });
  }

  familyList.sort((a, b) => a.family.localeCompare(b.family));
  singles.sort((a, b) => a.item.localeCompare(b.item));

  const header = `/**
 * GENERATED FILE - do not edit by hand.
 *
 * Produced by \`scripts/generate-entity-models.mjs\` from item models that are
 * hand-authored geometry (see PROVENANCE.md). Each family is stored once as a
 * template with a \`${'\u0000colour\u0000'}\` token; the overlay expands it into
 * one file per colour at runtime.
 *
 * Files excluded by the provenance audit:
 *   byte-identical to the client jar: ${excluded.identical.join(', ') || '(none)'}
 *   re-model real vanilla geometry:   ${excluded.vanillaGeometry.join(', ') || '(none)'}
 */

/** One colour variant of a family template. */
export interface EntityModelVariant {
  /** Item id inside \`minecraft:\` (e.g. \`red_bed\`). */
  readonly item: string;
  /** Colour token substituted into the template. */
  readonly colour: string;
}

/** One geometry shared by several colour variants. */
export interface EntityModelFamily {
  readonly family: string;
  readonly template: unknown;
  readonly variants: readonly EntityModelVariant[];
}

/** A model that exists in exactly one variant. */
export interface EntityModelSingle {
  readonly item: string;
  readonly model: unknown;
}

export const ENTITY_MODEL_FAMILIES: readonly EntityModelFamily[] = ${JSON.stringify(familyList)};

export const ENTITY_MODEL_SINGLES: readonly EntityModelSingle[] = ${JSON.stringify(singles)};
`;

  await writeFile(outFile, header, 'utf8');

  const files = familyList.reduce((sum, family) => sum + family.variants.length, 0) + singles.length;
  console.log(`wrote ${outFile}`);
  console.log(`  families: ${familyList.length} (${familyList.map((f) => `${f.family}×${f.variants.length}`).join(', ')})`);
  console.log(`  singles:  ${singles.length} (${singles.map((s) => s.item).join(', ')})`);
  console.log(`  => ${files} models materialised`);
  console.log(`  excluded: identical=${excluded.identical.length}, vanilla-geometry=${excluded.vanillaGeometry.length}, no-geometry=${excluded.noGeometry.length}`);
}

await main();
