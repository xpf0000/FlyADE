import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';

const base = await mkdtemp(join(tmpdir(), 'flycode-capture-smoke-'));
const dataDir = join(base, 'Test Profile');
const projectDir = join(base, 'Capture Project');
const captureDir = join(dataDir, 'captures');
const inputLog = join(base, 'pty-input');
const reader = join(base, 'read-pty.cjs');
const saveCopy = join(projectDir, 'Selected Screenshot.png');
const executablePath = process.env.FLYCODE_TEST_EXECUTABLE;
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
let app;

async function prepareSelector(selector, windowPicker = false) {
  selector.setDefaultTimeout(15_000);
  selector.on('pageerror', error => console.error(error));
  await selector.waitForFunction(allowPicker => {
    const image = document.querySelector('img.screen-image');
    return (image?.complete && image.naturalWidth > 0) || (allowPicker && document.querySelector('.window-choices button'));
  }, windowPicker);
  return selector;
}

async function openSelector(button) {
  const [selector] = await Promise.all([
    app.waitForEvent('window', { timeout: 15_000 }),
    button.click(),
  ]);
  return prepareSelector(selector);
}

async function drag(page, startX, startY, endX, endY) {
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 8 });
  await page.mouse.up();
}

async function waitForTerminalInput(length) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const input = await readFile(inputLog, 'utf8');
    if (input.length >= length) return input;
    await delay(100);
  }
  assert.fail('The terminal did not receive the saved screenshot path.');
}

try {
  await Promise.all([mkdir(projectDir), mkdir(dataDir), writeFile(inputLog, ''), writeFile(reader, `
    const { appendFileSync } = require('node:fs');
    process.stdin.setRawMode(true);
    process.stdin.on('data', data => appendFileSync(process.argv[2], data));
    process.stdout.write('CAPTURE_PTY_READY\\n');
  `)]);
  app = await electron.launch({
    executablePath,
    args: executablePath ? [] : ['.'],
    env: {
      ...process.env,
      FLYCODE_DATA_DIR: dataDir,
      ZDOTDIR: base,
      SHELL: process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh',
    },
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => console.error(error));
  const suspension = await app.evaluate(({ globalShortcut }) => {
    globalShortcut.setSuspended(true);
    const paused = globalShortcut.isSuspended();
    globalShortcut.setSuspended(false);
    return { paused, resumed: !globalShortcut.isSuspended() };
  });
  assert.deepEqual(suspension, { paused: true, resumed: true });
  await app.evaluate(({ app, BrowserWindow, clipboard, desktopCapturer, dialog, nativeImage, screen }, { projectDir, saveCopy }) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [projectDir] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: saveCopy });
    dialog.showMessageBoxSync = () => 1;

    // All capture backends in this Electron process use fixtures before opening the selector.
    const [workbench] = BrowserWindow.getAllWindows();
    const windowId = 95237;
    const windowName = 'Capture Fixture Window';
    const width = 513;
    const height = 257;
    const windowColor = Buffer.from([32, 44, 205, 255]);
    const windowImage = nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, windowColor), { width, height });
    const windowBounds = () => {
      const { x, y } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
      return { x: x - 32, y: y + 100, width: 300, height: 160 };
    };
    globalThis.flycodeUseWindowFixture = false;
    globalThis.flycodeHasNativeFixture = false;
    globalThis.flycodeUseNativeFixture = true;
    if (['darwin', 'win32'].includes(process.platform)) {
      const { join } = process.getBuiltinModule('node:path');
      const require = process.getBuiltinModule('node:module').createRequire(join(app.getAppPath(), 'package.json'));
      let nativeModule;
      try { nativeModule = require.resolve('@xpf0000/node-window-manager'); }
      catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
      if (nativeModule) {
        globalThis.flycodeHasNativeFixture = true;
        const { windowManager } = require(nativeModule);
        windowManager.getDesktopWindowID = () => 0;
        windowManager.getWindows = () => globalThis.flycodeUseWindowFixture && globalThis.flycodeUseNativeFixture ? [{
          id: windowId, getName: () => windowName, getBounds: windowBounds,
        }] : [];
        windowManager.getWindowAtPoint = () => ({ id: windowId });
        windowManager.captureWindow = id => {
          if (id !== windowId) throw new Error('Unexpected native window capture');
          return windowImage.toPNG().toString('base64');
        };
      }
    }
    desktopCapturer.getSources = async ({ types }) => {
      if (globalThis.flycodeUseWindowFixture) {
        globalThis.flycodeVisibleDuringCapture = workbench.isVisible();
        if (types.includes('window')) return [{ id: `window:${windowId}:0`, name: windowName, thumbnail: windowImage }];
      }
      return screen.getAllDisplays().map(display => {
        const width = Math.round(display.bounds.width * display.scaleFactor);
        const height = Math.round(display.bounds.height * display.scaleFactor);
        const seam = Math.floor(width / 2) * 4;
        const blue = Buffer.from([204, 102, 25, 255]);
        const green = Buffer.from([76, 153, 25, 255]);
        const pixels = Buffer.alloc(width * height * 4);
        for (let row = 0; row < height; row++) {
          const offset = row * width * 4;
          pixels.fill(blue, offset, offset + seam);
          pixels.fill(green, offset + seam, offset + width * 4);
        }
        return {
          id: `screen:${display.id}:0`,
          name: 'Synthetic display',
          display_id: String(display.id),
          thumbnail: nativeImage.createFromBitmap(pixels, { width, height }),
        };
      });
    };
    globalThis.flycodeCaptureClipboardWrites = 0;
    for (const method of ['clear', 'write', 'writeBuffer', 'writeImage', 'writeText', 'writeHTML', 'writeRTF', 'writeBookmark', 'writeFindText']) {
      clipboard[method] = () => {
        globalThis.flycodeCaptureClipboardWrites++;
        throw new Error('Unexpected clipboard write');
      };
    }
  }, { projectDir, saveCopy });

  await page.getByRole('button', { name: '打开文件夹' }).click();
  await page.getByRole('heading', { name: 'Capture Project', exact: true }).waitFor();
  await page.getByRole('button', { name: '打开终端', exact: true }).first().click();
  await page.locator('.xterm-screen').waitFor();
  await page.evaluate(async command => {
    const { terminals: [terminal] } = await window.flycode.workspace();
    return window.flycode.write(terminal.id, command);
  }, `${quote(process.execPath)} ${quote(reader)} ${quote(inputLog)}\r`);
  const ready = async () => page.evaluate(async () => {
    const { terminals: [terminal] } = await window.flycode.workspace();
    const session = await window.flycode.attach(terminal.id);
    return session.chunks.map(chunk => chunk.data).join('').includes('CAPTURE_PTY_READY');
  });
  const until = Date.now() + 10000;
  while (!(await ready())) {
    if (Date.now() >= until) throw new Error('Capture fixture PTY did not start');
    await delay(100);
  }

  const button = page.getByRole('button', { name: '截图到终端' });
  const selector = await openSelector(button);
  const { width, height, scale } = await selector.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    scale: document.querySelector('img.screen-image').naturalWidth / innerWidth,
  }));
  const left = Math.floor(width * 0.33);
  const right = Math.floor(width * 0.67);
  const top = Math.floor(height * 0.26);
  const bottom = Math.floor(height * 0.56);
  await drag(selector, left, top, right, bottom);
  await selector.getByRole('toolbar', { name: '截图工具' }).getByRole('button', { name: '矩形', exact: true }).click();
  await drag(selector, left + 30, top + 40, left + 85, top + 85);
  await Promise.all([
    selector.waitForEvent('close', { timeout: 10_000 }),
    selector.keyboard.down('Enter'),
  ]);
  await page.getByText('截图路径已插入终端。', { exact: true }).waitFor();

  const folders = await readdir(captureDir);
  assert.equal(folders.length, 1);
  const png = join(captureDir, folders[0], 'Screenshot.png');
  const expectedInput = `${quote(png)} `;
  const input = await waitForTerminalInput(expectedInput.length);
  assert.equal(input, expectedInput, 'The PTY must receive only a quoted path and a space.');

  const result = await app.evaluate(({ nativeImage }, { png, scale }) => {
    const image = nativeImage.createFromPath(png);
    const { width, height } = image.getSize();
    const pixels = image.toBitmap();
    const pixel = (x, y) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
    const blue = [204, 102, 25, 255];
    let alteredPixels = 0;
    for (let y = Math.round(32 * scale); y < Math.round(48 * scale); y++) {
      for (let x = Math.round(35 * scale); x < Math.round(75 * scale); x++) {
        if (pixel(x, y).some((channel, index) => channel !== blue[index])) alteredPixels++;
      }
    }
    return { width, height, alteredPixels, left: pixel(4, 4), right: pixel(width - 5, 4) };
  }, { png, scale });
  assert.equal(result.width, Math.round((right - left) * scale));
  assert.equal(result.height, Math.round((bottom - top) * scale));
  assert.deepEqual(result.left, [204, 102, 25, 255]);
  assert.deepEqual(result.right, [76, 153, 25, 255]);
  assert.ok(result.alteredPixels > 30, 'The drawn rectangle must be composited in the saved PNG.');

  const save = await openSelector(button);
  await drag(save, 80, 80, 200, 200);
  await Promise.all([
    save.waitForEvent('close', { timeout: 10_000 }),
    save.getByRole('button', { name: '另存并发送到终端', exact: true }).click(),
  ]);
  const savedCopy = await readFile(saveCopy);
  assert.equal(savedCopy.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const sentPaths = `${input}${quote(saveCopy)} `;
  assert.equal(await waitForTerminalInput(sentPaths.length), sentPaths);

  const cancel = await openSelector(button);
  await drag(cancel, 80, 80, 200, 200);
  await cancel.getByRole('toolbar', { name: '截图工具' }).waitFor();
  await Promise.all([cancel.waitForEvent('close', { timeout: 10_000 }), cancel.keyboard.down('Escape')]);
  await page.waitForFunction(() => document.querySelector('.terminal-capture')?.disabled === false);
  assert.deepEqual(await readdir(captureDir), folders);
  assert.equal(await readFile(inputLog, 'utf8'), sentPaths);

  const nativeFixture = await app.evaluate(() => globalThis.flycodeHasNativeFixture);
  for (const useNative of nativeFixture ? [true, false] : [false]) {
    await app.evaluate((_electron, useNative) => {
      globalThis.flycodeUseWindowFixture = true;
      globalThis.flycodeUseNativeFixture = useNative;
      globalThis.flycodeVisibleDuringCapture = undefined;
    }, useNative);
    if (!useNative) await page.evaluate(() => window.flycode.updateSettings({ language: 'en' }));
    const selectorOpened = app.waitForEvent('window', { timeout: 15_000 });
    const wholeWindow = page.evaluate(async useNative => {
      const options = { mode: 'window', hideWindow: true };
      if (!useNative) return window.flycode.captureDesktop(options);
      const { terminals: [terminal] } = await window.flycode.workspace();
      return window.flycode.capture({ terminalId: terminal.id, ...options });
    }, useNative);
    const windowSelector = await prepareSelector(await selectorOpened, true);
    if (useNative) {
      await windowSelector.mouse.click(100, 150);
    } else {
      await windowSelector.getByRole('heading', { name: 'Choose a window to capture' }).waitFor();
      await windowSelector.getByRole('button', { name: 'Capture Fixture Window', exact: true }).click();
    }
    const windowToolbar = windowSelector.getByRole('toolbar', { name: useNative ? '截图工具' : 'Screenshot tools' });
    await windowToolbar.getByRole('button', { name: useNative ? '矩形' : 'Rectangle', exact: true }).click();
    const bounds = await windowSelector.locator('#app-capturer-selector').boundingBox();
    await drag(windowSelector, bounds.x + 24, bounds.y + 32, bounds.x + 70, bounds.y + 65);
    await Promise.all([
      windowSelector.waitForEvent('close', { timeout: 10_000 }),
      windowToolbar.getByRole('button', { name: useNative ? '发送到终端' : 'Save Screenshot', exact: true }).click(),
    ]);
    const windowPng = await wholeWindow;
    const windowResult = await app.evaluate(({ BrowserWindow, nativeImage }, path) => {
      const image = nativeImage.createFromPath(path);
      const pixels = image.toBitmap();
      const color = [32, 44, 205, 255];
      let changed = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        if (color.some((channel, offset) => channel !== pixels[index + offset])) changed++;
      }
      return {
        ...image.getSize(),
        pixel: [...pixels.subarray(0, 4)],
        annotated: changed > 30,
        wasVisible: globalThis.flycodeVisibleDuringCapture,
        restored: BrowserWindow.getAllWindows().some(window => window.isVisible()),
      };
    }, windowPng);
    assert.deepEqual(windowResult, {
      width: 513, height: 257, pixel: [32, 44, 205, 255], annotated: true, wasVisible: false, restored: true,
    });
  }
  assert.equal(await app.evaluate(() => globalThis.flycodeCaptureClipboardWrites), 0);
  console.log('FlyEnv capture smoke passed: region, native window and picker annotations, exact window pixels, hidden workbench restoration, shortcut suspension, Save As, terminal input, Escape and clipboard isolation.');
} finally {
  await app?.close().catch(() => {});
  await rm(base, { recursive: true, force: true, maxRetries: 3 });
}
