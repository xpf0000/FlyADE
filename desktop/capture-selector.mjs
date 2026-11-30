import { createRequire } from 'node:module';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { decodeCapturePng } from './capture.mjs';
import { captureText } from './capture-language.mjs';

const require = createRequire(import.meta.url);
export function flyenvWindowManager(platform = process.platform) {
  if (platform !== 'darwin' && platform !== 'win32') return null;
  try { return require('@xpf0000/node-window-manager').windowManager; }
  catch { return null; }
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
  return ({ display, width, height, windows, choices, dataUrl, getWindow, getWindowAtPoint, signal, mode, language, toTerminal }) => new Promise((resolve, reject) => {
    if (signal?.aborted) { resolve(null); return; }
    const text = key => captureText(language, key);
    const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const workArea = cursorDisplay.workArea;
    const centered = (w, h) => ({
      width: w, height: h,
      x: workArea.x + Math.floor((workArea.width - w) / 2),
      y: workArea.y + Math.floor((workArea.height - h) / 2),
    });
    const preview = (w, h, minWidth = 1, minHeight = 1) => {
      const ratio = Math.min(workArea.width / w, workArea.height / h, 1);
      return centered(Math.min(workArea.width, Math.max(minWidth, Math.floor(w * ratio))),
        Math.min(workArea.height, Math.max(minHeight, Math.floor(h * ratio))));
    };
    const bounds = display ?? (choices ? preview(740, 500) : preview(width, height));
    const selector = new BrowserWindow({
      ...bounds,
      useContentSize: true,
      show: false,
      frame: false,
      title: text('title'),
      backgroundColor: '#20231e',
      alwaysOnTop: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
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
    const trusted = event => event.sender === contents && event.senderFrame === contents.mainFrame;
    let tracking;
    let shown = false;
    let done = false;
    let lastId;
    let lastPoint;
    let saving = false;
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
      const x = clientX * width / viewport.width;
      const y = clientY * height / viewport.height;
      const nativeId = getWindowAtPoint?.({ x: Math.floor(viewport.x + clientX), y: Math.floor(viewport.y + clientY) },
        selector.getMediaSourceId());
      const hit = windows.find(({ id, region }) => (nativeId === undefined || id === nativeId) &&
        x >= region.x && y >= region.y &&
        x < region.x + region.width && y < region.y + region.height);
      if (!hit && mode === 'window') return null;
      const region = hit?.region ?? { x: 0, y: 0, width, height };
      const left = Math.floor(region.x * viewport.width / width);
      const top = Math.floor(region.y * viewport.height / height);
      return {
        id: hit?.id ?? -1,
        name: hit?.name ?? text('fullscreen'),
        bounds: {
          x: left, y: top,
          width: Math.ceil((region.x + region.width) * viewport.width / width) - left,
          height: Math.ceil((region.y + region.height) * viewport.height / height) - top,
        },
      };
    }

    function hover() {
      const viewport = selector.getContentBounds();
      const point = screen.getCursorScreenPoint();
      if (lastPoint?.x === point.x && lastPoint.y === point.y) return;
      lastPoint = point;
      const hit = hitTest(point.x - viewport.x, point.y - viewport.y, viewport);
      const id = hit?.id ?? null;
      if (id === lastId) return;
      lastId = id;
      contents.send('capture:window-hover', hit);
    }

    ipc.handle('capture:frame', event => {
      if (!trusted(event)) return null;
      const context = { mode, language, toTerminal };
      if (choices) return { ...context, choices };
      return {
        ...context,
        image: dataUrl,
        screenRect: { x: 0, y: 0, width, height },
      };
    });
    ipc.handle('capture:window-at-point', (event, x, y) => {
      if (!trusted(event) || done || choices) return null;
      return hitTest(x, y, selector.getContentBounds());
    });
    ipc.handle('capture:window-image', (event, id) => {
      if (!trusted(event) || done) return null;
      const data = getWindow(id);
      if (data && choices) {
        const pngHeader = Buffer.from(data.slice(0, 32), 'base64');
        if (pngHeader.length >= 24) {
          const w = pngHeader.readUInt32BE(16);
          const h = pngHeader.readUInt32BE(20);
          if (w && h) selector.setContentBounds(preview(w, h, 410, 200));
        }
      }
      return data;
    });
    ipc.on('capture:stop-tracking', event => { if (trusted(event)) clearInterval(tracking); });
    ipc.on('capture:finish', (event, png) => {
      if (trusted(event) && !saving && typeof png === 'string') settle(png);
    });
    ipc.handle('capture:save-copy', async (event, value) => {
      if (!trusted(event) || done || saving) return { saved: false };
      saving = true;
      try {
        const png = decodeCapturePng(nativeImage, value, language);
        const { canceled, filePath } = await dialog.showSaveDialog(selector, {
          title: text(toTerminal ? 'saveAndSendTitle' : 'saveAsTitle'),
          defaultPath: 'FlyCode-Screenshot.png',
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
      if (display) selector.setAlwaysOnTop(true, 'screen-saver');
      selector.show();
      selector.focus();
      if (!choices) {
        hover();
        tracking = setInterval(hover, 80);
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
