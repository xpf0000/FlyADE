import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const root = await mkdtemp(join(tmpdir(), 'flycode-settings-smoke-'));
const profile = join(root, 'profile');
const project = join(root, 'Example');
const executablePath = process.env.FLYCODE_TEST_EXECUTABLE;
let app;

async function open() {
  app = await electron.launch({ executablePath, args: executablePath ? [] : ['.'], env: {
    ...process.env, FLYCODE_DATA_DIR: profile, ZDOTDIR: root,
  } });
  const page = await app.firstWindow();
  await app.evaluate(({ dialog, BrowserWindow }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    dialog.showMessageBoxSync = () => 1;
    BrowserWindow.getAllWindows()[0].focus();
  }, project);
  return page;
}

try {
  await Promise.all([mkdir(project), mkdir(profile)]);
  let page = await open();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('界面语言').selectOption('en');
  let dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.waitFor();
  const appAppearance = dialog.getByRole('group', { name: 'App appearance' });
  await appAppearance.getByRole('button', { name: 'System' }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('html[data-theme="dark"]').waitFor();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.locator('html[data-theme="light"]').waitFor();
  await appAppearance.getByRole('button', { name: 'Dark' }).click();
  await dialog.getByRole('group', { name: 'Terminal appearance' }).getByRole('button', { name: 'Light' }).click();
  await page.locator('html[lang="en"][data-theme="dark"][data-terminal-theme="light"]').waitFor();
  assert.equal(await page.locator('html').evaluate(node => getComputedStyle(node).colorScheme), 'dark');
  const recorder = dialog.getByRole('button', { name: 'Record capture shortcut' });
  await recorder.click();
  await recorder.press('Control+Alt+Shift+8');
  await dialog.getByRole('button', { name: 'Clear shortcut', exact: true }).waitFor();
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Shift+8')), true);
  const hide = dialog.getByLabel('Hide FlyCode when capturing with the shortcut');
  await hide.click();
  await hide.and(dialog.locator('input:checked')).waitFor();
  const captures = join(profile, 'captures');
  const selection = join(captures, 'selection-abc123');
  await mkdir(selection, { recursive: true });
  await writeFile(join(selection, 'Screenshot.png'), 'test capture');
  await writeFile(join(captures, 'keep.txt'), 'untouched');
  await app.evaluate(({ shell }) => {
    shell.openPath = async path => { globalThis.openedCaptureFolder = path; return ''; };
  });
  await dialog.getByRole('button', { name: 'Open folder', exact: true }).click();
  await dialog.getByRole('button', { name: 'Clear screenshots', exact: true }).click();
  assert.equal(await app.evaluate(() => globalThis.openedCaptureFolder), captures);
  await dialog.getByRole('button', { name: 'Clear screenshots now', exact: true }).click();
  await dialog.getByRole('status').getByText('Removed one screenshot.').waitFor();
  await assert.rejects(readFile(join(selection, 'Screenshot.png')), { code: 'ENOENT' });
  assert.equal(await readFile(join(captures, 'keep.txt'), 'utf8'), 'untouched');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Open folder', exact: true }).click();
  await page.getByRole('button', { name: 'Open terminal', exact: true }).click();
  const viewport = page.locator('.xterm .xterm-viewport');
  await viewport.waitFor();
  await viewport.evaluate(node => { node.dataset.originalViewport = 'true'; });
  assert.equal(await viewport.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(255, 252, 246)');
  const originalId = await page.evaluate(async () => (await window.flycode.workspace()).terminals[0].id);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await dialog.getByRole('group', { name: 'Terminal appearance' }).getByRole('button', { name: 'Dark' }).click();
  await page.locator('html[data-theme="dark"][data-terminal-theme="dark"]').waitFor();
  assert.equal(await viewport.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(30, 33, 31)');
  assert.equal(await viewport.getAttribute('data-original-viewport'), 'true');
  assert.equal(await page.evaluate(async () => (await window.flycode.workspace()).terminals[0].id), originalId);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByRole('heading', { name: 'Example', exact: true }).waitFor();
  await app.close();

  page = await open();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.waitFor();
  const restored = await page.evaluate(() => window.flycode.settings());
  assert.deepEqual(restored, { language: 'en', theme: 'dark', terminalTheme: 'dark', shortcut: 'Control+Alt+Shift+8', hideOnShortcut: true });
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Shift+8')), true);
  const clear = dialog.getByRole('button', { name: 'Clear shortcut', exact: true });
  await clear.click();
  await clear.waitFor({ state: 'detached' });
  assert.equal(await dialog.getByRole('button', { name: 'Record capture shortcut' }).textContent(), 'Set shortcut');
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Shift+8')), false);
  await dialog.getByLabel('Display language').selectOption('zh');
  await page.getByRole('dialog', { name: '设置' }).waitFor();
  console.log('Settings smoke passed: live language, independent xterm palette, registered shortcut, persistence, and reset.');
} finally {
  await app?.close().catch(() => {});
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
