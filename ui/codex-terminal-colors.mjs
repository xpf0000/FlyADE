const backgrounds = [
  { index: 236, dark: [57, 59, 57], light: [244, 241, 236] }, // Composer
  { index: 237, dark: [66, 68, 66], light: [249, 246, 241] }, // Submitted messages
];
const backgroundIndices = new Map(backgrounds.flatMap(({ index, dark, light }) => [
  [dark.join(';'), index], [light.join(';'), index],
]));

export function codexTerminalTheme(palette, appearance) {
  const extendedAnsi = [];
  for (const background of backgrounds) {
    extendedAnsi[background.index - 16] = `rgb(${background[appearance].join(', ')})`;
  }
  return { ...palette, extendedAnsi };
}

// Codex derives these RGB fills from its startup palette. Indexed fills let
// existing cells follow xterm's theme changes as well.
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
        if (param.startsWith('48:2:')) {
          const index = backgroundIndices.get(param.split(':').slice(-3).join(';'));
          if (index !== undefined) params[i] = `48:5:${index}`;
        } else if (param === '38' || param === '48' || param === '58') {
          if (params[i + 1] === '2') {
            const index = param === '48' ? backgroundIndices.get(params.slice(i + 2, i + 5).join(';')) : undefined;
            if (index !== undefined) {
              params.splice(i + 1, 4, '5', String(index));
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
