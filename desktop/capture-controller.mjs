import { lstat, mkdir, readdir, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { captureText } from './capture-language.mjs';

const modifiers = new Map([
  ['commandorcontrol', 'CommandOrControl'], ['cmdorctrl', 'CommandOrControl'],
  ['command', 'Command'], ['cmd', 'Command'], ['meta', 'Command'], ['super', 'Super'],
  ['control', 'Control'], ['ctrl', 'Control'],
  ['alt', 'Alt'], ['option', 'Alt'], ['altgr', 'AltGr'], ['shift', 'Shift'],
]);
const modifierOrder = [...new Set(modifiers.values())];
const namedKeys = new Map([
  'Space', 'Tab', 'Backspace', 'Delete', 'Insert', 'Return', 'Up', 'Down', 'Left', 'Right',
  'Home', 'End', 'PageUp', 'PageDown', 'Plus', 'PrintScreen', 'Escape', 'VolumeUp', 'VolumeDown',
  'VolumeMute', 'MediaNextTrack', 'MediaPreviousTrack', 'MediaStop', 'MediaPlayPause',
].map(key => [key.toLowerCase(), key]));
for (const [alias, key] of Object.entries({
  enter: 'Return', esc: 'Escape', arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right',
})) namedKeys.set(alias, key);

export function normalizeCaptureShortcut(value, language) {
  if (value === '') return value;
  const invalid = () => new Error(captureText(language, 'invalidShortcut'));
  if (typeof value !== 'string' || value.length > 80) throw invalid();
  const parts = value.split('+').map(part => part.trim().toLowerCase());
  const inputKey = parts.pop();
  const key = /^[a-z0-9!@#$%^&*()_={}/\\|;:<>?.,~`'\[\]"\-]$|^f(?:[1-9]|1\d|2[0-4])$/.test(inputKey)
    ? inputKey.toUpperCase() : namedKeys.get(inputKey);
  const held = parts.map(part => modifiers.get(part));
  if (!key || held.includes(undefined) || new Set(held).size !== held.length ||
      !held.some(modifier => modifier !== 'Shift') ||
      (held.includes('CommandOrControl') && (held.includes('Command') || held.includes('Control')))) {
    throw invalid();
  }
  return [...modifierOrder.filter(modifier => held.includes(modifier)), key].join('+');
}

export async function captureFolder(userDataPath) {
  const path = join(userDataPath, 'captures');
  await mkdir(path, { recursive: true, mode: 0o700 });
  if (!(await lstat(path)).isDirectory()) throw new Error('Invalid capture folder');
  return path;
}

async function pathInfo(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function clearGeneratedCaptures(root) {
  let removed = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^selection-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
    const folder = join(root, entry.name);
    if (!(await pathInfo(folder))?.isDirectory()) continue;
    const png = join(folder, 'Screenshot.png');
    if (!(await pathInfo(png))?.isFile()) continue;
    await unlink(png);
    removed++;
    try { await rmdir(folder); }
    catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; }
  }
  return { removed };
}

export function createCaptureController({
  captureScreen, getWindow, getUserDataPath, globalShortcut, shell,
  onShortcut, getLanguage = () => 'zh-CN',
}) {
  let request;
  let clearing = false;
  let shortcut = '';

  function assertIdle() {
    if (request || clearing) throw new Error(captureText(getLanguage(), 'busy'));
  }

  return {
    async run({ mode = 'region', hideWindow = false, focusOnSuccess = true, toTerminal = true, excludeWindowId } = {}) {
      assertIdle();
      const origin = getWindow();
      const hidden = hideWindow && origin && !origin.isDestroyed() && !origin.isMinimized() && origin.isVisible();
      const focused = hidden && origin.isFocused();
      const id = excludeWindowId ?? (hideWindow && origin && !origin.isDestroyed() ? origin.getMediaSourceId?.() : undefined);
      request = new AbortController();
      const { signal } = request;
      let result;
      try {
        if (hidden) {
          origin.hide();
          await delay(250, undefined, { signal });
        }
        result = await captureScreen(getUserDataPath(), { signal, mode, language: getLanguage(), toTerminal, excludeWindowId: id });
        return result;
      } catch (error) {
        if (signal.aborted && error.name === 'AbortError') return null;
        throw error;
      } finally {
        request = undefined;
        if (origin && !origin.isDestroyed()) {
          if (hidden && !origin.isVisible() && !origin.isMinimized()) {
            if (focused || (result && focusOnSuccess)) origin.show();
            else origin.showInactive();
          } else if (result && focusOnSuccess) {
            origin.focus();
          }
        }
      }
    },
    abort() {
      request?.abort();
    },
    async openFolder() {
      const error = await shell.openPath(await captureFolder(getUserDataPath()));
      if (error) throw new Error(error);
    },
    async clearFolder() {
      assertIdle();
      clearing = true;
      try { return await clearGeneratedCaptures(await captureFolder(getUserDataPath())); }
      finally { clearing = false; }
    },
    setShortcut(value) {
      const next = normalizeCaptureShortcut(value, getLanguage());
      if (shortcut === next) return shortcut;
      if (next) {
        const callback = async () => {
          if (request || clearing) return;
          try { await onShortcut(); }
          catch (error) { console.error('Capture shortcut failed:', error); }
        };
        let registered = false;
        try { registered = globalShortcut.register(next, callback); }
        catch { /* An accelerator may be unsupported by the current OS. */ }
        if (!registered) throw new Error(captureText(getLanguage(), 'shortcutUnavailable'));
      }
      if (shortcut) globalShortcut.unregister(shortcut);
      shortcut = next;
      return shortcut;
    },
    disposeShortcut() {
      if (shortcut) globalShortcut.unregister(shortcut);
      shortcut = '';
    },
  };
}
