const pathControls = /[\x00-\x1f\x7f-\x9f]/u;
const encoder = new TextEncoder();

function quoteTerminalPath(path) {
  if (/^[a-z0-9/._-]+$/i.test(path)) return path;
  if (!pathControls.test(path)) return `'${path.replaceAll("'", "'\\''")}'`;
  // Encode controls as printable shell escapes so even a raw PTY never sees them.
  const escaped = path.replace(/['\\\x00-\x1f\x7f-\x9f]/gu, character => {
    if (!pathControls.test(character)) return `\\${character}`;
    return Array.from(encoder.encode(character), byte => `\\x${byte.toString(16).padStart(2, '0')}`).join('');
  });
  return `$'${escaped}'`;
}

export function terminalPathText(paths) {
  return paths.map(quoteTerminalPath).join(' ');
}

export function terminalDraftText(text, bracketedPaste) {
  const clean = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/gu, '');
  return bracketedPaste ? clean : clean.replace(/\r\n|[\r\n\t]/gu, ' ');
}
