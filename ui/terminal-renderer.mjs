export const terminalFont = '"JetBrains Mono", "FlyCode Terminal CJK", monospace';

export function activateWebgl(terminal, WebglAddon, onRendererChange = () => {}) {
  let addon;
  try {
    addon = new WebglAddon();
    terminal.loadAddon(addon);
    addon.onContextLoss(() => {
      addon.dispose();
      onRendererChange();
    });
  } catch {
    addon?.dispose();
    return false;
  }
  onRendererChange();
  return true;
}
