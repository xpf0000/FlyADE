import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

async function controller(options) {
  const capture = await import('../desktop/capture-controller.mjs');
  return capture.createCaptureController(options);
}

test('capture hides the visible workbench before taking a snapshot and restores it on cancellation', async () => {
  let visible = true;
  const window = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => false,
    isFocused: () => true,
    hide: () => { visible = false; },
    show: () => { visible = true; },
  };
  const app = await controller({
    captureScreen: async (_path, options) => {
      assert.equal(visible, false);
      assert.equal(options.mode, undefined);
      return null;
    },
    getUserDataPath: () => '/unused',
    getWindow: () => window,
  });
  assert.equal(await app.run({ hideWindow: true }), null);
  assert.equal(visible, true);
});

test('an unavailable global shortcut preserves the existing capture shortcut', async () => {
  const bindings = new Map();
  let fired = 0;
  const app = await controller({
    globalShortcut: {
      register: (key, callback) => {
        if (key === 'Alt+Shift+X') return false;
        bindings.set(key, callback);
        return true;
      },
      unregister: key => bindings.delete(key),
    },
    getLanguage: () => 'en',
    onShortcut: () => { fired++; },
  });
  assert.equal(app.setShortcut('Option + Shift + S'), 'Alt+Shift+S');
  assert.throws(() => app.setShortcut('Alt+Shift+X'), /unavailable/);
  await bindings.get('Alt+Shift+S')();
  assert.equal(fired, 1);
  assert.equal(app.setShortcut(''), '');
  assert.equal(bindings.size, 0);
});

test('cleanup removes generated screenshot files and preserves unrelated files and symlinks', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'flycode-capture-clean-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const root = join(profile, 'captures');
  const generated = join(root, 'selection-Ab3Xy9');
  const extra = join(root, 'selection-Ab3Xy8');
  const outside = join(profile, 'saved');
  await Promise.all([mkdir(generated, { recursive: true }), mkdir(extra, { recursive: true }), mkdir(outside)]);
  await Promise.all([
    writeFile(join(generated, 'Screenshot.png'), 'capture'),
    writeFile(join(extra, 'Screenshot.png'), 'capture'),
    writeFile(join(extra, 'notes.txt'), 'other'),
    writeFile(join(outside, 'Screenshot.png'), 'Save As'),
    writeFile(join(root, 'copied.png'), 'copied in'),
    symlink(outside, join(root, 'selection-Ab3Xy7'), process.platform === 'win32' ? 'junction' : 'dir'),
  ]);
  const app = await controller({ getUserDataPath: () => profile });
  assert.deepEqual(await app.clearFolder(), { removed: 2 });
  assert.deepEqual((await readdir(root)).sort(), ['copied.png', 'selection-Ab3Xy7', 'selection-Ab3Xy8']);
  assert.deepEqual(await readdir(extra), ['notes.txt']);
  assert.deepEqual(await readdir(outside), ['Screenshot.png']);
});
