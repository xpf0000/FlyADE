export const terminalFont = '"JetBrains Mono", "FlyADE Terminal CJK", monospace';

export function activateWebgl(terminal, WebglAddon, onRendererChange = () => {}, signal) {
  if (signal?.aborted) return false;
  let addon;
  let lostCanvas;
  let retryTimer;
  let retryDelay = 500;

  function attach() {
    try {
      addon = new WebglAddon();
      terminal.loadAddon(addon);
      // A page merge moves glyphs mid-draw. Refresh even if the PTY is idle.
      addon.onRemoveTextureAtlasCanvas(() => terminal.refresh(0, terminal.rows - 1));
      terminal.element.addEventListener('webglcontextlost', onLoss, { capture: true, once: true, signal });
    } catch {
      addon?.dispose();
      addon = undefined;
      return false;
    }
    onRendererChange();
    return true;
  }

  function onLoss(event) {
    // Allow Chromium to restore the context even though its canvas is detached.
    event.preventDefault();
    lostCanvas = event.target;
    lostCanvas.addEventListener('webglcontextrestored', recover, { once: true });
    addon.dispose();
    addon = undefined;
    onRendererChange();
  }

  function recover() {
    lostCanvas = undefined;
    if (signal?.aborted) return;
    if (attach()) {
      retryDelay = 500;
      terminal.refresh(0, terminal.rows - 1);
    } else {
      // The old context recovered, but a new WebGL2 context may not be available yet.
      retryTimer = setTimeout(recover, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    }
  }

  if (!attach()) return false;
  signal?.addEventListener('abort', () => {
    lostCanvas?.removeEventListener('webglcontextrestored', recover);
    clearTimeout(retryTimer);
  }, { once: true });
  return true;
}
