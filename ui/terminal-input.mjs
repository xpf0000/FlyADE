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

function quotePowerShellPath(path) {
  const quote = text => `'${text.replace(/['‘’‚‛]/gu, apostrophe => apostrophe.repeat(2))}'`;
  if (!pathControls.test(path)) return quote(path);
  const parts = path.split(/([\x00-\x1f\x7f-\x9f])/u).map(part => pathControls.test(part)
    ? `[char]0x${part.charCodeAt(0).toString(16)}` : quote(part));
  return `(${parts.join(' + ')})`;
}

export function terminalPathText(paths, platform) {
  return paths.map(platform === 'win32' ? quotePowerShellPath : quoteTerminalPath).join(' ');
}

export function terminalDraftText(text, bracketedPaste) {
  const clean = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/gu, '');
  return bracketedPaste ? clean : clean.replace(/\r\n|[\r\n\t]/gu, ' ');
}
