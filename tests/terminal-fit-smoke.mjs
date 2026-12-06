import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';

const fixture = await mkdtemp(join(tmpdir(), 'flyade-terminal-fit-'));
const project = join(fixture, 'Project');
const shell = join(fixture, 'fixture-shell');
const profile = join(fixture, 'profile');
let app;
async function eventually(check, message) {
  const until = Date.now() + 12_000;
  while (Date.now() < until) {
    const value = await check();
    if (value) return value;
    await delay(80);
  }
  throw new Error(message);
}
try {
  await Promise.all([mkdir(project), mkdir(profile)]);
  await writeFile(join(profile, 'preferences.json'), JSON.stringify({ language: 'zh' }));
  await writeFile(shell, `#!/bin/sh
if [ "$1" = "-ilc" ]; then
  printf '\\0__FLYADE_ENV__\\0'
  /usr/bin/env -0
  exit
fi
printf 'FIRST_SIZE:%s\\n' "$(/bin/stty size)"
while IFS= read -r line; do
  case "$line" in
    size) printf 'CURRENT_SIZE:%s\\n' "$(/bin/stty size)" ;;
    exit) exit 0 ;;
  esac
done
`);
  await chmod(shell, 0o755);
  await writeFile(join(fixture, '.zshrc'), 'exec "$ZDOTDIR/fixture-shell"\n');
  const executablePath = process.env.FLYADE_TEST_EXECUTABLE;
  app = await electron.launch({
    executablePath, args: executablePath ? [] : ['.'],
    env: { ...process.env, FLYADE_DATA_DIR: profile, SHELL: shell, ZDOTDIR: fixture },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow, dialog }, path) => {
    BrowserWindow.getAllWindows()[0].setSize(1060, 775);
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    dialog.showMessageBoxSync = () => 1;
  }, project);
  await page.getByRole('button', { name: '打开文件夹' }).click();
  // Hold font readiness so we can inspect a live terminal before WebGL takes over.
  await page.evaluate(() => {
    const load = document.fonts.load.bind(document.fonts);
    const gate = new Promise(resolve => { window.releaseTerminalFont = resolve; });
    document.fonts.load = async (font, text) => {
      const faces = await load(font, text);
      if (font.includes('FlyADE Terminal CJK')) await gate;
      return faces;
    };
  });
  await page.getByRole('button', { name: '打开终端', exact: true }).click();
  await page.getByRole('button', { name: '启动终端', exact: true }).click();
  const host = page.locator('.xterm-host').first();
  await host.locator('.xterm-rows').getByText(/FIRST_SIZE:/).waitFor({ timeout: 5000 });
  const canvas = host.locator('.xterm-screen > canvas:not([class])');
  assert.equal(await canvas.count(), 0, 'GPU glyphs must only be cached after the fonts settle');
  await page.evaluate(() => window.releaseTerminalFont());
  await canvas.waitFor();
  const id = await page.evaluate(async () => (await window.flyade.workspace()).terminals[0].id);
  const output = () => page.evaluate(async terminalId => {
    const snapshot = await window.flyade.attach(terminalId);
    return snapshot?.chunks.map(chunk => chunk.data).join('') ?? '';
  }, id);
  const first = await eventually(async () => (await output()).match(/FIRST_SIZE:(\d+) (\d+)/), 'Shell did not report its startup size');
  const widths = await host.evaluate(node => ({
    host: node.clientWidth, screen: node.querySelector('.xterm-screen').clientWidth,
  }));
  await page.evaluate(terminalId => window.flyade.write(terminalId, 'size\r'), id);
  const current = await eventually(async () => (await output()).match(/CURRENT_SIZE:(\d+) (\d+)/), 'Shell did not report its fitted size');
  console.log('Terminal dimensions', { first: first.slice(1), current: current.slice(1), widths });
  assert.ok(widths.host - widths.screen >= 0 && widths.host - widths.screen <= 24, 'The terminal canvas should fill the available width');
  const readWidths = () => host.evaluate(node => ({
    host: node.clientWidth, screen: node.querySelector('.xterm-screen').clientWidth,
  }));
  for (const width of [1080, 1060]) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 775), width);
    const resized = await eventually(async () => {
      const layout = await readWidths();
      const target = widths.host + width - 1060;
      return layout.host === target && layout.screen <= target && target - layout.screen <= 24 ? layout : null;
    }, 'Terminal did not refit after resizing');
    if (width === 1060) assert.deepEqual(resized, widths, 'The first fit must match a fit after manually resizing');
  }
  await page.evaluate(terminalId => window.flyade.write(terminalId, 'exit\r'), id);
  await page.locator('.terminal-deck').waitFor({ state: 'detached' });
} finally {
  await app?.close().catch(() => {});
  await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
}
