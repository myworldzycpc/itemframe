/**
 * Application-level integration tests.
 *
 * Everything here goes through `createItemFrame`, which is the surface a host
 * actually uses: pack inputs, locale, model resolution, the renderer, the screen
 * registry and the inventory. The DOM is provided by the UI package's test shim,
 * so the whole assembly runs in Node.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { installDom, type FakeDocument } from '../../ui/test/dom-shim.ts';
import { createItemFrame, type ItemFrameApp } from '../src/index.ts';
import { encodePng } from '@itemframe/render';

let dom: FakeDocument;
let restore: () => void;

before(() => {
  const installed = installDom();
  dom = installed.document;
  restore = installed.restore;
});

after(() => restore());

/** A 16×16 RGBA image, encoded to PNG at test time (no committed assets). */
async function texture(rgba: [number, number, number, number]): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  return encodePng({ width: 16, height: 16, data });
}

/** Build the in-memory pack used by the app tests. */
async function makePack(): Promise<Record<string, string | Uint8Array>> {
  const png = await texture([200, 60, 60, 255]);
  const face = { uv: [0, 0, 16, 16], texture: '#all' };
  return {
    'pack.json': JSON.stringify({ schema: 1, name: 'app-fixture' }),
    'assets/test/textures/block/cube.png': png,
    'assets/test/models/block/cube.json': JSON.stringify({
      textures: { all: 'test:block/cube' },
      elements: [
        {
          from: [0, 0, 0],
          to: [16, 16, 16],
          faces: { down: face, up: face, north: face, south: face, west: face, east: face },
        },
      ],
    }),
    'assets/test/models/item/cube.json': JSON.stringify({ parent: 'test:block/cube' }),
    'assets/test/lang/en_us.json': JSON.stringify({
      'block.test.cube': 'Test Cube',
      'item.test.cube': 'Test Cube',
    }),
  };
}

/** Create an app over the fixture pack. */
async function makeApp(): Promise<ItemFrameApp> {
  return createItemFrame({
    packs: [{ type: 'memory', files: await makePack(), name: 'fixture' }],
    locale: 'en_us',
    recipes: false,
    // The CSS 3D backend builds DOM nodes, which the test shim provides. The
    // Canvas backend would need a 2D rasteriser, and that path is covered by the
    // software-surface tests instead.
    renderer: 'css3d',
  });
}

describe('createItemFrame', () => {
  it('assembles the library from a memory pack', async () => {
    const app = await makeApp();
    try {
      assert.ok(app.reader, 'reader');
      assert.ok(app.models, 'models');
      assert.ok(app.renderer, 'renderer');
      assert.ok(app.locale, 'locale');
      assert.equal(app.locale.itemName('test:cube'), 'Test Cube');
      assert.ok(app.screenIds().length >= 10, 'built-in screens are registered');
      assert.ok(app.screenIds().includes('minecraft:inventory'));
      assert.ok(app.screenIds().includes('minecraft:crafting_table'));
      assert.ok(app.screenIds().includes('minecraft:furnace'));
    } finally {
      app.dispose();
    }
  });

  it('rejects an empty pack list', async () => {
    await assert.rejects(
      () => createItemFrame({ packs: [] }),
      /at least one pack/,
    );
  });

  it('returns null for an unknown item instead of throwing', async () => {
    const app = await makeApp();
    try {
      const stack = app.createStack('test:does_not_exist');
      assert.ok(stack);
      assert.equal(stack!.id, 'test:does_not_exist');
      // The pack has no model or sprite for it, so resolution yields null.
      const ir = await app.models.bakeItem(stack!);
      assert.equal(ir, null);
      assert.equal(app.createStack('not a valid id!'), null);
    } finally {
      app.dispose();
    }
  });

  it('lets the host supply stack sizes that the pack cannot carry', async () => {
    const app = await createItemFrame({
      packs: [{ type: 'memory', files: await makePack(), name: 'fixture' }],
      locale: 'en_us',
      recipes: false,
      renderer: 'css3d',
      // Bare ids, as tables in the wild are written.
      stackLimits: { diamond_sword: 1, snowball: 16 },
    });
    try {
      assert.equal(app.limits.forId('minecraft:diamond_sword'), 1);
      assert.equal(app.limits.forId('minecraft:snowball'), 16);
      assert.equal(app.limits.forId('minecraft:stone'), 64);
    } finally {
      app.dispose();
    }
  });
  it('creates an icon element for a stack', async () => {
    const app = await makeApp();
    try {
      const icon = app.createIcon({ id: 'test:cube' }, { size: 24 });
      assert.ok(icon.el);
      assert.equal(typeof icon.setStack, 'function');
      icon.setStack({ id: 'test:cube', count: 2 });
      icon.dispose();
    } finally {
      app.dispose();
    }
  });
});

describe('openScreen', () => {
  it('builds the player inventory with every vanilla slot', async () => {
    const app = await makeApp();
    try {
      const screen = app.openScreen('minecraft:inventory');
      assert.equal(screen.id, 'minecraft:inventory');
      // 4 armour + 4 crafting + 1 result + 1 offhand + 27 main + 9 hotbar
      assert.equal(screen.inventory.slotIds.length, 46);
      assert.ok(screen.view.slotElements.has('craft.result'));
      assert.ok(screen.view.slotElements.has('offhand'));

      screen.inventory.set('main.0', ['test:cube', 7]);
      assert.equal(screen.inventory.get('main.0')?.count, 7);

      const changes: string[] = [];
      const sub = screen.on('slot:change', ({ slotId }) => changes.push(slotId));
      screen.inventory.set('main.1', 'test:cube');
      assert.deepEqual(changes, ['main.1']);
      sub.dispose();

      screen.dispose();
    } finally {
      app.dispose();
    }
  });

  it('opens a crafting table with a virtual result slot', async () => {
    const app = await makeApp();
    try {
      const screen = app.openScreen('minecraft:crafting_table');
      assert.equal(screen.inventory.slotIds.length, 46);
      // The result slot is computed, not stored: writing to it is an error
      // rather than a silent no-op, so a host cannot corrupt the recipe state.
      assert.throws(() => screen.inventory.set('craft.result', 'test:cube'), /result slot|read-only/);
      assert.equal(screen.inventory.get('craft.result'), null);
      screen.dispose();
    } finally {
      app.dispose();
    }
  });

  it('shares an inventory between screens when one is supplied', async () => {
    const app = await makeApp();
    try {
      const first = app.openScreen('minecraft:inventory');
      first.inventory.set('main.3', ['test:cube', 5]);

      // A second screen over the same inventory: stacks are referenced, not
      // copied, so both screens always see the same state.
      const second = app.openScreen('minecraft:inventory', { inventory: first.inventory });
      assert.equal(second.inventory, first.inventory);
      assert.equal(second.inventory.get('main.3')?.count, 5);

      second.dispose();
      first.dispose();
    } finally {
      app.dispose();
    }
  });

  it('refuses an inventory that lacks the screen slots', async () => {
    const app = await makeApp();
    try {
      const inventory = app.openScreen('minecraft:inventory').inventory;
      // The player inventory has a 2x2 grid; a crafting table needs 3x3.
      assert.throws(
        () => app.openScreen('minecraft:crafting_table', { inventory }),
        /missing .* slot/,
      );
    } finally {
      app.dispose();
    }
  });

  it('throws for an unregistered screen', async () => {
    const app = await makeApp();
    try {
      assert.throws(() => app.openScreen('test:missing'), /not registered/);
    } finally {
      app.dispose();
    }
  });

  it('accepts a custom screen definition', async () => {
    const app = await makeApp();
    try {
      app.registerScreen({
        id: 'test:machine',
        title: 'Test Machine',
        size: [176, 166],
        slots: [
          { id: 'machine.input', x: 56, y: 17 },
          { id: 'machine.output', x: 116, y: 31, role: 'result', readOnly: true },
        ],
      });
      const screen = app.openScreen('test:machine');
      assert.equal(screen.inventory.slotIds.length, 2);
      assert.equal(screen.view.slotElements.size, 2);
      screen.dispose();
    } finally {
      app.dispose();
    }
  });
});

describe('disposal', () => {
  it('disposes opened screens with the app', async () => {
    const app = await makeApp();
    const screen = app.openScreen('minecraft:inventory');

    // A sibling element proves that only the screen was removed, not the body.
    const marker = dom.createElement('div');
    marker.className = 'marker';
    dom.body.append(screen.el as never, marker);

    const screensBefore = dom.body.querySelectorAll('.if-screen').length;
    assert.equal(screensBefore, 1);

    app.dispose();

    assert.equal(dom.body.querySelectorAll('.if-screen').length, 0);
    assert.equal(marker.isConnected, true);
  });
});
