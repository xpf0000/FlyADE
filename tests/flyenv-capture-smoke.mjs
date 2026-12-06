import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { _electron as electron } from 'playwright';
import { terminalPathText } from '../ui/terminal-input.mjs';

const base = await mkdtemp(join(tmpdir(), 'flyade-capture-smoke-'));
const dataDir = join(base, 'Test Profile');
const projectDir = join(base, 'Capture Project');
const captureDir = join(dataDir, 'captures');
const inputLog = join(base, 'pty-input');
const reader = join(base, 'read-pty.cjs');
const saveCopy = join(projectDir, 'Selected Screenshot.png');
const discardedCapture = join(base, 'discarded.png');
const executablePath = process.env.FLYADE_TEST_EXECUTABLE;
const windows = process.platform === 'win32';
const quote = value => windows ? terminalPathText([value], 'win32') : `'${value.replaceAll("'", "'\\''")}'`;
const run = promisify(execFile);
let app;

async function prepareSelector(selector) {
  selector.setDefaultTimeout(15_000);
  selector.on('pageerror', error => console.error(error));
  await selector.waitForFunction(() => {
    const image = document.querySelector('img.screen-image');
    return image?.complete && image.naturalWidth > 0;
  });
  if (windows) {
    await selector.waitForFunction(() => Math.abs(innerWidth - screen.width) <= 1 &&
      Math.abs(innerHeight - screen.height) <= 1);
  }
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

async function assertClipboardImage(path) {
  const matches = await app.evaluate(async (_electron, path) => {
    const items = globalThis.flyadeCaptureClipboardItems;
    const [item] = items;
    if (items.length !== 1 || item.types.length !== 1 || item.types[0] !== 'image/png') return false;
    const blob = await item.getType('image/png');
    const saved = await process.getBuiltinModule('node:fs/promises').readFile(path);
    return saved.equals(Buffer.from(await blob.arrayBuffer()));
  }, path);
  assert.equal(matches, true, 'The clipboard image must match the final saved PNG.');
}

try {
  await Promise.all([mkdir(projectDir), mkdir(dataDir), writeFile(inputLog, ''), writeFile(reader, `
    const { appendFileSync } = require('node:fs');
    process.stdin.setRawMode(true);
    process.stdin.on('data', data => appendFileSync(process.argv[2], data));
    process.stdout.write('CAPTURE_PTY_READY\\n');
  `)]);
  await writeFile(join(dataDir, 'preferences.json'), JSON.stringify({ language: 'zh' }));
  app = await electron.launch({
    executablePath,
    args: executablePath ? [] : ['.'],
    env: {
      ...process.env,
      FLYADE_DATA_DIR: dataDir,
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
  await app.evaluate(({ app, BrowserWindow, clipboard, desktopCapturer, dialog, nativeImage, screen, shell }, { projectDir, saveCopy, discardedCapture }) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [projectDir] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: saveCopy });
    dialog.showMessageBoxSync = () => 1;
    shell.trashItem = path => process.getBuiltinModule('node:fs/promises').rename(path, discardedCapture);
    globalThis.flyadeRevealedScreenshots = [];
    shell.showItemInFolder = path => {
      globalThis.flyadeRevealedScreenshots.push(path);
    };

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
    globalThis.flyadeUseWindowFixture = false;
    globalThis.flyadeHasNativeFixture = false;
    if (['darwin', 'win32'].includes(process.platform)) {
      const { join } = process.getBuiltinModule('node:path');
      const require = process.getBuiltinModule('node:module').createRequire(join(app.getAppPath(), 'package.json'));
      let nativeModule;
      try { nativeModule = require.resolve('@xpf0000/node-window-manager'); }
      catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
      if (nativeModule) {
        globalThis.flyadeHasNativeFixture = true;
        const { addon, windowManager } = require(nativeModule);
        const find = windowManager.getWindowAtPoint.bind(windowManager);
        if (process.platform === 'win32') {
          const getBounds = addon.getWindowBounds.bind(addon);
          addon.getWindowBounds = id => id === windowId ? screen.dipToScreenRect(null, windowBounds()) : getBounds(id);
          const workAreas = new Map(screen.getAllDisplays().map(({ id, workArea }) => [id, workArea]));
          globalThis.flyadeUseRealWindowHit = true;
          globalThis.flyadeTaskbarProbe = async () => {
            const selector = BrowserWindow.getAllWindows().find(window => window !== workbench);
            const content = selector.getContentBounds();
            const { id, bounds, workArea: currentWorkArea } = screen.getDisplayMatching(content);
            const workArea = workAreas.get(id) ?? currentWorkArea;
            const x = bounds.x + Math.floor(bounds.width / 2);
            const y = bounds.y + Math.floor(bounds.height / 2);
            const right = bounds.x + bounds.width;
            const bottom = bounds.y + bounds.height;
            const workRight = workArea.x + workArea.width;
            const workBottom = workArea.y + workArea.height;
            const point = workBottom < bottom ? { x, y: workBottom + Math.floor((bottom - workBottom) / 2) }
              : workArea.y > bounds.y ? { x, y: bounds.y + Math.floor((workArea.y - bounds.y) / 2) }
              : workRight < right ? { x: workRight + Math.floor((right - workRight) / 2), y }
              : workArea.x > bounds.x ? { x: bounds.x + Math.floor((workArea.x - bounds.x) / 2), y } : null;
            if (!point) return { content, bounds };
            const coverId = Number(selector.getMediaSourceId().split(':')[1]);
            // Other desktop windows can overlap the taskbar at the midpoint.
            const horizontal = point.y < workArea.y || point.y >= workBottom;
            const probes = [0.5, 0.25, 0.75, 0.125, 0.875].map(fraction => {
              const candidate = horizontal ? { x: bounds.x + Math.floor(bounds.width * fraction), y: point.y }
                : { x: point.x, y: bounds.y + Math.floor(bounds.height * fraction) };
              const physical = screen.dipToScreenPoint(candidate);
              const front = find(physical.x, physical.y);
              const underlying = find(physical.x, physical.y, coverId);
              const hit = underlying?.id ? screen.screenToDipRect(null, getBounds(underlying.id)) : null;
              return { content, bounds, point: candidate, covered: front?.id === coverId, id: underlying?.id, hit };
            });
            return probes.find(({ covered, hit }) => covered && hit && hit.width * hit.height < bounds.width * bounds.height / 3) ?? probes[0];
          };
        }
        windowManager.getDesktopWindowID = () => 0;
        windowManager.getWindowAtPoint = (x, y, excluded) => {
          if (globalThis.flyadeUseRealWindowHit) return find(x, y, excluded);
          const rect = windowBounds();
          const bounds = process.platform === 'win32' ? screen.dipToScreenRect(null, rect) : rect;
          return globalThis.flyadeUseWindowFixture && x >= bounds.x && y >= bounds.y &&
            x < bounds.x + bounds.width && y < bounds.y + bounds.height
            ? { id: windowId, getName: () => windowName, getBounds: windowBounds }
            : { id: 0 };
        };
        windowManager.captureWindow = id => {
          if (id !== windowId) throw new Error('Unexpected native window capture');
          return windowImage.toPNG().toString('base64');
        };
      }
    }
    desktopCapturer.getSources = async ({ types }) => {
      if (globalThis.flyadeUseWindowFixture) {
        globalThis.flyadeVisibleDuringCapture = workbench.isVisible();
      }
      if (types.includes('window')) throw new Error('The overlay should use the native window hit test');
      return screen.getAllDisplays().map(display => {
        const rounding = globalThis.flyadeOddCaptureSize ? 1 : 0;
        const width = Math.round(display.bounds.width * display.scaleFactor) - rounding;
        const height = Math.round(display.bounds.height * display.scaleFactor) - rounding;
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
    globalThis.flyadeCaptureClipboardWrites = 0;
    globalThis.flyadeCaptureClipboardItems = [];
    clipboard.write = async items => {
      globalThis.flyadeCaptureClipboardItems = items;
      globalThis.flyadeCaptureClipboardWrites++;
    };
    clipboard.clear = clipboard.writeText = () => {
      globalThis.flyadeCaptureClipboardWrites++;
      throw new Error('Expected a clipboard image');
    };
  }, { projectDir, saveCopy, discardedCapture });

  const captureFiles = page.locator('.app-footer').getByRole('button', { name: '截图文件', exact: true });
  assert.equal(await page.locator('.sidebar').getByRole('button', { name: '截图文件', exact: true }).count(), 0);
  const captureTree = page.getByRole('tree', { name: '截图文件树' });
  const shots = captureTree.getByRole('treeitem', { name: /FlyADE-Screenshot-\d{13}\.png/ });
  await captureFiles.click();
  await captureTree.getByText('没有可显示的文件', { exact: true }).waitFor();
  await captureFiles.click();

  await page.getByRole('button', { name: '打开文件夹' }).click();
  await page.getByRole('heading', { name: 'Capture Project', exact: true }).waitFor();
  const toolbarCapture = page.locator('.appbar').getByRole('button', { name: '截图', exact: true });
  const toolbarSelector = await openSelector(toolbarCapture);
  assert.equal(await page.getByRole('dialog').count(), 0);
  if (windows) {
    const probe = () => app.evaluate(() => globalThis.flyadeTaskbarProbe?.());
    let taskbar = await probe();
    if (taskbar) {
      const until = Date.now() + 2000;
      while (taskbar.point && !taskbar.covered && Date.now() < until) {
        await delay(100);
        taskbar = await probe();
      }
      assert.deepEqual(taskbar.content, taskbar.bounds, 'The capture overlay should fill the monitor');
      if (taskbar.point) {
        assert.equal(taskbar.covered, true, 'The Windows taskbar must be underneath the capture overlay');
        assert.ok(taskbar.id > 0 && taskbar.hit, 'The plugin should find the taskbar underneath the overlay');
        assert.ok(taskbar.hit.width * taskbar.hit.height < taskbar.bounds.width * taskbar.bounds.height / 3, JSON.stringify(taskbar));
        const x = taskbar.point.x - taskbar.content.x;
        const y = taskbar.point.y - taskbar.content.y;
        const hit = await toolbarSelector.evaluate(({ x, y }) => window.flyadeCapture.windowAtPoint(x, y), { x, y });
        assert.equal(hit?.id, taskbar.id, 'The selector should offer the taskbar as a window');
        assert.ok(hit.bounds.x <= x && x < hit.bounds.x + hit.bounds.width &&
          hit.bounds.y <= y && y < hit.bounds.y + hit.bounds.height, 'Taskbar highlight should include the pointer');
        await toolbarSelector.mouse.click(x, y);
        await toolbarSelector.getByRole('toolbar', { name: '截图工具' }).waitFor();
        console.log('Windows taskbar selected inside the full-screen capture overlay.');
      }
    }
  }
  await Promise.all([toolbarSelector.waitForEvent('close'), toolbarSelector.keyboard.down('Escape')]);
  assert.equal(await app.evaluate(() => globalThis.flyadeCaptureClipboardWrites), 0);
  await app.evaluate(() => { globalThis.flyadeUseRealWindowHit = false; });
  await page.getByRole('button', { name: '打开终端', exact: true }).first().click();
  await page.getByRole('button', { name: '启动终端', exact: true }).click();
  await page.locator('.xterm-screen').waitFor();
  await page.evaluate(async command => {
    const { terminals: [terminal] } = await window.flyade.workspace();
    return window.flyade.write(terminal.id, command);
  }, `${windows ? '& ' : ''}${quote(process.execPath)} ${quote(reader)} ${quote(inputLog)}\r`);
  const ready = async () => page.evaluate(async () => {
    const { terminals: [terminal] } = await window.flyade.workspace();
    const session = await window.flyade.attach(terminal.id);
    return session.chunks.map(chunk => chunk.data).join('').includes('CAPTURE_PTY_READY');
  });
  const until = Date.now() + 10000;
  while (!(await ready())) {
    if (Date.now() >= until) throw new Error('Capture fixture PTY did not start');
    await delay(100);
  }

  await captureFiles.click();
  await captureTree.getByText('没有可显示的文件', { exact: true }).waitFor();
  const button = page.getByRole('button', { name: '截图到终端' });
  const selector = await openSelector(button);
  const { width, height, scaleX, scaleY } = await selector.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    scaleX: document.querySelector('img.screen-image').naturalWidth / innerWidth,
    scaleY: document.querySelector('img.screen-image').naturalHeight / innerHeight,
  }));
  const left = Math.floor(width * 0.33);
  const right = Math.floor(width * 0.67);
  const top = Math.floor(height * 0.26);
  const bottom = Math.floor(height * 0.56);
  await selector.evaluate(() => {
    window.flyadeTestDrag = {};
    window.addEventListener('mousedown', event => {
      window.flyadeTestDrag.start = { x: event.clientX, y: event.clientY };
    }, { capture: true, once: true });
    window.addEventListener('mouseup', event => {
      window.flyadeTestDrag.end = { x: event.clientX, y: event.clientY };
    }, { capture: true, once: true });
  });
  await drag(selector, left, top, right, bottom);
  const { start, end } = await selector.evaluate(() => window.flyadeTestDrag);
  await selector.getByRole('toolbar', { name: '截图工具' }).getByRole('button', { name: '矩形', exact: true }).click();
  await drag(selector, left + 30, top + 40, left + 85, top + 85);
  await Promise.all([
    selector.waitForEvent('close', { timeout: 10_000 }),
    selector.keyboard.down('Enter'),
  ]);
  await page.getByText('截图路径已插入终端。', { exact: true }).waitFor();

  const shotsOnDisk = await readdir(captureDir);
  assert.equal(shotsOnDisk.length, 1);
  const [fileName] = shotsOnDisk;
  assert.match(fileName, /^FlyADE-Screenshot-\d{13}\.png$/);
  const png = join(captureDir, fileName);
  await assertClipboardImage(png);
  await shots.first().locator('time').waitFor();
  assert.equal(await shots.first().getAttribute('title'), fileName);
  assert.deepEqual(await app.evaluate(() => globalThis.flyadeRevealedScreenshots), []);
  const expectedInput = `${quote(png)} `;
  const input = await waitForTerminalInput(expectedInput.length);
  assert.equal(input, expectedInput, 'The PTY must receive only a quoted path and a space.');

  const result = await app.evaluate(({ nativeImage }, { png, scaleX, scaleY }) => {
    const image = nativeImage.createFromPath(png);
    const { width, height } = image.getSize();
    const pixels = image.toBitmap();
    const pixel = (x, y) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
    const blue = [204, 102, 25, 255];
    let alteredPixels = 0;
    for (let y = Math.round(32 * scaleY); y < Math.round(48 * scaleY); y++) {
      for (let x = Math.round(35 * scaleX); x < Math.round(75 * scaleX); x++) {
        if (pixel(x, y).some((channel, index) => channel !== blue[index])) alteredPixels++;
      }
    }
    return { width, height, alteredPixels, left: pixel(4, 4), right: pixel(width - 5, 4) };
  }, { png, scaleX, scaleY });
  // Use the pointer positions Chromium delivered after converting physical coordinates.
  assert.ok(Math.abs(result.width - Math.round((end.x - start.x) * scaleX)) <= 1, JSON.stringify({ result, scaleX, start, end }));
  assert.ok(Math.abs(result.height - Math.round((end.y - start.y) * scaleY)) <= 1, JSON.stringify({ result, scaleY, start, end }));
  assert.deepEqual(result.left, [204, 102, 25, 255]);
  assert.deepEqual(result.right, [76, 153, 25, 255]);
  assert.ok(result.alteredPixels > 30, 'The drawn rectangle must be composited in the saved PNG.');
  await shots.first().click();
  const preview = page.getByRole('img', { name: fileName, exact: true });
  await preview.waitFor();
  assert.deepEqual(await preview.evaluate(async image => {
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  }), [result.width, result.height]);
  await page.getByRole('button', { name: '返回终端', exact: true }).click();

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
  await assertClipboardImage(saveCopy);
  assert.equal(await app.evaluate(() => globalThis.flyadeCaptureClipboardWrites), 2);

  const cancel = await openSelector(button);
  await drag(cancel, 80, 80, 200, 200);
  await cancel.getByRole('toolbar', { name: '截图工具' }).waitFor();
  await Promise.all([cancel.waitForEvent('close', { timeout: 10_000 }), cancel.keyboard.down('Escape')]);
  await page.waitForFunction(() => document.querySelector('.terminal-capture')?.disabled === false);
  assert.deepEqual(await readdir(captureDir), shotsOnDisk);
  assert.equal(await app.evaluate(() => globalThis.flyadeCaptureClipboardWrites), 2);
  assert.equal(await readFile(inputLog, 'utf8'), sentPaths);
  assert.deepEqual(await app.evaluate(() => globalThis.flyadeRevealedScreenshots), []);

  const nativeFixture = await app.evaluate(() => globalThis.flyadeHasNativeFixture);
  if (nativeFixture) {
    await app.evaluate(() => {
      globalThis.flyadeUseWindowFixture = true;
      globalThis.flyadeVisibleDuringCapture = undefined;
    });
    const selectorOpened = app.waitForEvent('window', { timeout: 15_000 });
    const wholeWindow = page.evaluate(async () => {
      const { terminals: [terminal] } = await window.flyade.workspace();
      return window.flyade.capture({ terminalId: terminal.id, hideWindow: true });
    });
    const windowSelector = await prepareSelector(await selectorOpened);
    const hit = await windowSelector.evaluate(() => window.flyadeCapture.windowAtPoint(100, 150));
    assert.equal(hit?.name, 'Capture Fixture Window', JSON.stringify(hit));
    await windowSelector.mouse.click(100, 150);
    const windowToolbar = windowSelector.getByRole('toolbar', { name: '截图工具' });
    await windowToolbar.getByRole('button', { name: '矩形', exact: true }).click();
    const bounds = await windowSelector.locator('#app-capturer-selector').boundingBox();
    await drag(windowSelector, bounds.x + 24, bounds.y + 32, bounds.x + 70, bounds.y + 65);
    await Promise.all([
      windowSelector.waitForEvent('close', { timeout: 10_000 }),
      windowToolbar.getByRole('button', { name: '发送到终端', exact: true }).click(),
    ]);
    const windowPng = await wholeWindow;
    await assertClipboardImage(windowPng);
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
        wasVisible: globalThis.flyadeVisibleDuringCapture,
        visibleAfter: BrowserWindow.getAllWindows().some(window => window.isVisible()),
      };
    }, windowPng);
    assert.deepEqual(windowResult, {
      width: 513, height: 257, pixel: [32, 44, 205, 255], annotated: true, wasVisible: true, visibleAfter: true,
    });
    assert.deepEqual(await app.evaluate(() => globalThis.flyadeRevealedScreenshots), []);
  }
  if (windows) {
    await page.evaluate(() => window.flyade.updateSettings({ shortcut: 'Control+Alt+Shift+F9' }));
    const shotsBeforeShortcut = await readdir(captureDir);
    const otherOpened = app.waitForEvent('window');
    const { workbenchId, otherId } = await app.evaluate(async ({ BrowserWindow }) => {
      globalThis.flyadeOddCaptureSize = true;
      const [workbench] = BrowserWindow.getAllWindows();
      const other = new BrowserWindow({ width: 320, height: 200, show: false });
      await other.loadURL('about:blank');
      workbench.minimize();
      other.show();
      other.focus();
      const deadline = Date.now() + 3000;
      while ((!workbench.isMinimized() || workbench.isFocused()) && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      if (!workbench.isMinimized() || workbench.isFocused()) {
        throw new Error(`The workbench did not enter the background: minimized=${workbench.isMinimized()} focused=${workbench.isFocused()}`);
      }
      return { workbenchId: workbench.id, otherId: other.id };
    });
    await otherOpened;
    const [shortcutWindow] = await Promise.all([
      app.waitForEvent('window', { timeout: 15_000 }),
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
        Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);' -Name CaptureHotkey -Namespace FlyADETest
        $keys = @(0x11, 0x12, 0x10, 0x78)
        foreach ($key in $keys) { [FlyADETest.CaptureHotkey]::keybd_event($key, 0, 0, [UIntPtr]::Zero) }
        [Array]::Reverse($keys)
        foreach ($key in $keys) { [FlyADETest.CaptureHotkey]::keybd_event($key, 0, 2, [UIntPtr]::Zero) }
      `], { windowsHide: true, timeout: 12_000 }),
    ]);
    const shortcutSelector = await prepareSelector(shortcutWindow);
    const frame = await shortcutSelector.evaluate(() => {
      const image = document.querySelector('img.screen-image');
      const { width, height } = image.getBoundingClientRect();
      return { drawn: [width * devicePixelRatio, height * devicePixelRatio], source: [image.naturalWidth, image.naturalHeight] };
    });
    assert.ok(frame.drawn.every((size, index) => Math.abs(size - frame.source[index]) < 0.05), JSON.stringify(frame));
    await drag(shortcutSelector, 80, 80, 200, 200);
    await Promise.all([shortcutSelector.waitForEvent('close'), shortcutSelector.getByRole('button', { name: '发送到终端', exact: true }).click()]);
    await page.getByText('截图路径已插入终端。', { exact: true }).waitFor();
    const shortcutFile = (await readdir(captureDir)).find(name => !shotsBeforeShortcut.includes(name));
    assert.match(shortcutFile, /^FlyADE-Screenshot-\d{13}\.png$/);
    const shortcutPath = join(captureDir, shortcutFile);
    await shots.first().and(captureTree.locator(`[title="${shortcutFile}"]`)).waitFor();
    assert.deepEqual(await app.evaluate(() => globalThis.flyadeRevealedScreenshots), []);
    const shortcutInput = `${sentPaths}${quote(shortcutPath)} `;
    assert.equal(await waitForTerminalInput(shortcutInput.length), shortcutInput);
    await page.waitForFunction(() => document.hasFocus() && document.activeElement?.classList.contains('xterm-helper-textarea'));
    assert.deepEqual(await app.evaluate(({ BrowserWindow }, id) => {
      const workbench = BrowserWindow.fromId(id);
      return [workbench.isVisible(), workbench.isFocused(), workbench.isMinimized(), workbench.isAlwaysOnTop()];
    }, workbenchId), [true, true, false, false]);
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.destroy(), otherId);
  }
  await shots.first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: '重命名' }).click();
  const renameDialog = page.getByRole('dialog', { name: '重命名' });
  await renameDialog.getByLabel('名称').fill('Renamed.png');
  await renameDialog.getByRole('button', { name: '重命名' }).click();
  const renamed = captureTree.getByRole('treeitem', { name: /Renamed\.png/ });
  await renamed.waitFor();
  await renamed.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '移到废纸篓…' }).click();
  await page.getByRole('dialog', { name: '移到废纸篓' }).getByRole('button', { name: '移到废纸篓' }).click();
  await renamed.waitFor({ state: 'detached' });
  assert.equal((await readFile(discardedCapture)).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

  const otherProject = join(base, 'Other Project');
  await mkdir(otherProject);
  await page.evaluate(path => window.flyade.openProject(path), otherProject);
  const otherProjectButton = page.getByRole('navigation', { name: '本地项目' }).getByRole('button', { name: 'Other Project' });
  await otherProjectButton.click();
  const otherHome = page.getByRole('heading', { name: 'Other Project', exact: true });
  await otherHome.waitFor();
  const runningTerminal = page.locator('.running-list').getByRole('button', { name: '终端 1 · Capture Project' });
  const beforeCapture = await readdir(captureDir);
  const beforeInput = await readFile(inputLog, 'utf8');
  const homeCapture = await openSelector(toolbarCapture);
  await drag(homeCapture, 80, 80, 200, 200);
  const captureTools = homeCapture.getByRole('toolbar', { name: '截图工具' });
  await captureTools.waitFor();
  const sendHomeCapture = captureTools.getByRole('button', { name: '发送到终端', exact: true });
  assert.equal(await sendHomeCapture.count(), 1, 'Project home should keep the globally selected terminal as the capture target.');
  await Promise.all([homeCapture.waitForEvent('close'), sendHomeCapture.click()]);
  await page.getByText('截图路径已插入终端。', { exact: true }).waitFor();
  const homeFile = (await readdir(captureDir)).find(name => !beforeCapture.includes(name));
  assert.match(homeFile, /^FlyADE-Screenshot-\d{13}\.png$/);
  const expectedHomeInput = `${beforeInput}${quote(join(captureDir, homeFile))} `;
  assert.equal(await waitForTerminalInput(expectedHomeInput.length), expectedHomeInput);
  assert.equal(await otherHome.isVisible(), true);
  assert.equal(await runningTerminal.getAttribute('aria-current'), 'true');
  await runningTerminal.click();
  await page.getByRole('button', { name: '截图到终端' }).waitFor();
  assert.equal(await otherProjectButton.getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('.terminal-tabs').getByRole('button', { name: '返回工作台' }).count(), 0);
  await otherProjectButton.click();
  await otherHome.waitFor();

  await assertClipboardImage(join(captureDir, homeFile));
  console.log('FlyEnv capture smoke passed: overlay, native selection, exact pixels, terminal input, and screenshot management.');
} finally {
  await app?.close().catch(() => {});
  await rm(base, { recursive: true, force: true, maxRetries: 3 });
}
