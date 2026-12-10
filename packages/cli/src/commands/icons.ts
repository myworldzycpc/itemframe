/**
 * `icons` — render item icons to PNG files, offline.
 *
 * This is the "I don't want a canvas in the page" path: a wiki can pre-render
 * every icon it needs at build time and ship plain `<img>`s. It is also the
 * smoke test for the whole render spine, because it exercises the real
 * resolution → projection → rasterisation pipeline with no browser involved.
 *
 * Output layout is namespaced (`out/minecraft/diamond_sword.png`) so mod items
 * cannot collide, and an `icons.json` manifest records what was rendered with
 * which settings.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { idPath, splitId } from '@itemframe/core';
import { type PackSource } from '@itemframe/assets/node';
import { createEntityModelOverlay } from '@itemframe/entity-models';
import { ModelResolver, resolveDisplay, type DisplayContext } from '@itemframe/model';
import {
  SoftwareSurface,
  TextureProvider,
  encodePng,
  projectQuads,
  renderToSurface,
  type RenderableTexture,
} from '@itemframe/render';

import { ensureDir, readerFrom, sourceFromPath, writeJson } from '../fs-utils.ts';

/** Options for {@link exportIcons}. */
export interface IconExportOptions {
  /** Input packs (directory, `.jar`, `.zip`), lowest priority first. */
  readonly packs: readonly string[];
  /** Item ids to render. Ignored when {@link all} is set. */
  readonly items?: readonly string[];
  /** Render every item the pack declares. */
  readonly all?: boolean;
  /** Output directory. */
  readonly out: string;
  /** Edge length in pixels. Defaults to 32. */
  readonly size?: number;
  /** Display context to project. Defaults to `gui`. */
  readonly context?: DisplayContext;
  /**
   * Include `@itemframe/entity-models` as the lowest-priority pack, so chests,
   * beds, banners and skulls render instead of coming out blank.
   */
  readonly entityModels?: boolean;
  /** Write `icons.json`. Defaults to `true`. */
  readonly manifest?: boolean;
  /** Drop fully transparent output instead of writing a blank file. */
  readonly skipEmpty?: boolean;
  readonly onProgress?: (message: string) => void;
}

/** Why one item could not be rendered. */
export interface IconSkip {
  readonly id: string;
  readonly reason: string;
}

/** What {@link exportIcons} produced. */
export interface IconExportReport {
  readonly out: string;
  readonly size: number;
  readonly context: DisplayContext;
  readonly written: readonly string[];
  readonly skipped: readonly IconSkip[];
  readonly bytes: number;
}

/** Metadata written next to the icons. */
interface IconManifest {
  readonly schema: 1;
  readonly size: number;
  readonly context: DisplayContext;
  readonly count: number;
  readonly items: readonly { readonly id: string; readonly file: string }[];
}

/**
 * Item ids for `--all`.
 *
 * Prefers the prebuilt `index/items.json` (a single read), then falls back to
 * enumerating models so a freshly extracted pack works before `pack build`.
 */
export async function collectAllItems(
  packs: readonly PackSource[],
): Promise<string[]> {
  const reader = await readerFrom(packs);
  const indexed = await reader.readJSON<string[]>('index/items.json');
  if (Array.isArray(indexed) && indexed.length > 0) return [...indexed].sort();

  const ids = new Set<string>();
  for (const model of await reader.listModels()) {
    const path = idPath(model);
    if (path.startsWith('item/')) ids.add(`${splitId(model).namespace}:${path.slice(5)}`);
  }
  return [...ids].sort();
}

/** Sanitise an item id into a relative path, keeping the namespace as a folder. */
export function iconPathFor(itemId: string, out: string): string {
  const { namespace, path } = splitId(itemId);
  return join(out, namespace, `${path.replace(/\//g, '_')}.png`);
}

/**
 * Render icons to PNG files.
 *
 * Items that cannot be rendered (no model, no texture) are reported in
 * `skipped` instead of failing the whole export: pre-rendering a 1,400-item pack
 * should not die on one broken mod entry.
 */
export async function exportIcons(options: IconExportOptions): Promise<IconExportReport> {
  if (options.packs.length === 0) throw new Error('icons: pass at least one --pack');
  if (!options.all && (!options.items || options.items.length === 0)) {
    throw new Error('icons: pass --items or --all');
  }

  const size = Math.max(1, Math.floor(options.size ?? 32));
  const context: DisplayContext = options.context ?? 'gui';
  const log = options.onProgress ?? (() => {});

  const sources: PackSource[] = [];
  if (options.entityModels) sources.push(createEntityModelOverlay());
  for (const path of options.packs) sources.push(await sourceFromPath(path));

  const reader = await readerFrom(sources);
  const diagnostics: string[] = [];
  const resolver = new ModelResolver({
    reader,
    onDiagnostic: (diagnostic) => diagnostics.push(`${diagnostic.code}: ${diagnostic.message}`),
  });
  const textures = new TextureProvider(reader);

  const items = options.all ? await collectAllItems(sources) : (options.items ?? []);
  log(`Rendering ${items.length} icon(s) at ${size}px (${context})`);

  await ensureDir(options.out);
  const written: string[] = [];
  const skipped: IconSkip[] = [];
  const manifestItems: { id: string; file: string }[] = [];
  let bytes = 0;

  for (const rawId of items) {
    const id = rawId.includes(':') ? rawId : `minecraft:${rawId}`;
    let ir;
    try {
      ir = await resolver.bakeItem({ id, count: 1 });
    } catch (error) {
      skipped.push({ id, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    if (!ir) {
      skipped.push({ id, reason: 'no drawable model' });
      continue;
    }

    const drawList = projectQuads(ir, {
      display: resolveDisplay(ir.display),
      context,
      viewport: { width: size, height: size },
    });

    const lookup = new Map<string, RenderableTexture>();
    let missingTexture = false;
    for (const entry of drawList.entries) {
      if (lookup.has(entry.texture.id)) continue;
      const texture = await textures.load(entry.texture.id);
      if (texture) lookup.set(entry.texture.id, texture);
      else missingTexture = true;
    }
    if (missingTexture && lookup.size === 0) {
      skipped.push({ id, reason: 'textures missing from the pack' });
      continue;
    }

    const surface = new SoftwareSurface(size, size);
    renderToSurface(surface, drawList, lookup, 0);

    const rgba = surface.toRgba();
    let anyPixel = false;
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] !== 0) {
        anyPixel = true;
        break;
      }
    }
    if (!anyPixel && (options.skipEmpty ?? true)) {
      skipped.push({ id, reason: 'rendered empty (model outside the viewport or fully transparent)' });
      continue;
    }

    const png = await encodePng({ width: size, height: size, data: rgba });
    const file = iconPathFor(id, options.out);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, png);
    bytes += png.byteLength;
    written.push(file);
    manifestItems.push({ id, file: file.slice(options.out.length + 1).split('\\').join('/') });
  }

  if (options.manifest !== false) {
    const manifest: IconManifest = {
      schema: 1,
      size,
      context,
      count: written.length,
      items: manifestItems,
    };
    await writeJson(join(options.out, 'icons.json'), manifest, true);
  }

  log(`Wrote ${written.length} icon(s); skipped ${skipped.length}`);
  if (diagnostics.length > 0) log(`  ${diagnostics.length} diagnostic(s) during resolution`);

  return { out: options.out, size, context, written, skipped, bytes };
}

/** Read an item list file: one id per line, `#` starts a comment. */
export function parseItemList(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.replace(/#.*$/, '').trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

