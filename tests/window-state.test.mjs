import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadWindowState } from '../desktop/window-state.mjs';

const workArea = { x: 0, y: 30, width: 1440, height: 870 };
const screen = { getDisplayMatching: () => ({ workArea }) };
const minimum = { minWidth: 760, minHeight: 600 };

test('window state restores on the current display after the previous display is removed', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flycode-window-state-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'window-state.json');
  await writeFile(path, JSON.stringify({ bounds: { x: -2100, y: -100, width: 1800, height: 480 }, maximized: true }));
  assert.deepEqual((await loadWindowState(path, screen, minimum)).get(), {
    bounds: { x: 0, y: 30, width: 1440, height: 600 }, maximized: true,
  });
});

test('closing flushes the latest normal bounds and preserves maximized state when minimized', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flycode-window-state-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'window-state.json');
  const state = await loadWindowState(path, screen, minimum);
  assert.equal(state.get(), null);
  const bounds = { x: 22, y: 61, width: 1024, height: 760 };
  const window = {
    isDestroyed: () => false, isMinimized: () => false, isFullScreen: () => false,
    isMaximized: () => true, getNormalBounds: () => bounds,
  };
  state.remember(window);
  state.remember({ ...window, isMinimized: () => true, getNormalBounds: () => ({ ...bounds, x: -1800 }) });
  await state.flush();
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { bounds, maximized: true });
});
