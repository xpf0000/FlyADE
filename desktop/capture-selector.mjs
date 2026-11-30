import { createRequire } from 'node:module';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { decodeCapturePng } from './capture.mjs';
import { captureText } from './capture-language.mjs';
import { captureFileName } from './capture-paths.mjs';

const require = createRequire(import.meta.url);
export function flyenvWindowManager(platform = process.platform) {
  if (platform !== 'darwin' && platform !== 'win32') return null;
  try { return require('@xpf0000/node-window-manager').windowManager; }
  catch { return null; }
}

export function flyenvWindowBounds(window) {
  if (process.platform !== 'win32') return window.getBounds();
  return require('@xpf0000/node-window-manager').addon.getWindowBounds(window.id);
}

function windowHandle(window) {
  return Number(/^window:(\d+):/.exec(window.getMediaSourceId())?.[1]);
}

export function focusCapturedWindow(window) {
  window.focus();
  if (process.platform !== 'win32' || window.isFocused() || window.isAlwaysOnTop()) return;
  try {
    const handle = windowHandle(window);
    if (Number.isSafeInteger(handle) && handle > 0) require('@xpf0000/node-window-manager').addon.bringWindowToTop(handle);
  } catch { /* Window activation is still attempted through Electron when the native add-on is unavailable. */ }
}

export function revealCapturedFile(shell, path, window) {
  if (process.platform === 'win32' && window) {
    const manager = flyenvWindowManager();
    if (manager) {
      // Electron opens Explorer asynchronously. Restore focus once if that
      // reveal activates Explorer after the workbench has already been raised.
      function restore() {
        clearTimeout(timeout);
        setImmediate(() => {
          if (window.isDestroyed() || !window.isVisible() || window.isMinimized() || window.isFocused()) return;
          const active = manager.getActiveWindow();
          if (basename(active?.path ?? '').toLowerCase() === 'explorer.exe') focusCapturedWindow(window);
        });
      }
      const timeout = setTimeout(() => window.removeListener('blur', restore), 2000).unref();
      window.once('blur', restore);
    }
  }
  shell.showItemInFolder(path);
}

function coverWindowsTaskbar(selector, primary) {
  if (primary) {
    try {
      const { addon } = require('@xpf0000/node-window-manager');
      const id = windowHandle(selector);
      if (Number.isSafeInteger(id) && id > 0 && addon?.setWindowFullScreenCover?.(id)) return;
    } catch {
      // FlyEnv's native method targets the primary monitor. Electron covers other monitors.
    }
  }
  selector.setFullScreen(true);
}

async function writeCopy(filePath, png) {
  const folder = await mkdtemp(join(dirname(filePath), '.flycode-capture-'));
  try {
    const pending = join(folder, 'Screenshot.png');
    await writeFile(pending, png, { mode: 0o600, flag: 'wx' });
    await rename(pending, filePath);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export function createCaptureSelector({ BrowserWindow, dialog, nativeImage, screen }) {
  return ({ display, width, height, pixelScale, windowsPrimary, dataUrl, getWindow, getWindowAtPoint, signal, language, toTerminal }) => new Promise((resolve, reject) => {
    if (signal?.aborted) { resolve(null); return; }
    const text = key => captureText(language, key);
    const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const workArea = cursorDisplay.workArea;
    const centered = (w, h) => ({
      width: w, height: h,
      x: workArea.x + Math.floor((workArea.width - w) / 2),
      y: workArea.y + Math.floor((workArea.height - h) / 2),
    });
    const ratio = Math.min(workArea.width / width, workArea.height / height, 1);
    const bounds = display ?? centered(Math.max(1, Math.floor(width * ratio)), Math.max(1, Math.floor(height * ratio)));
    const fullscreen = process.platform === 'win32' && Boolean(display);
    const selector = new BrowserWindow({
      ...bounds,
      useContentSize: !fullscreen,
      show: false,
      frame: false,
      transparent: fullscreen,
      type: fullscreen ? 'toolbar' : undefined,
      title: text('title'),
      backgroundColor: '#20231e',
      alwaysOnTop: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: fullscreen,
      skipTaskbar: true,
      enableLargerThanScreen: Boolean(display),
      hasShadow: !display,
      webPreferences: {
        preload: join(import.meta.dirname, 'preload-capture.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    selector.setMenu(null);
    const contents = selector.webContents;
    const ipc = contents.ipc;
    let tracking;
    let shown = false;
    let done = false;
    let lastId;
    let lastPoint;
    let saving = false;
    const active = () => !done && !selector.isDestroyed() && !contents.isDestroyed();
    const trusted = event => active() && event.sender === contents && event.senderFrame === contents.mainFrame;
    const timeout = setTimeout(() => settle(null, new Error(text('selectorTimeout'))), 15000);
    const cancel = () => settle(null);

    function settle(png, error) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      clearInterval(tracking);
      signal?.removeEventListener('abort', cancel);
      if (!selector.isDestroyed()) selector.destroy();
      if (error) reject(error);
      else resolve(png);
    }

    function hitTest(clientX, clientY, viewport) {
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY) ||
          clientX < 0 || clientY < 0 || clientX >= viewport.width || clientY >= viewport.height) return null;
      const hit = getWindowAtPoint?.({ x: Math.floor(viewport.x + clientX), y: Math.floor(viewport.y + clientY) },
        selector.getMediaSourceId());
      const region = hit?.region ?? { x: 0, y: 0, width, height };
      const scaleX = pixelScale ?? width / viewport.width;
      const scaleY = pixelScale ?? height / viewport.height;
      const left = Math.floor(region.x / scaleX);
      const top = Math.floor(region.y / scaleY);
      return {
        id: hit?.id ?? -1,
        name: hit?.name ?? text('fullscreen'),
        bounds: {
          x: left, y: top,
          width: Math.ceil((region.x + region.width) / scaleX) - left,
          height: Math.ceil((region.y + region.height) / scaleY) - top,
        },
      };
    }

    function hover() {
      if (!active()) return;
      const viewport = selector.getContentBounds();
      const point = screen.getCursorScreenPoint();
      if (lastPoint?.x === point.x && lastPoint.y === point.y) return;
      lastPoint = point;
      const hit = hitTest(point.x - viewport.x, point.y - viewport.y, viewport);
      const id = hit?.id ?? null;
      if (id === lastId || !active()) return;
      lastId = id;
      contents.send('capture:window-hover', hit);
    }

    ipc.handle('capture:frame', event => {
      if (!trusted(event)) return null;
      return {
        language,
        toTerminal,
        pixelAligned: pixelScale !== undefined,
        image: dataUrl,
        screenRect: { x: 0, y: 0, width, height },
      };
    });
    ipc.handle('capture:window-at-point', (event, x, y) => {
      if (!trusted(event)) return null;
      return hitTest(x, y, selector.getContentBounds());
    });
    ipc.handle('capture:window-image', (event, id) => {
      if (!trusted(event)) return null;
      return getWindow(id);
    });
    ipc.on('capture:stop-tracking', event => { if (trusted(event)) clearInterval(tracking); });
    ipc.on('capture:finish', (event, png) => {
      if (trusted(event) && !saving && typeof png === 'string') settle(png);
    });
    ipc.handle('capture:save-copy', async (event, value) => {
      if (!trusted(event) || saving) return { saved: false };
      saving = true;
      try {
        const png = decodeCapturePng(nativeImage, value, language);
        const { canceled, filePath } = await dialog.showSaveDialog(selector, {
          title: text(toTerminal ? 'saveAndSendTitle' : 'saveAsTitle'),
          defaultPath: captureFileName(),
          properties: ['createDirectory', 'showOverwriteConfirmation'],
          filters: [{ name: text('png'), extensions: ['png'] }],
        });
        if (canceled || !filePath || done) return { saved: false };
        await writeCopy(filePath, png);
        setImmediate(() => settle({ savedPath: filePath }));
        return { saved: true };
      } catch (error) {
        return { error: `${text('saveError')} ${error.message}` };
      } finally {
        saving = false;
      }
    });
    ipc.on('capture:cancel', event => { if (trusted(event)) cancel(); });
    ipc.on('capture:ready', event => {
      if (!trusted(event) || shown) return;
      shown = true;
      clearTimeout(timeout);
      try {
        if (display) selector.setAlwaysOnTop(true, 'screen-saver');
        if (!active()) return;
        selector.show();
        if (!active()) return;
        if (fullscreen) coverWindowsTaskbar(selector, windowsPrimary);
        if (!active()) return;
        selector.moveTop();
        if (!active()) return;
        selector.focus();
        hover();
        if (getWindowAtPoint && active()) tracking = setInterval(hover, 80);
      } catch (error) {
        settle(null, active() ? new Error(text('selectorError'), { cause: error }) : undefined);
      }
    });

    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault();
        cancel();
      }
    });
    contents.once('render-process-gone', () => settle(null, new Error(text('selectorClosed'))));
    selector.once('closed', cancel);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) { cancel(); return; }
    void selector.loadFile(join(import.meta.dirname, '../dist/capture.html')).catch(error => {
      settle(null, new Error(text('selectorError'), { cause: error }));
    });
  });
}
