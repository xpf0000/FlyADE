const composerColor = 236;
const composerBackgrounds = { dark: '#393b39', light: '#f4f1ec' };
const composerRgb = new Set(['57;59;57', '244;241;236']);

export function codexTerminalTheme(palette, appearance) {
  const extendedAnsi = [];
  extendedAnsi[composerColor - 16] = composerBackgrounds[appearance];
  return { ...palette, extendedAnsi };
}

// Codex derives a fixed RGB composer fill from its startup palette. Store that
// fill as an indexed color so existing cells also follow xterm's theme changes.
export function codexTerminalOutput() {
  let pending = '';
  return chunk => {
    let data = pending + chunk;
    pending = data.match(/\x1b(?:\[[\d;:]{0,100})?$/)?.[0] ?? '';
    if (pending) data = data.slice(0, -pending.length);
    return data.replace(/\x1b\[([\d;:]+)m/g, (sequence, attributes) => {
      const params = attributes.split(';');
      for (let i = 0; i < params.length; i++) {
        const param = params[i];
        if (param.startsWith('48:2:') && composerRgb.has(param.split(':').slice(-3).join(';'))) {
          params[i] = `48:5:${composerColor}`;
        } else if (param === '38' || param === '48' || param === '58') {
          if (params[i + 1] === '2') {
            if (param === '48' && composerRgb.has(params.slice(i + 2, i + 5).join(';'))) {
              params.splice(i + 1, 4, '5', String(composerColor));
              i += 2;
            } else {
              i += 4;
            }
          } else if (params[i + 1] === '5') {
            i += 2;
          }
        }
      }
      return params.join(';') === attributes ? sequence : `\x1b[${params.join(';')}m`;
    });
  };
}
