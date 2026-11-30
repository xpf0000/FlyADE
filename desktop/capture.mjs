import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { captureFolder } from './capture-controller.mjs';
import { captureText } from './capture-language.mjs';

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

function nativeWindows(windowManager, display, excludedId, language) {
  if (!display || !windowManager) return [];
  let windows;
  try { windows = windowManager.getWindows?.() ?? []; } catch { return []; }
  return windows.slice(0, 80).flatMap(window => {
    try {
      if (!Number.isSafeInteger(window.id) || window.id <= 0 ||
          window.id === excludedId || window.isVisible?.() === false) return [];
      const bounds = window.getBounds();
      const frame = { ...bounds, x: bounds.x - display.x, y: bounds.y - display.y };
      const local = pixels(frame, display.width, display.height);
      if (!local || local.width < 16 || local.height < 16) return [];
      const name = String(window.getName?.() || window.getTitle?.() || captureText(language, 'unnamedWindow')).slice(0, 120);
      return [{ id: window.id, frame, name }];
    } catch {
      return [];
    }
  });
}

function windowRegions(windows, display, width, height) {
  const scaleX = width / display.width;
  const scaleY = height / display.height;
  return windows.map(({ id, name, frame }) => ({
    id, name, region: pixels({
      x: frame.x * scaleX, y: frame.y * scaleY,
      width: frame.width * scaleX, height: frame.height * scaleY,
    }, width, height),
  })).filter(window => window.region);
}

function mediaWindowId(value) {
  return /^window:(\d+):/.exec(value)?.[1];
}

function cancelled(error, signal) {
  return signal?.aborted || /cancel(?:l?ed|lation)/i.test(error?.message);
}

async function electronWindowChoices(desktopCapturer, thumbnailSize, excludedId, language, signal, platform) {
  let sources;
  try {
    sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize });
  } catch (error) {
    if (cancelled(error, signal)) return null;
    throw new Error(captureText(language, platform === 'darwin' ? 'macPermission' : 'sharePermission'), { cause: error });
  }
  if (signal?.aborted) return null;
  const offered = sources.filter(source => mediaWindowId(source.id) &&
    mediaWindowId(source.id) !== excludedId && !source.thumbnail.isEmpty()).slice(0, 80);
  if (!offered.length) throw new Error(captureText(language, 'noWindows'));
  return {
    choices: offered.map((source, index) => ({
      id: index + 1,
      name: String(source.name || captureText(language, 'unnamedWindow')).slice(0, 120),
      thumbnail: source.thumbnail.resize?.({ width: 240 })?.toDataURL(),
    })),
    getWindow: id => Number.isInteger(id) ? offered[id - 1]?.thumbnail.toPNG().toString('base64') ?? null : null,
  };
}

async function saveImage(userDataPath, png, signal) {
  const root = await captureFolder(userDataPath);
  const folder = await mkdtemp(join(root, 'selection-'));
  let saved = false;
  try {
    if (signal?.aborted) return null;
    const path = join(folder, 'Screenshot.png');
    await writeFile(path, png, { mode: 0o600, flag: 'wx' });
    if (signal?.aborted) return null;
    saved = true;
    return path;
  } finally {
    if (!saved) await rm(folder, { recursive: true, force: true });
  }
}

export function createScreenCapture({ desktopCapturer, screen, nativeImage, selectRegion, windowManager, getWindowManager, platform = process.platform }) {
  let capturing = false;
  return async function captureScreen(userDataPath, { signal, mode = 'region', language = 'zh-CN', toTerminal = true, excludeWindowId } = {}) {
    if (capturing) throw new Error(captureText(language, 'busy'));
    if (signal?.aborted) return null;
    capturing = true;
    try {
      const addon = windowManager ?? getWindowManager?.();
      const displays = screen.getAllDisplays();
      const active = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const primary = platform === 'win32' && active.id === screen.getPrimaryDisplay().id;
      const omitted = mediaWindowId(excludeWindowId);
      const native = platform === 'darwin' || primary ? nativeWindows(addon, active.bounds, Number(omitted), language) : [];
      const thumbnailSize = {
        width: Math.max(1, ...displays.map(item => Math.ceil(item.bounds.width * item.scaleFactor))),
        height: Math.max(1, ...displays.map(item => Math.ceil(item.bounds.height * item.scaleFactor))),
      };
      const context = { signal, mode, language, toTerminal };
      async function saveExport(exported) {
        if (signal?.aborted || !exported) return null;
        if (exported.savedPath) return exported.savedPath;
        return saveImage(userDataPath, decodeCapturePng(nativeImage, exported, language), signal);
      }
      async function pickWindow() {
        const picker = await electronWindowChoices(desktopCapturer, thumbnailSize, omitted, language, signal, platform);
        if (!picker) return null;
        return saveExport(await selectRegion({ ...context, ...picker, display: null, windows: [] }));
      }
      if (mode === 'window' && !native.length) return await pickWindow();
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
          if (mode === 'window') return await pickWindow();
          const hint = captureText(language, platform === 'darwin' ? 'macPermission' : 'sharePermission');
          throw new Error(`${captureText(language, 'displayError')} ${hint}`, { cause: error });
        }
      }
      if (signal?.aborted) return null;
      const { width, height } = image.getSize();
      const windows = display ? windowRegions(native, display, width, height) : [];
      if (mode === 'window' && !windows.length) return await pickWindow();
      const exported = await selectRegion({
        ...context, display, width, height, windows,
        dataUrl: `data:image/png;base64,${image.toPNG().toString('base64')}`,
        getWindowAtPoint: windows.length && addon?.getWindowAtPoint ? (point, selectorId) => {
          const physical = platform === 'win32' ? screen.dipToScreenPoint?.(point) ?? point : point;
          try { return addon.getWindowAtPoint(physical.x, physical.y, Number(mediaWindowId(selectorId)))?.id; }
          catch { return undefined; }
        } : undefined,
        getWindow: id => {
          if (!windows.some(item => item.id === id)) return null;
          const snapshot = fromNativeWindow(addon, nativeImage, id);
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
