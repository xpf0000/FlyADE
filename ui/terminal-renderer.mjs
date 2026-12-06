export const terminalFont = '"JetBrains Mono", "FlyADE Terminal CJK", monospace';

export function activateWebgl(terminal, WebglAddon, onRendererChange = () => {}) {
  let addon;
  try {
    addon = new WebglAddon();
    terminal.loadAddon(addon);
    // A page merge moves glyphs during a draw. Schedule the next frame even
    // when the PTY goes idle, so existing cells use the new texture coordinates.
    addon.onRemoveTextureAtlasCanvas(() => terminal.refresh(0, terminal.rows - 1));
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
