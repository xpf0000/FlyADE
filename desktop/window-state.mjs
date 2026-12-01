import { readFile } from 'node:fs/promises';
import { AtomicFile } from './ai-memory/vendor/fork/AtomicFile.mjs';

function validBounds(bounds) {
  return bounds && ['x', 'y', 'width', 'height'].every(key => {
    const value = bounds[key];
    return Number.isInteger(value) && value >= -(2 ** 31) && value < 2 ** 31;
  })
    && bounds.width > 0 && bounds.height > 0;
}

function fitToDisplay(bounds, workArea, { minWidth, minHeight }) {
  const width = Math.max(minWidth, Math.min(bounds.width, workArea.width));
  const height = Math.max(minHeight, Math.min(bounds.height, workArea.height));
  return {
    x: Math.max(workArea.x, Math.min(bounds.x, workArea.x + workArea.width - width)),
    y: Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - height)),
    width, height,
  };
}

export async function loadWindowState(path, screen, minimum) {
  let saved;
  try { saved = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) console.warn('FlyCode window state:', error.message);
  }
  let bounds;
  if (validBounds(saved?.bounds)) {
    const display = screen.getDisplayMatching(saved.bounds);
    bounds = fitToDisplay(saved.bounds, display.workArea, minimum);
  }
  let state = bounds ? { bounds, maximized: saved.maximized === true } : null;
  let persisted;
  let timer;
  let writes = Promise.resolve();

  function flush() {
    clearTimeout(timer);
    if (!state) return writes;
    const next = JSON.stringify(state);
    writes = writes.then(async () => {
      if (persisted === next) return;
      await new AtomicFile().replace(path, next);
      persisted = next;
    }).catch(error => console.warn('FlyCode window state:', error.message));
    return writes;
  }

  function remember(window) {
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
    const normal = window.getNormalBounds();
    if (!validBounds(normal)) return;
    state = { bounds: normal, maximized: window.isMaximized() };
    clearTimeout(timer);
    timer = setTimeout(flush, 300);
  }

  function restore(window) {
    if (!state) return;
    if (process.platform === 'win32') {
      // The constructor and setBounds round differently on a scaled Windows display.
      const saved = state.bounds;
      let requested = saved;
      for (let attempt = 0; attempt < 3; attempt++) {
        window.setBounds(requested);
        const actual = window.getBounds();
        if (actual.width === saved.width && actual.height === saved.height) break;
        requested = {
          ...requested,
          width: Math.max(minimum.minWidth, requested.width + saved.width - actual.width),
          height: Math.max(minimum.minHeight, requested.height + saved.height - actual.height),
        };
      }
    }
    if (state.maximized) window.maximize();
  }

  return {
    get: () => state,
    remember,
    restore,
    flush,
    track(window) {
      for (const event of ['move', 'resize', 'maximize', 'unmaximize']) {
        window.on(event, () => remember(window));
      }
    },
  };
}
