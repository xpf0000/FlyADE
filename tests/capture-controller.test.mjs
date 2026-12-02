import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

async function controller(options) {
  const capture = await import('../desktop/capture-controller.mjs');
  return capture.createCaptureController(options);
}

test('capture leaves the workbench visible and does not reveal a file when cancelled', async () => {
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
      assert.equal(visible, true);
      assert.equal(options.excludeWindowId, undefined);
      return null;
    },
    getUserDataPath: () => '/unused',
    getWindow: () => window,
    shell: { showItemInFolder: () => assert.fail('Cancelled capture must not open the file manager') },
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

test('a successful capture restores focus and reports the saved file without opening the file manager', async () => {
  const calls = [];
  const window = {
    isDestroyed: () => false,
    isMinimized: () => true,
    isVisible: () => false,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    moveTop: () => calls.push('raise'),
    focus: () => calls.push('focus'),
  };
  const app = await controller({
    captureScreen: async (_path, { toTerminal }) => {
      assert.equal(toTerminal, false);
      assert.deepEqual(calls, []);
      return 'Screenshot.png';
    },
    getUserDataPath: () => '/unused',
    getWindow: () => window,
    shell: { showItemInFolder: path => calls.push(['reveal', path]) },
    onSaved: path => calls.push(['saved', path]),
  });
  assert.equal(await app.run({ toTerminal: false }), 'Screenshot.png');
  assert.deepEqual(calls, ['restore', 'show', 'raise', 'focus', ['saved', 'Screenshot.png']]);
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
    writeFile(join(root, 'FlyCode-Screenshot-1800000000000.png'), 'capture'),
    writeFile(join(generated, 'Screenshot.png'), 'capture'),
    writeFile(join(extra, 'Screenshot.png'), 'capture'),
    writeFile(join(extra, 'notes.txt'), 'other'),
    writeFile(join(outside, 'Screenshot.png'), 'Save As'),
    writeFile(join(root, 'copied.png'), 'copied in'),
    symlink(outside, join(root, 'selection-Ab3Xy7'), process.platform === 'win32' ? 'junction' : 'dir'),
  ]);
  const app = await controller({ getUserDataPath: () => profile });
  assert.deepEqual(await app.clearFolder(), { removed: 3 });
  assert.deepEqual((await readdir(root)).sort(), ['copied.png', 'selection-Ab3Xy7', 'selection-Ab3Xy8']);
  assert.deepEqual(await readdir(extra), ['notes.txt']);
  assert.deepEqual(await readdir(outside), ['Screenshot.png']);
});
