/**
 * Playground demo.
 *
 * No assets are shipped. The pack is generated:
 *
 * 1. draw 16×16 pixel-art textures into an OffscreenCanvas;
 * 2. encode each one to PNG;
 * 3. assemble `models/`, `items/`, `lang/` JSON around them;
 * 4. hand the map to `createItemFrame` as a memory pack.
 *
 * It exercises the same code path a real pack takes, which is why it is a useful
 * smoke test in a browser and not just a pretty page.
 */

import { createItemFrame } from 'itemframe';
import { createEntityModelOverlay } from '@itemframe/entity-models';
import { craftingTableScreen, playerInventoryScreen } from '@itemframe/presets';

const logEl = document.getElementById('log');
const statusEl = document.getElementById('status');
const iconsEl = document.getElementById('icons');
const hostEl = document.getElementById('screen-host');

/** @param {string} message */
function log(message) {
  const line = document.createElement('div');
  line.textContent = message;
  logEl.append(line);
  logEl.scrollTop = logEl.scrollHeight;
}

/** @param {string} message */
function status(message) {
  statusEl.textContent = message;
}

// ---------------------------------------------------------------- textures

/**
 * Draw a texture of the given size.
 * @param {number} width
 * @param {number} height
 * @param {(x: number, y: number) => [number, number, number, number] | null} paint
 * @returns {Promise<Uint8Array>} PNG bytes
 */
async function makeTexture(width, height, paint) {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const colour = paint(x, y);
      const index = (y * width + x) * 4;
      if (!colour) continue;
      image.data[index] = colour[0];
      image.data[index + 1] = colour[1];
      image.data[index + 2] = colour[2];
      image.data[index + 3] = colour[3];
    }
  }
  ctx.putImageData(image, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

/** 16×16 convenience wrapper. */
const makeItemTexture = (paint) => makeTexture(16, 16, paint);

/** Deterministic pseudo-random in [0,1), so the demo looks the same every load. */
function noise(x, y, seed = 0) {
  let h = x * 374761393 + y * 668265263 + seed * 2147483647;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Draw a vanilla-looking container background from a screen definition.
 *
 * The well positions come from the preset itself, so the painting can never drift
 * from the slots the UI actually renders — which is exactly the bug a hand-drawn
 * background would reintroduce.
 */
async function guiTexture(definition) {
  const [width, height] = definition.size ?? [176, 166];
  /** 0 = panel, 1 = slot border, 2 = slot fill */
  const mask = new Uint8Array(width * height);
  for (const slot of definition.slots) {
    for (let dy = 0; dy < 16; dy++) {
      for (let dx = 0; dx < 16; dx++) {
        const x = slot.x + dx;
        const y = slot.y + dy;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const edge = dx === 0 || dy === 0;
        mask[y * width + x] = edge ? 1 : 2;
      }
    }
  }
  return makeTexture(width, height, (x, y) => {
    const value = mask[y * width + x];
    if (value === 1) return [55, 55, 55, 255];
    if (value === 2) return [139, 139, 139, 255];
    if (x === 0 || y === 0) return [255, 255, 255, 255];
    if (x === width - 1 || y === height - 1) return [55, 55, 55, 255];
    return [198, 198, 198, 255];
  });
}

/**
 * Diagnostics worth showing.
 *
 * Model resolution legitimately probes several paths per item (`items/`,
 * `models/item/`, `blockstates/`, `block/*_inventory`, …) and most of them miss
 * by design. Logging every miss would bury the two or three that matter.
 */
function logDiagnostic(diagnostic) {
  if (diagnostic.code === 'pack/not-found') return;
  log(`${diagnostic.source}: ${diagnostic.code} ${diagnostic.message}`);
}

/** A stone-ish texture: grey with speckles. */
const stoneTexture = () =>
  makeItemTexture((x, y) => {
    const n = noise(x, y, 1);
    const base = 118 + Math.floor(n * 36);
    return [base, base, base + 4, 255];
  });

/** A grass-top texture: mottled green. */
const grassTopTexture = () =>
  makeItemTexture((x, y) => {
    const n = noise(x, y, 7);
    const g = 130 + Math.floor(n * 70);
    return [70 + Math.floor(n * 30), g, 60, 255];
  });

/** An ingot-like sprite with a transparent border and a highlight. */
const ingotTexture = () =>
  makeItemTexture((x, y) => {
    if (x < 3 || x > 12 || y < 5 || y > 11) return null;
    const edge = x === 3 || x === 12 || y === 5 || y === 11;
    return edge ? [150, 120, 40, 255] : [250, 214, 78, 255];
  });

/** A gem-like sprite. */
const gemTexture = () =>
  makeItemTexture((x, y) => {
    const dx = Math.abs(x - 7.5);
    const dy = Math.abs(y - 7.5);
    if (dx + dy > 6.4) return null;
    const n = noise(x, y, 3) * 40;
    return [60 + n, 200 + n, 210, 255];
  });

/**
 * A 64×64 "entity atlas" texture for the chest overlay.
 *
 * The chest model from `@itemframe/entity-models` samples UVs across this sheet,
 * so it needs to be 64×64 rather than the 16×16 used for item sprites. It is
 * still generated here — nothing is downloaded.
 */
const chestTexture = () =>
  makeTexture(64, 64, (x, y) => {
    const plank = Math.floor(y / 8);
    const seam = y % 8 === 0;
    const grain = noise(x, y, 11) * 18;
    const base = 92 + (plank % 2) * 10 + grain;
    if (seam) return [base * 0.55, base * 0.4, base * 0.28, 255];
    return [base + 22, base * 0.72, base * 0.42, 255];
  });

// -------------------------------------------------------------------- pack

/** Build the in-memory pack. */
async function buildPack() {
  const stone = await stoneTexture();
  const grass = await grassTopTexture();
  const ingot = await ingotTexture();
  const gem = await gemTexture();
  const chest = await chestTexture();
  const inventoryGui = await guiTexture(playerInventoryScreen());
  const craftingGui = await guiTexture(craftingTableScreen());

  const cubeFaces = (texture) => ({
    down: { uv: [0, 0, 16, 16], texture },
    up: { uv: [0, 0, 16, 16], texture },
    north: { uv: [0, 0, 16, 16], texture },
    south: { uv: [0, 0, 16, 16], texture },
    west: { uv: [0, 0, 16, 16], texture },
    east: { uv: [0, 0, 16, 16], texture },
  });

  /** @type {Record<string, string | Uint8Array>} */
  const files = {
    'pack.json': JSON.stringify({ schema: 1, name: 'playground (generated)', minecraft: 'demo' }),

    // Textures
    'assets/playground/textures/block/stone.png': stone,
    'assets/playground/textures/block/grass_top.png': grass,
    'assets/playground/textures/item/ingot.png': ingot,
    'assets/playground/textures/item/gem.png': gem,
    // The chest is not drawn by this pack: `@itemframe/entity-models` supplies the
    // geometry, and this 64×64 sheet is what its UVs sample.
    'assets/minecraft/textures/entity/chest/normal.png': chest,
    // Container backgrounds, painted from the preset definitions themselves.
    'assets/minecraft/textures/gui/container/inventory.png': inventoryGui,
    'assets/minecraft/textures/gui/container/crafting_table.png': craftingGui,

    // A cube built from two elements: a stone body and a grass top cap.
    'assets/playground/models/block/grass_block.json': JSON.stringify({
      textures: {
        stone: 'playground:block/stone',
        top: 'playground:block/grass_top',
      },
      elements: [
        { from: [0, 0, 0], to: [16, 16, 16], faces: cubeFaces('#stone') },
        { from: [0, 15.9, 0], to: [16, 16, 16], faces: { up: { uv: [0, 0, 16, 16], texture: '#top' } } },
      ],
    }),

    // Flat sprites, declared the modern way (`assets/<ns>/items/`).
    'assets/playground/items/ingot.json': JSON.stringify({
      model: { type: 'minecraft:model', model: 'playground:item/ingot' },
    }),
    'assets/playground/models/item/ingot.json': JSON.stringify({
      parent: 'minecraft:builtin/generated',
      textures: { layer0: 'playground:item/ingot' },
    }),
    'assets/playground/items/gem.json': JSON.stringify({
      model: { type: 'minecraft:model', model: 'playground:item/gem' },
    }),
    'assets/playground/models/item/gem.json': JSON.stringify({
      parent: 'minecraft:builtin/generated',
      textures: { layer0: 'playground:item/gem' },
    }),

    // Block items: no item model, so the resolver falls back to the block model.
    'assets/playground/models/item/grass_block.json': JSON.stringify({
      parent: 'playground:block/grass_block',
      display: { gui: { rotation: [30, 225, 0], scale: [0.625, 0.625, 0.625] } },
    }),

    // Names
    'assets/playground/lang/en_us.json': JSON.stringify({
      'item.playground.ingot': 'Mystery Ingot',
      'item.playground.gem': 'Mystery Gem',
      'block.playground.grass_block': 'Generated Grass Block',
      'item.playground.grass_block': 'Generated Grass Block',
    }),
  };

  return files;
}

// --------------------------------------------------------------------- app

let app = null;
let mode = 'canvas';
const icons = [];
let screen = null;

async function boot() {
  status('Generating textures...');
  const files = await buildPack();
  log(`Generated pack with ${Object.keys(files).length} files`);

  app = await createItemFrame({
    // The overlay is a *fallback* layer, so it must come first (lowest priority).
    // It provides the chest geometry; this pack provides the texture.
    packs: [createEntityModelOverlay(), { type: 'memory', files, name: 'playground' }],
    renderer: mode,
    locale: 'en_us',
    onDiagnostic: logDiagnostic,
  });

  log(`Loaded ${app.screenIds().length} screens, ${app.locale.keys().length} translations`);
  status('');
  renderIcons();
}

function renderIcons() {
  iconsEl.replaceChildren();
  for (const icon of icons) icon.dispose();
  icons.length = 0;

  const stacks = [
    'playground:ingot',
    'playground:gem',
    'playground:grass_block',
    // Not in this pack: the geometry comes from `@itemframe/entity-models`.
    'minecraft:chest',
  ];

  for (const id of stacks) {
    const cell = document.createElement('div');
    cell.className = 'icon-cell';
    const icon = app.createIcon({ id }, { size: 32 });
    cell.append(icon.el);
    cell.title = id;
    iconsEl.append(cell);
    icons.push(icon);
  }
}

function setMode(next) {
  mode = next;
  for (const icon of icons) {
    if (typeof icon.setBackend === 'function') icon.setBackend(next);
  }
  document.getElementById('mode-canvas').setAttribute('aria-pressed', String(next === 'canvas'));
  document.getElementById('mode-css3d').setAttribute('aria-pressed', String(next === 'css3d'));
}

document.getElementById('mode-canvas').addEventListener('click', () => setMode('canvas'));
document.getElementById('mode-css3d').addEventListener('click', () => setMode('css3d'));
document.getElementById('mode-compare').addEventListener('click', () => {
  // Rebuild the row with one canvas icon and one CSS 3D icon per stack.
  iconsEl.replaceChildren();
  for (const icon of icons) icon.dispose();
  icons.length = 0;
  setMode('canvas');
  for (const id of ['playground:grass_block', 'playground:ingot']) {
    for (const backend of ['canvas', 'css3d']) {
      const cell = document.createElement('div');
      cell.className = 'icon-cell';
      const icon = app.createIcon({ id }, { size: 32 });
      icon.setBackend(backend);
      cell.append(icon.el);
      cell.title = `${id} (${backend})`;
      iconsEl.append(cell);
      icons.push(icon);
    }
  }
});

function openScreen(id) {
  closeScreen();
  screen = app.openScreen(id, {
    onInteraction: (detail) => log(`interaction: ${detail.kind}${detail.slotId ? ` @ ${detail.slotId}` : ''}`),
  });

  const inventory = screen.inventory;
  inventory.set('main.0', ['playground:ingot', 12]);
  inventory.set('main.1', ['playground:gem', 4]);
  inventory.set('main.2', ['playground:grass_block', 64]);
  inventory.set('hotbar.0', 'playground:ingot');
  if (id === 'minecraft:crafting_table') {
    inventory.set('craft.0', ['playground:ingot', 2]);
    inventory.set('craft.1', ['playground:gem', 2]);
  }

  hostEl.append(screen.el);
  screen.fit(hostEl, 3);
  status(`Opened ${id} with ${inventory.slotIds.length} slots`);
}

function closeScreen() {
  if (!screen) return;
  screen.dispose();
  screen = null;
  hostEl.replaceChildren();
  status('Closed');
}

document.getElementById('open-inventory').addEventListener('click', () => openScreen('minecraft:inventory'));
document.getElementById('open-crafting').addEventListener('click', () => openScreen('minecraft:crafting_table'));
document.getElementById('close-screen').addEventListener('click', closeScreen);

window.addEventListener('beforeunload', () => app?.dispose());
window.addEventListener('resize', () => {
  if (screen) screen.fit(hostEl, 3);
});

boot().catch((error) => {
  status(`Failed: ${error.message}`);
  log(String(error.stack ?? error));
});
