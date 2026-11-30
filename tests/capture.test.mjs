import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScreenCapture } from '../desktop/capture.mjs';
import { terminalDraftText, terminalPathText } from '../ui/terminal-input.mjs';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=',
  'base64',
);

async function profile(t) {
  const path = await mkdtemp(join(tmpdir(), 'flycode-capture-'));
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
  const { service } = desktop();
  const file = await service(dataPath);
  assert.equal(dirname(dirname(file)), join(dataPath, 'captures'));
  assert.equal((await stat(dirname(file))).mode & 0o777, 0o700);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await readFile(file), png);
  assert.notEqual(await service(dataPath), file);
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

test('terminal file drops round-trip special paths without emitting terminal controls', () => {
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

test('window capture uses the add-on only with IDs shown in the selector', async t => {
  const dataPath = await profile(t);
  const options = {
    platform: 'darwin',
    windowManager: {
      getWindows: () => [{ id: 51, getName: () => 'Example Window', getBounds: () => ({ x: -900, y: 80, width: 200, height: 320 }) }],
      captureWindow: id => { assert.equal(id, 51); return png.toString('base64'); },
    },
  };
  const { service } = desktop({ ...options, selectRegion: async ({ windows, getWindow }) => {
    assert.equal(windows[0].name, 'Example Window');
    assert.deepEqual(windows[0].region, { x: 200, y: 40, width: 400, height: 640 });
    assert.equal(getWindow(101), null);
    return getWindow(windows[0].id);
  } });
  assert.ok(await service(dataPath));
});

test('window-only mode falls back to Electron window sources without exposing the hidden workbench', async t => {
  const dataPath = await profile(t);
  const { image } = desktop();
  const { service } = desktop({
    platform: 'linux',
    desktopCapturer: { getSources: async ({ types }) => {
      assert.deepEqual(types, ['window']);
      return [
        { id: 'window:41:0', name: 'FlyCode', thumbnail: image },
        { id: 'window:42:0', name: 'Editor', thumbnail: image },
        { id: 'screen:43:0', name: 'Display', thumbnail: image },
      ];
    } },
    selectRegion: async ({ mode, choices, display, getWindow }) => {
      assert.equal(mode, 'window');
      assert.equal(display, null);
      assert.deepEqual(choices.map(item => item.name), ['Editor']);
      assert.equal(getWindow(41), null);
      assert.equal(getWindow(43), null);
      return getWindow(choices[0].id);
    },
  });
  const path = await service(dataPath, { mode: 'window', excludeWindowId: 'window:41:1' });
  assert.deepEqual(await readFile(path), png);
});
