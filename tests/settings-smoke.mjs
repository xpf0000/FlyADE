import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { _electron as electron } from 'playwright';
import { systemLanguage } from '../desktop/preferences.mjs';

const root = await mkdtemp(join(tmpdir(), 'flyade-settings-smoke-'));
const profile = join(root, 'profile');
const project = join(root, 'Example');
const executablePath = process.env.FLYADE_TEST_EXECUTABLE;
const windows = process.platform === 'win32';
const codexFixture = join(root, 'codex.cmd');
let app;

async function open() {
  app = await electron.launch({ executablePath, args: executablePath ? [] : ['.'], env: {
    ...process.env, FLYADE_DATA_DIR: profile, ZDOTDIR: root,
    ...(windows ? { PATH: [root, process.env.PATH].join(delimiter), CODEX_HOME: join(root, 'codex-home') } : {}),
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
  if (windows) {
    await writeFile(join(root, 'composer.cjs'), String.raw`
      process.stdout.write('\x1b[48;2;57;59;57mCOMPOSER TEST FIELD                 \x1b[0m\r\n');
      process.stdout.write('\x1b[48;2;249;246;241mSUBMITTED TEST MESSAGE              \x1b[0m\r\n');
      process.stdin.resume();
    `);
    await writeFile(codexFixture, `@echo off\r\nif "%~1"=="--version" (echo codex-cli fixture& exit /b 0)\r\n"${process.execPath}" "%~dp0composer.cjs"\r\n`);
  }
  let page = await open();
  const detected = systemLanguage(await app.evaluate(({ app }) => app.getPreferredSystemLanguages()));
  assert.equal(await page.evaluate(async () => (await window.flyade.settings()).language), detected);
  assert.equal(JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8')).language, detected);
  if (process.platform === 'darwin') {
    const tray = await app.evaluate(({ app, nativeImage }) => {
      const { join } = process.getBuiltinModule('node:path');
      const image = nativeImage.createFromPath(join(app.getAppPath(), 'assets/flyade-trayTemplate.png'));
      return { size: image.getSize(), scales: image.getScaleFactors() };
    });
    assert.deepEqual(tray.size, { width: 18, height: 18 });
    assert.deepEqual(tray.scales.sort(), [1, 2]);
  }
  if (detected !== 'zh') {
    await page.evaluate(() => window.flyade.updateSettings({ language: 'zh' }));
    await page.reload();
  }
  await app.evaluate(({ Menu, Tray, BrowserWindow }) => {
    if (process.platform !== 'darwin' && (Menu.getApplicationMenu() || BrowserWindow.getAllWindows()[0].isMenuBarVisible())) {
      throw new Error('The main window still has a native menu');
    }
    const setContextMenu = Tray.prototype.setContextMenu;
    Tray.prototype.setContextMenu = function (menu) {
      globalThis.flyadeTrayMenu = menu;
      return setContextMenu.call(this, menu);
    };
  });
  await page.locator('.top-actions').getByRole('button', { name: '供应商路由' }).click();
  const routes = page.locator('.codex-providers');
  await routes.getByRole('button',{name:'登录 ChatGPT',exact:true}).waitFor();
  assert.equal(await routes.getByText('登录 ChatGPT API').count(), 0);
  await routes.getByRole('button', { name: '添加 API', exact: true }).click();
  assert.equal(await routes.getByLabel('Base URL').inputValue(), 'https://api.openai.com/v1');
  await routes.locator('[name=name]').fill('Test API');
  await routes.locator('[name=key]').fill('fixture-key');
  await routes.getByText('加入列表').click();
  await app.evaluate(({ net }) => {
    globalThis.savedFetch = net.fetch;
    net.fetch = async (url, options) => {
      if (url !== 'https://api.openai.com/v1/responses' || options.headers.Authorization !== 'Bearer fixture-key' ||
          JSON.parse(options.body).model !== 'fixture-model') throw Error('Unexpected probe');
      return new Response('data: {"type":"response.completed"}\n\n');
    };
  });
  async function checkProbe() {
    await routes.getByRole('button', { name: '测试', exact: true }).click();
    await routes.getByLabel('测试模型').fill('fixture-model');
    await routes.getByText('发送测试请求').click();
    await routes.getByText(/测试成功.*HTTP 200/).waitFor({ timeout: 5000 });
    await routes.getByText('返回列表').click();
  }
  await checkProbe();
  await routes.getByLabel('上移').last().click();
  await routes.getByText('应用到 Codex').click();
  await routes.getByText(/已应用/).waitFor({ timeout: 5000 });
  const saved = await page.evaluate(() => window.flyade.providers.get());
  assert.equal(saved.rows[0].name, 'Test API');
  assert.equal(saved.rows[0].url, 'https://api.openai.com/v1');
  assert.ok(!JSON.stringify(saved).includes('fixture-key'));
  assert.ok(!(await readFile(join(profile, 'codex-providers.json'), 'utf8')).includes('fixture-key'));
  await checkProbe();
  await app.evaluate(({ net }) => { net.fetch = globalThis.savedFetch; });
  await app.evaluate(({ BrowserWindow }, rows) => {
    BrowserWindow.getAllWindows()[0].webContents.send('providers:prompt', {
      id: 'fixture', mode: 'resume', cwd: 'Example', rows,
    });
  }, saved.rows);
  const chooser = page.getByRole('dialog', { name: '选择本次续接的供应商' });
  assert.equal(await chooser.getByRole('radio').first().isChecked(), true);
  await chooser.getByText('Codex 原配置', { exact: true }).click();
  assert.equal(await chooser.getByRole('radio').last().isChecked(), true);
  await page.keyboard.press('Escape');
  await chooser.waitFor({ state: 'detached' });
  await routes.getByText('恢复原配置').click();
  await routes.getByText(/已恢复/).waitFor();
  assert.equal((await page.evaluate(() => window.flyade.providers.get())).enabled, false);
  await routes.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('界面语言').selectOption('en');
  let dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.waitFor();
  assert.match(await page.evaluate(() => window.flyade.memory.rules()), /^# FlyADE Memory Rules/);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('capture:result', { error: 'Global notification in Settings' });
  });
  const dialogToast = dialog.getByRole('alert').filter({ hasText: 'Global notification in Settings' });
  await dialogToast.waitFor();
  await dialogToast.getByRole('button', { name: 'Dismiss notification' }).click();
  await dialogToast.waitFor({ state: 'detached' });
  assert.equal(await dialog.isVisible(), true);
  assert.deepEqual(await app.evaluate(() => globalThis.flyadeTrayMenu.items.filter(item => item.id).map(item => item.label)),
    ['Show FlyADE', 'Quit FlyADE']);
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
  assert.equal(await dialog.getByLabel('Hide FlyADE before capturing').count(), 0);
  const captures = join(profile, 'captures');
  const screenshot = join(captures, 'FlyADE-Screenshot-1800000000000.png');
  await mkdir(captures, { recursive: true });
  await writeFile(screenshot, 'test capture');
  await writeFile(join(captures, 'keep.txt'), 'untouched');
  await app.evaluate(({ shell }) => {
    shell.openPath = async path => { globalThis.openedCaptureFolder = path; return ''; };
  });
  await dialog.getByRole('button', { name: 'Open folder', exact: true }).click();
  await dialog.getByRole('button', { name: 'Clear screenshots', exact: true }).click();
  assert.equal(await app.evaluate(() => globalThis.openedCaptureFolder), captures);
  await dialog.getByRole('button', { name: 'Clear screenshots now', exact: true }).click();
  await dialog.getByRole('status').getByText('Removed one screenshot.').waitFor();
  await assert.rejects(readFile(screenshot), { code: 'ENOENT' });
  assert.equal(await readFile(join(captures, 'keep.txt'), 'utf8'), 'untouched');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Open folder', exact: true }).click();
  for (const label of ['Capture', 'AI Memory', 'Settings', 'Attention']) {
    const action = page.locator('.top-actions').getByRole('button', { name: label, exact: true });
    await action.getByText(label, { exact: true }).waitFor();
    assert.equal(await action.locator('svg').count(), 1);
  }
  await page.locator('.app-footer').getByRole('button', { name: 'Project files', exact: true }).waitFor();
  if (windows) {
    await app.evaluate((_electron, fixture) => {
      const fs = process.getBuiltinModule('node:fs');
      const { basename } = process.getBuiltinModule('node:path');
      const access = fs.accessSync;
      fs.accessSync = (file, ...options) => {
        if (typeof file === 'string' && /^codex\.(?:com|exe|bat|cmd)$/i.test(basename(file)) && file !== fixture) {
          throw Object.assign(new Error('Use the local Codex fixture'), { code: 'ENOENT' });
        }
        return access(file, ...options);
      };
      process.getBuiltinModule('node:module').syncBuiltinESMExports();
    }, codexFixture);
    await page.evaluate(async () => {
      const projectId = (await window.flyade.workspace()).projects[0].id;
      await window.flyade.start({ projectId, agent: 'codex', title: 'Composer fixture' });
    });
    await page.getByRole('button', { name: 'Composer fixture · Example' }).click();
  } else {
    await page.getByRole('button', { name: 'Open terminal', exact: true }).click();
    const terminalDialog = page.getByRole('dialog', { name: 'Open terminal' });
    await terminalDialog.getByRole('button', { name: 'Start terminal', exact: true }).click();
  }
  const viewport = page.locator('.xterm .xterm-viewport');
  await viewport.waitFor();
  await viewport.evaluate(node => { node.dataset.originalViewport = 'true'; });
  assert.equal(await viewport.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(255, 252, 246)');
  const originalId = await page.evaluate(async () => (await window.flyade.workspace()).terminals[0].id);
  async function checkCodexColors(composer, history, foreground) {
    if (!windows) return;
    const screen = page.locator('.xterm-screen');
    const until = Date.now() + 6000;
    while (Date.now() < until) {
      const png = (await screen.screenshot()).toString('base64');
      const counts = await app.evaluate(({ nativeImage }, { png, colors }) => {
        const bitmap = nativeImage.createFromBuffer(Buffer.from(png, 'base64')).toBitmap();
        return colors.map(([red, green, blue]) => {
          let count = 0;
          for (let i = 0; i < bitmap.length; i += 4) {
            if (bitmap[i] === blue && bitmap[i + 1] === green && bitmap[i + 2] === red) count++;
          }
          return count;
        });
      }, { png, colors: [composer, history, foreground] });
      if (counts[0] > 100 && counts[1] > 100 && counts[2] > 5) return;
    }
    assert.fail(`Expected Codex colors ${JSON.stringify({ composer, history, foreground })} did not render`);
  }
  await checkCodexColors([244, 241, 236], [249, 246, 241], [47, 53, 45]);
  assert.deepEqual(await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.close();
    const hidden = !window.isDestroyed() && !window.isVisible();
    globalThis.flyadeTrayMenu.getMenuItemById('show').click({}, window, window.webContents);
    return [hidden, window.isVisible()];
  }), [true, true]);
  assert.equal(await page.evaluate(async id => (await window.flyade.attach(id)).running, originalId), true);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await dialog.getByRole('group', { name: 'Terminal appearance' }).getByRole('button', { name: 'Dark' }).click();
  await page.locator('html[data-theme="dark"][data-terminal-theme="dark"]').waitFor();
  assert.equal(await viewport.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(30, 33, 31)');
  assert.equal(await viewport.getAttribute('data-original-viewport'), 'true');
  assert.equal(await page.evaluate(async () => (await window.flyade.workspace()).terminals[0].id), originalId);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await checkCodexColors([57, 59, 57], [66, 68, 66], [238, 236, 229]);
  await page.setViewportSize({ width: 991, height: 680 });
  assert.ok(await page.locator('.top-actions').evaluate(actions =>
    Array.from(actions.children).every(button => button.getBoundingClientRect().right <= innerWidth)));
  await page.setViewportSize({ width: 760, height: 680 });
  await page.locator('.top-actions').getByRole('button', { name: 'Show context' }).waitFor();
  await page.getByRole('button', { name: 'Provider routing' }).click();
  await routes.getByText('Test API').waitFor();
  assert.ok(await routes.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.top-actions button > span:visible').count(), 0);
  assert.ok(await page.locator('.top-actions').evaluate(actions =>
    Array.from(actions.children).every(button => button.getBoundingClientRect().right <= innerWidth)));
  const exited = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.close();
    setTimeout(() => globalThis.flyadeTrayMenu.getMenuItemById('quit').click({}, window, window.webContents), 30);
  });
  await exited;

  page = await open();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.waitFor();
  const restored = await page.evaluate(() => window.flyade.settings());
  assert.deepEqual(restored, { language: 'en', theme: 'dark', terminalTheme: 'dark', shortcut: 'Control+Alt+Shift+8', attentionSound: true });
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Shift+8')), true);
  const clear = dialog.getByRole('button', { name: 'Clear shortcut', exact: true });
  await clear.click();
  await clear.waitFor({ state: 'detached' });
  assert.equal(await dialog.getByRole('button', { name: 'Record capture shortcut' }).textContent(), 'Set shortcut');
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Shift+8')), false);
  await dialog.getByLabel('Display language').selectOption('zh');
  await page.getByRole('dialog', { name: '设置' }).waitFor();
  console.log('Settings smoke passed: native menu removal, tray hide/show and quit, live language, terminal palette, shortcut and persistence.');
} finally {
  await app?.close().catch(() => {});
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
