import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';

const fixture = await mkdtemp(join(tmpdir(), 'flyade-terminal-links-'));
const project = join(fixture, 'Project');
const command = join(fixture, 'fixture-shell');
const profile = join(fixture, 'profile');
const richLink = 'https://example.test/from-terminal?mode=osc#ready';
const plainLink = 'http://127.0.0.1:8765/development';
let app;

async function eventually(check, message) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(70);
  }
  throw new Error(message);
}

try {
  await Promise.all([mkdir(project), mkdir(profile)]);
  await writeFile(join(profile, 'preferences.json'), JSON.stringify({ language: 'zh' }));
  await writeFile(command, `#!/bin/sh
if [ "$1" = "-ilc" ]; then
  printf '\\0__FLYADE_ENV__\\0'
  /usr/bin/env -0
  exit
fi
printf '\\033]8;;%s\\033\\\\Open link\\033]8;;\\033\\\\\\n' '${richLink}'
printf '%s\\n' '${plainLink}'
while IFS= read -r line; do
  [ "$line" = exit ] && exit 0
  [ "$line" = size ] && printf 'SIZE:%s\\n' "$(/bin/stty size)"
done
`);
  await chmod(command, 0o755);
  await writeFile(join(fixture, '.zshrc'), 'exec "$ZDOTDIR/fixture-shell"\n');

  const executablePath = process.env.FLYADE_TEST_EXECUTABLE;
  app = await electron.launch({
    executablePath, args: executablePath ? [] : ['.'],
    env: { ...process.env, FLYADE_DATA_DIR: profile, SHELL: command, ZDOTDIR: fixture },
  });
  const page = await app.firstWindow();
  await page.evaluate(() => {
    window.terminalLinkConfirmations = 0;
    window.confirm = () => { window.terminalLinkConfirmations++; return true; };
  });
  await app.evaluate(({ dialog, shell }, path) => {
    globalThis.terminalLinksSmoke = { opened: [], dialogs: [], response: 1 };
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    dialog.showMessageBoxSync = () => 1;
    dialog.showMessageBox = async (_parent, options) => {
      const state = globalThis.terminalLinksSmoke;
      state.dialogs.push(options.detail);
      return { response: state.response };
    };
    shell.openExternal = async uri => { globalThis.terminalLinksSmoke.opened.push(uri); };
  }, project);

  const state = () => app.evaluate(() => globalThis.terminalLinksSmoke);
  await page.getByRole('button', { name: '打开文件夹' }).click();
  await page.getByRole('button', { name: '打开终端', exact: true }).click();
  await page.getByRole('button', { name: '启动终端', exact: true }).click();
  const screen = page.locator('.xterm-screen').first();
  await screen.locator('> canvas:not([class])').waitFor();
  const id = await page.evaluate(async () => (await window.flyade.workspace()).terminals[0].id);
  await page.evaluate(id => window.flyade.write(id, 'size\r'), id);

  const size = await eventually(() => page.evaluate(async id => {
    const snapshot = await window.flyade.attach(id);
    return snapshot.chunks.map(chunk => chunk.data).join('').match(/SIZE:(\d+) (\d+)/)?.slice(1).map(Number);
  }, id), 'The fixture terminal did not report its size');
  async function clickLink(row) {
    const { x, y } = await eventually(async () => {
      const box = await screen.boundingBox();
      const rowHeight = box.height / size[0];
      const point = { x: box.x + 17, y: box.y + rowHeight * (row + 0.5) };
      await page.mouse.move(box.x + 3, box.y + rowHeight * 3.5);
      await page.mouse.move(point.x, point.y);
      const overLink = await screen.evaluate(element => element.classList.contains('xterm-cursor-pointer'));
      return overLink ? point : null;
    }, `No clickable link was detected on terminal row ${row + 1}`);
    await page.mouse.click(x, y);
  }

  await clickLink(0);
  try {
    await eventually(async () => (await state()).opened.includes(richLink), 'Confirming the OSC 8 link did not request the system browser');
  } catch (error) {
    console.error('Renderer confirmations accepted:', await page.evaluate(() => window.terminalLinkConfirmations));
    throw error;
  }
  await app.evaluate(() => { globalThis.terminalLinksSmoke.response = 0; });
  await clickLink(0);
  await eventually(async () => (await state()).dialogs.length === 2, 'The terminal link was not offered for confirmation again');
  assert.deepEqual((await state()).opened, [richLink]);

  await app.evaluate(() => { globalThis.terminalLinksSmoke.response = 1; });
  await clickLink(1);
  await eventually(async () => (await state()).opened.includes(plainLink), 'The plain terminal URL was not routed to the system browser');
  const result = await page.evaluate(async () => {
    try { await window.flyade.openTerminalLink('file:///tmp/example'); }
    catch (error) { return error.message; }
    return null;
  });
  assert.match(result, /HTTP/);
  assert.deepEqual((await state()).opened, [richLink, plainLink]);
  assert.deepEqual((await state()).dialogs, [richLink, richLink, plainLink]);
  assert.equal(await page.evaluate(() => window.terminalLinkConfirmations), 0);

  await page.evaluate(id => window.flyade.write(id, 'exit\r'), id);
  await page.locator('.terminal-deck').waitFor({ state: 'detached' });
  console.log('Terminal link smoke passed: OSC 8, plain HTTP, confirmation, cancel and blocked file URLs.');
} finally {
  await app?.close().catch(() => {});
  await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
}
