import assert from 'node:assert/strict';
import test from 'node:test';
import { codexTerminalOutput, codexTerminalTheme } from '../ui/codex-terminal-colors.mjs';

test('Codex composer RGB cells share one theme-dependent background', () => {
  const convert = codexTerminalOutput();
  const dark = '\x1b[48;2;57;59;57m';
  const light = '\x1b[48;2;244;241;236m';
  const sample = `${dark}input${light}draft\x1b[0m`;
  for (let i = 0; i < sample.length; i++) {
    const write = codexTerminalOutput();
    assert.equal(write(sample.slice(0, i)) + write(sample.slice(i)), '\x1b[48;5;236minput\x1b[48;5;236mdraft\x1b[0m');
  }
  assert.equal(convert('\x1b[1;48:2::57:59:57m'), '\x1b[1;48:5:236m');
  assert.equal(convert('\x1b[38;2;48;2;57;48;2;244;241;236m'), '\x1b[38;2;48;2;57;48;5;236m');
  assert.equal(convert('\x1b[38;2;57;59;57m\x1b[48;2;44;50;60m'), '\x1b[38;2;57;59;57m\x1b[48;2;44;50;60m');
  assert.equal(codexTerminalTheme({}, 'dark').extendedAnsi[220], 'rgb(57, 59, 57)');
  assert.equal(codexTerminalTheme({}, 'light').extendedAnsi[220], 'rgb(244, 241, 236)');
});

test('Codex submitted messages use their own background in both themes', () => {
  const sample = '\x1b[48;2;249;246;241mfirst\x1b[48:2::66:68:66msecond\x1b[0m';
  const expected = '\x1b[48;5;237mfirst\x1b[48:5:237msecond\x1b[0m';
  for (let i = 0; i < sample.length; i++) {
    const write = codexTerminalOutput();
    assert.equal(write(sample.slice(0, i)) + write(sample.slice(i)), expected);
  }
  assert.equal(codexTerminalTheme({}, 'dark').extendedAnsi[221], 'rgb(66, 68, 66)');
  assert.equal(codexTerminalTheme({}, 'light').extendedAnsi[221], 'rgb(249, 246, 241)');
});
