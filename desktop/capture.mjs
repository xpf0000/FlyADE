import { open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { captureFolder } from './capture-controller.mjs';
import { captureText } from './capture-language.mjs';
import { captureFileName } from './capture-paths.mjs';

function pixels(rect, width, height) {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) return null;
  const left = Math.max(0, Math.floor(rect.x));
  const top = Math.max(0, Math.floor(rect.y));
  const right = Math.min(width, Math.ceil(rect.x + rect.width));
  const bottom = Math.min(height, Math.ceil(rect.y + rect.height));
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

function fromNativeWindow(windowManager, nativeImage, id) {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  try {
    const data = windowManager.captureWindow(id);
    if (!data) return null;
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
    return image.isEmpty() ? null : image;
  } catch {
    return null;
  }
}

function mediaWindowId(value) {
  return /^window:(\d+):/.exec(value)?.[1];
}

function cancelled(error, signal) {
  return signal?.aborted || /cancel(?:l?ed|lation)/i.test(error?.message);
}

async function saveImage(userDataPath, png, signal) {
  const root = await captureFolder(userDataPath);
  for (let timestamp = Date.now(); !signal?.aborted; timestamp++) {
    const path = join(root, captureFileName(timestamp));
    let file;
    try { file = await open(path, 'wx', 0o600); }
    catch (error) { if (error.code === 'EEXIST') continue; throw error; }

    let saved = false;
    try {
      if (signal?.aborted) return null;
      await file.writeFile(png);
      await file.close();
      if (signal?.aborted) return null;
      saved = true;
      return path;
    } finally {
      if (!saved) {
        try { await file.close(); } finally { await rm(path, { force: true }); }
      }
    }
  }
  return null;
}

export function createScreenCapture({
  desktopCapturer, screen, nativeImage, selectRegion, copyImage, windowManager, getWindowManager,
  getWindowBounds = window => window.getBounds(), platform = process.platform,
}) {
  let capturing = false;
  return async function captureScreen(userDataPath, { signal, language = 'zh-CN', toTerminal = true } = {}) {
    if (capturing) throw new Error(captureText(language, 'busy'));
    if (signal?.aborted) return null;
    capturing = true;
    try {
      const addon = windowManager ?? getWindowManager?.();
      const displays = screen.getAllDisplays();
      const cursor = screen.getCursorScreenPoint();
      const active = screen.getDisplayNearestPoint(cursor);
      const primary = platform === 'win32' && active.id === screen.getPrimaryDisplay().id;
      function findWindow(point, excludedId = 0) {
        const physical = platform === 'win32' ? screen.dipToScreenPoint?.(point) ?? point : point;
        return addon?.getWindowAtPoint?.(physical.x, physical.y, excludedId);
      }
      // Freeze the hovered window while it still has the pointer, before the selector takes focus.
      let hoveredWindow;
      if (addon?.getWindowAtPoint) {
        try {
          const id = findWindow(cursor)?.id;
          const image = fromNativeWindow(addon, nativeImage, id);
          if (image) hoveredWindow = { id, image };
        } catch { /* Window pre-capture is optional for screen and region selection. */ }
      }
      const thumbnailSize = {
        width: Math.max(1, ...displays.map(item => Math.ceil(item.bounds.width * item.scaleFactor))),
        height: Math.max(1, ...displays.map(item => Math.ceil(item.bounds.height * item.scaleFactor))),
      };
      const context = { signal, language, toTerminal };
      async function saveExport(exported) {
        if (signal?.aborted || !exported) return null;
        const png = exported.savedPath ? exported.png : decodeCapturePng(nativeImage, exported, language);
        const path = exported.savedPath ?? await saveImage(userDataPath, png, signal);
        if (path && !signal?.aborted) {
          try { await copyImage(png); }
          catch (error) { console.warn('Screenshot saved, but copying the image to the clipboard failed:', error); }
        }
        return path;
      }
      let display = active.bounds;
      let image;
      if (primary && addon) {
        try { image = fromNativeWindow(addon, nativeImage, addon.getDesktopWindowID()); }
        catch { /* The Electron backend supports displays unavailable to the add-on. */ }
      }
      if (!image) {
        try {
          const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
          if (signal?.aborted) return null;
          const matched = sources.find(item => String(item.display_id) === String(active.id) && !item.thumbnail.isEmpty());
          const selected = matched ?? (sources.length === 1 && !sources[0].display_id && !sources[0].thumbnail.isEmpty() ? sources[0] : null);
          if (!selected) throw new Error('No screenshot source for the selected display');
          if (!matched) display = null;
          // Normalize to a 1x NativeImage so crop coordinates refer to actual PNG pixels.
          image = nativeImage.createFromBuffer(selected.thumbnail.toPNG());
          if (image.isEmpty()) throw new Error('Desktop source produced an empty image');
        } catch (error) {
          if (cancelled(error, signal)) return null;
          const hint = captureText(language, platform === 'darwin' ? 'macPermission' : 'sharePermission');
          throw new Error(`${captureText(language, 'displayError')} ${hint}`, { cause: error });
        }
      }
      if (signal?.aborted) return null;
      const { width, height } = image.getSize();
      // Electron rounds display bounds to logical pixels. A full-resolution frame
      // can therefore differ from those bounds times the display scale by a pixel.
      const scale = active.scaleFactor;
      const rounding = Math.ceil(scale / 2);
      const pixelScale = display && Math.abs(width - Math.round(display.width * scale)) <= rounding &&
        Math.abs(height - Math.round(display.height * scale)) <= rounding ? scale : undefined;
      const hitWindows = new Set();
      const exported = await selectRegion({
        ...context, display, width, height, pixelScale, windowsPrimary: primary,
        dataUrl: `data:image/png;base64,${image.toPNG().toString('base64')}`,
        getWindowAtPoint: display && addon?.getWindowAtPoint ? (point, selectorId) => {
          const selectorWindow = Number(mediaWindowId(selectorId)) || 0;
          try {
            // FlyEnv obtains the window and its bounds from the same native hit test.
            const window = findWindow(point, selectorWindow);
            const id = window?.id;
            if (!Number.isSafeInteger(id) || id <= 0 || id === selectorWindow) return null;
            const raw = getWindowBounds(window);
            const bounds = platform === 'win32' ? screen.screenToDipRect?.(null, raw) ?? raw : raw;
            const scaleX = pixelScale ?? width / display.width;
            const scaleY = pixelScale ?? height / display.height;
            const region = pixels({
              x: (bounds.x - display.x) * scaleX, y: (bounds.y - display.y) * scaleY,
              width: bounds.width * scaleX, height: bounds.height * scaleY,
            }, width, height);
            if (!region) return null;
            const name = String(window.getName?.() || window.getTitle?.() || captureText(language, 'unnamedWindow')).slice(0, 120);
            hitWindows.add(id);
            return { id, name, region };
          } catch { return null; }
        } : undefined,
        getWindow: id => {
          if (!hitWindows.has(id)) return null;
          const snapshot = hoveredWindow?.id === id ? hoveredWindow.image : fromNativeWindow(addon, nativeImage, id);
          return snapshot ? snapshot.toPNG().toString('base64') : null;
        },
      });
      return await saveExport(exported);
    } finally {
      capturing = false;
    }
  };
}

export function decodeCapturePng(nativeImage, value, language) {
  if (typeof value !== 'string' || value.length > 128 * 1024 * 1024) throw new Error(captureText(language, 'invalidPng'));
  const png = Buffer.from(value.replace(/^data:image\/png;base64,/, ''), 'base64');
  if (png.length < 24 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      png.readUInt32BE(16) * png.readUInt32BE(20) > 100_000_000 ||
      nativeImage.createFromBuffer(png).isEmpty()) {
    throw new Error(captureText(language, 'badExport'));
  }
  return png;
}
