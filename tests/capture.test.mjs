import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScreenCapture } from '../desktop/capture.mjs';
import { createCaptureSelector } from '../desktop/capture-selector.mjs';
import { terminalDraftText, terminalPathText } from '../ui/terminal-input.mjs';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=',
  'base64',
);

async function profile(t) {
  const path = await mkdtemp(join(tmpdir(), 'flyade-capture-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

const displays = [
  { id: 7, bounds: { x: 0, y: 0, width: 1600, height: 900 }, scaleFactor: 1 },
  { id: 12, bounds: { x: -1000, y: 60, width: 1000, height: 750 }, scaleFactor: 2 },
];

function desktop(options = {}) {
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: 2000, height: 1500 }),
    toPNG: () => png,
  };
  const service = createScreenCapture({
    platform: 'linux',
    copyImage: async () => {},
    desktopCapturer: {
      getSources: async request => {
        assert.deepEqual(request, { types: ['screen'], thumbnailSize: { width: 2000, height: 1500 } });
        return [{ display_id: '7', thumbnail: image }, { display_id: '12', thumbnail: image }];
      },
    },
    screen: {
      getAllDisplays: () => displays,
      getCursorScreenPoint: () => ({ x: -400, y: 100 }),
      getDisplayNearestPoint: () => displays[1],
    },
    nativeImage: { createFromBuffer: () => image },
    selectRegion: async ({ display, width, height }) => {
      assert.deepEqual(display, displays[1].bounds);
      assert.deepEqual([width, height], [2000, 1500]);
      return `data:image/png;base64,${png.toString('base64')}`;
    },
    ...options,
  });
  return { service, image };
}

test('captures the display under the cursor and saves the selector’s PNG privately', async t => {
  const dataPath = await profile(t);
  const copied = [];
  const { service } = desktop({ copyImage: async bytes => copied.push(bytes) });
  const file = await service(dataPath);
  assert.equal(dirname(file), join(dataPath, 'captures'));
  assert.match(basename(file), /^FlyADE-Screenshot-\d{13}\.png$/);
  if (process.platform !== 'win32') {
    assert.equal((await stat(dirname(file))).mode & 0o777, 0o700);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
  assert.deepEqual(await readFile(file), png);
  assert.deepEqual(copied, [png]);
  assert.notEqual(await service(dataPath), file);
});

test('timestamp collisions keep existing screenshots intact', async t => {
  const dataPath = await profile(t);
  const root = join(dataPath, 'captures');
  await mkdir(root);
  const stamp = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => stamp);
  const occupied = join(root, `FlyADE-Screenshot-${stamp}.png`);
  await writeFile(occupied, 'previous image');
  const next = await desktop().service(dataPath);
  assert.equal(next, join(root, `FlyADE-Screenshot-${stamp + 1}.png`));
  assert.equal(await readFile(occupied, 'utf8'), 'previous image');
  assert.deepEqual(await readFile(next), png);
});

test('cancellation, abort and overlapping selectors leave no capture behind', async t => {
  const dataPath = await profile(t);
  const { promise, resolve } = Promise.withResolvers();
  const controller = new AbortController();
  const { service } = desktop({
    selectRegion: async ({ signal }) => {
      resolve();
      await new Promise(done => signal.addEventListener('abort', done, { once: true }));
      return null;
    },
  });
  const pending = service(dataPath, { signal: controller.signal });
  await promise;
  await assert.rejects(service(dataPath), /正在截图/);
  controller.abort();
  assert.equal(await pending, null);
  assert.deepEqual(await readdir(dataPath), []);
  assert.equal(await desktop({ selectRegion: async () => null }).service(dataPath), null);
  assert.deepEqual(await readdir(dataPath), []);
});

test('late ready and closing during show never use a destroyed selector', async () => {
  const bounds = { x: 0, y: 0, width: 900, height: 700 };
  let selector;
  class Selector extends EventEmitter {
    constructor() {
      super();
      selector = this;
      const ipc = new EventEmitter();
      ipc.handle = (...args) => ipc.on(...args);
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, { ipc, mainFrame: {}, isDestroyed: () => this.isDestroyed(), setWindowOpenHandler() {} });
    }
    setMenu() {}
    async loadFile() {}
    isDestroyed() { return Boolean(this.destroyed); }
    destroy() { this.destroyed = true; this.emit('closed'); }
    setAlwaysOnTop() { this.assertAlive(); }
    show() { this.assertAlive(); this.destroy(); }
    setFullScreen() { this.assertAlive(); }
    moveTop() { this.assertAlive(); }
    assertAlive() { if (this.isDestroyed()) throw new Error('Object has been destroyed'); }
  }
  const choose = createCaptureSelector({ BrowserWindow: Selector, screen: {
    getCursorScreenPoint: () => ({ x: 12, y: 12 }), getDisplayNearestPoint: () => ({ workArea: bounds }),
  } });
  for (const cancelledBeforeReady of [true, false]) {
    const controller = new AbortController();
    const pending = choose({ display: bounds, width: 900, height: 700, signal: controller.signal });
    const contents = selector.webContents;
    const event = { sender: contents, senderFrame: contents.mainFrame };
    if (cancelledBeforeReady) controller.abort();
    assert.doesNotThrow(() => contents.ipc.emit('capture:ready', event));
    assert.equal(await pending, null);
  }
});

test('an unidentified Linux portal source uses a preview instead of incorrect display bounds', async t => {
  const dataPath = await profile(t);
  const { image } = desktop();
  let selected;
  const { service } = desktop({
    desktopCapturer: { getSources: async () => [{ display_id: '', thumbnail: image }] },
    selectRegion: async state => { selected = state; return null; },
  });
  assert.equal(await service(dataPath), null);
  assert.equal(selected.display, null);
  assert.equal(selected.width, 2000);
});

test('invalid PNG exports fail before writing and capture permission failures are surfaced', async t => {
  const dataPath = await profile(t);
  await assert.rejects(desktop({ selectRegion: async () => 'not-a-png' })
    .service(dataPath), /有效的截图文件/);
  await assert.rejects(desktop({
    platform: 'darwin', desktopCapturer: { getSources: async () => [] },
  }).service(dataPath), /屏幕录制权限/);
  assert.deepEqual(await readdir(dataPath), []);
});

test('POSIX terminal file drops round-trip special paths without emitting terminal controls', {
  skip: process.platform === 'win32',
}, () => {
  const paths = [
    '/tmp/a directory',
    "/tmp/含 'quotes' and \\backslash.png",
    '/tmp/new\nline-tab\t-carriage\r.png',
    '/tmp/escape\x1b[201~ end\x07\u0085',
    '/tmp/`not a command`$(still a filename);',
  ];
  const text = terminalPathText(paths);
  assert.doesNotMatch(text, /[\x00-\x1f\x7f-\x9f]/u);
  const result = execFileSync('/bin/bash', ['-c', `printf '%s\\0' ${text}`], { encoding: 'utf8' });
  assert.deepEqual(result.split('\0').slice(0, -1), paths);
});

test('terminal draft keeps line breaks only with bracketed paste and strips terminal escapes', () => {
  const draft = 'Plan\r\n\tstep\n\x1b[201~';
  assert.equal(terminalDraftText(draft, true), 'Plan\r\n\tstep\n[201~');
  assert.equal(terminalDraftText(draft, false), 'Plan  step [201~');
});

test('Windows uses FlyEnv’s native add-on to capture the primary desktop', async t => {
  const dataPath = await profile(t);
  let handle;
  const { service } = desktop({
    platform: 'win32',
    screen: {
      getAllDisplays: () => displays,
      getCursorScreenPoint: () => ({ x: 90, y: 100 }),
      getDisplayNearestPoint: () => displays[0],
      getPrimaryDisplay: () => displays[0],
    },
    windowManager: {
      getDesktopWindowID: () => 114,
      captureWindow: id => { handle = id; return png.toString('base64'); },
    },
    desktopCapturer: { getSources: async () => assert.fail('native capture should take precedence') },
    selectRegion: async ({ display }) => {
      assert.deepEqual(display, displays[0].bounds);
      return png.toString('base64');
    },
  });
  assert.ok(await service(dataPath));
  assert.equal(handle, 114);
});

test('window capture uses the bounds and image of the window found by the native hit test', async t => {
  const dataPath = await profile(t);
  const options = {
    platform: 'darwin',
    windowManager: {
      getWindowAtPoint: (x, y, selector) => {
        if (selector === 0) return { id: 0 };
        assert.deepEqual([x, y, selector], [-850, 100, 17]);
        return { id: 51, getName: () => 'Example Window', getBounds: () => ({ x: -900, y: 80, width: 200, height: 320 }) };
      },
      captureWindow: id => { assert.equal(id, 51); return png.toString('base64'); },
    },
  };
  const { service } = desktop({ ...options, selectRegion: async ({ getWindowAtPoint, getWindow }) => {
    assert.equal(getWindow(51), null);
    const hit = getWindowAtPoint({ x: -850, y: 100 }, 'window:17:0');
    assert.deepEqual(hit, { id: 51, name: 'Example Window', region: { x: 200, y: 40, width: 400, height: 640 } });
    assert.equal(getWindow(101), null);
    return getWindow(hit.id);
  } });
  assert.ok(await service(dataPath));
});

test('window selection saves the hover frame captured before opening the selector', async t => {
  const dataPath = await profile(t);
  const { image } = desktop();
  const hoverFrame = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQPmIEAAInARqX+ILTAAAAAElFTkSuQmCC',
    'base64',
  );
  let hovered = true;
  const { service } = desktop({
    platform: 'win32',
    screen: {
      getAllDisplays: () => displays,
      getCursorScreenPoint: () => ({ x: -400, y: 100 }),
      getDisplayNearestPoint: () => displays[1],
      getPrimaryDisplay: () => displays[0],
      dipToScreenPoint: point => ({ x: point.x * 2, y: point.y * 2 }),
    },
    windowManager: {
      getWindowAtPoint: (x, y) => x === -800 && y === 200 ? {
        id: 51, getBounds: () => ({ x: -500, y: 80, width: 200, height: 320 }),
      } : { id: 0 },
      captureWindow: () => (hovered ? hoverFrame : png).toString('base64'),
    },
    nativeImage: { createFromBuffer: buffer => ({ ...image, toPNG: () => buffer }) },
    selectRegion: async ({ getWindowAtPoint, getWindow }) => {
      hovered = false;
      const hit = getWindowAtPoint({ x: -400, y: 100 }, 'window:17:0');
      return getWindow(hit.id);
    },
  });
  const file = await service(dataPath);
  assert.deepEqual(await readFile(file), hoverFrame);
});
