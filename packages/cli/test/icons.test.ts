import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { encodePng, decodePng } from '@itemframe/render';
import { collectAllItems, exportIcons, iconPathFor, parseItemList } from '../src/index.ts';

const scratch: string[] = [];

after(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

async function makeDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `itemframe-${prefix}-`));
  scratch.push(dir);
  return dir;
}

async function write(path: string, content: string | Uint8Array): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, content);
}

/** A solid-colour 16×16 PNG. */
async function solidPng(rgba: [number, number, number, number], size = 16): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  return encodePng({ width: size, height: size, data });
}

/** A pack with a flat sprite, a cube model and an unrenderable item. */
async function makePack(): Promise<string> {
  const root = await makeDir('icons-pack');
  const red = await solidPng([220, 30, 30, 255]);
  const grey = await solidPng([160, 160, 160, 255]);
  const face = { uv: [0, 0, 16, 16], texture: '#all' };

  await write(join(root, 'pack.json'), JSON.stringify({ schema: 1, name: 'icons-fixture' }));
  await write(join(root, 'index/items.json'), JSON.stringify(['minecraft:square', 'minecraft:cube']));
  await write(join(root, 'assets/minecraft/textures/item/square.png'), red);
  await write(join(root, 'assets/minecraft/textures/block/cube_tex.png'), grey);
  await write(
    join(root, 'assets/minecraft/models/item/square.json'),
    JSON.stringify({ parent: 'minecraft:builtin/generated', textures: { layer0: 'minecraft:item/square' } }),
  );
  await write(
    join(root, 'assets/minecraft/models/item/cube.json'),
    JSON.stringify({
      textures: { all: 'minecraft:block/cube_tex' },
      elements: [
        {
          from: [0, 0, 0],
          to: [16, 16, 16],
          faces: { down: face, up: face, north: face, south: face, west: face, east: face },
        },
      ],
    }),
  );
  // Vanilla-style placeholder: exists but has no geometry anywhere.
  await write(
    join(root, 'assets/minecraft/models/item/ghost.json'),
    JSON.stringify({ parent: 'minecraft:builtin/entity' }),
  );
  return root;
}

describe('icon export', () => {
  it('renders a flat sprite into a PNG of the requested size', async () => {
    const pack = await makePack();
    const out = await makeDir('icons-out');
    const report = await exportIcons({ packs: [pack], items: ['minecraft:square'], out, size: 32 });

    assert.equal(report.written.length, 1);
    assert.equal(report.skipped.length, 0);

    const file = join(out, 'minecraft', 'square.png');
    assert.ok(existsSync(file), 'expected the icon file');
    const image = await decodePng(new Uint8Array(await readFile(file)));
    assert.equal(image.width, 32);
    assert.equal(image.height, 32);
    const index = (16 * 32 + 16) * 4;
    assert.deepEqual([...image.data.slice(index, index + 4)], [220, 30, 30, 255]);
  });

  it('renders a cube model with visible geometry', async () => {
    const pack = await makePack();
    const out = await makeDir('icons-out');
    const report = await exportIcons({ packs: [pack], items: ['minecraft:cube'], out, size: 48 });
    assert.equal(report.written.length, 1);

    const image = await decodePng(new Uint8Array(await readFile(join(out, 'minecraft', 'cube.png'))));
    let painted = 0;
    for (let i = 3; i < image.data.length; i += 4) if (image.data[i]! > 0) painted++;
    assert.ok(painted > 100, `expected a silhouette, got ${painted} pixels`);
  });

  it('skips an item that has no drawable model, with a reason', async () => {
    const pack = await makePack();
    const out = await makeDir('icons-out');
    const report = await exportIcons({
      packs: [pack],
      items: ['minecraft:ghost', 'minecraft:square'],
      out,
      size: 16,
    });
    assert.equal(report.written.length, 1);
    assert.equal(report.skipped.length, 1);
    assert.equal(report.skipped[0].id, 'minecraft:ghost');
    assert.match(report.skipped[0].reason, /no drawable model/);
  });

  it('writes a manifest describing what was rendered', async () => {
    const pack = await makePack();
    const out = await makeDir('icons-out');
    await exportIcons({ packs: [pack], items: ['minecraft:square', 'minecraft:cube'], out, size: 24 });

    const manifest = JSON.parse(await readFile(join(out, 'icons.json'), 'utf8')) as {
      schema: number;
      size: number;
      context: string;
      count: number;
      items: { id: string; file: string }[];
    };
    assert.equal(manifest.schema, 1);
    assert.equal(manifest.size, 24);
    assert.equal(manifest.context, 'gui');
    assert.equal(manifest.count, 2);
    assert.deepEqual(
      manifest.items.map((item) => item.file).sort(),
      ['minecraft/cube.png', 'minecraft/square.png'],
    );
  });

  it('renders every item with --all, using the prebuilt item index', async () => {
    const pack = await makePack();
    const out = await makeDir('icons-out');
    const report = await exportIcons({ packs: [pack], all: true, out, size: 16 });
    assert.deepEqual(report.written.map((file) => file.split(/[\\/]/).pop()).sort(), ['cube.png', 'square.png']);
  });

  it('rejects a run with nothing to render', async () => {
    const pack = await makePack();
    const out = await makeDir('icons-out');
    await assert.rejects(() => exportIcons({ packs: [pack], out }), /--items or --all/);
    await assert.rejects(() => exportIcons({ packs: [], all: true, out }), /at least one --pack/);
  });

  it('keeps namespaces apart', async () => {
    assert.match(iconPathFor('minecraft:diamond_sword', 'out'), /minecraft[\\/]diamond_sword\.png$/);
    assert.match(iconPathFor('mymod:machine/part', 'out'), /mymod[\\/]machine_part\.png$/);
  });
});

describe('item list parsing', () => {
  it('ignores blanks and comments', () => {
    assert.deepEqual(parseItemList('# leading comment\nminecraft:stone\n\n  mymod:thing  # inline\n'), [
      'minecraft:stone',
      'mymod:thing',
    ]);
  });
});

describe('collectAllItems', () => {
  it('prefers index/items.json', async () => {
    const pack = await makePack();
    const { sourceFromPath } = await import('../src/fs-utils.ts');
    const source = await sourceFromPath(pack);
    assert.deepEqual(await collectAllItems([source]), ['minecraft:cube', 'minecraft:square']);
  });
});
