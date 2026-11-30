import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const base = await mkdtemp(join(tmpdir(), 'flycode-desktop-'));
const dataDir = join(base, 'profile');
const projectDir = join(base, '咖啡 Test');
await mkdir(projectDir);
await mkdir(dataDir);
const artifacts = process.env.FLYCODE_ARTIFACTS;
const executablePath = process.env.FLYCODE_TEST_EXECUTABLE;
let app;
async function open() {
  app = await electron.launch({ executablePath, args: executablePath ? [] : ['.'], env: {
    ...process.env, FLYCODE_DATA_DIR: dataDir, LC_ALL: 'C', LANG: 'C', ZDOTDIR: base,
    CODEX_HOME: join(base, 'codex-history'), CLAUDE_CONFIG_DIR: join(base, 'claude-history'),
    KIMI_CODE_HOME: join(base, 'kimi-history'), COPILOT_HOME: join(base, 'copilot-history'),
    OPENCODE_DB: join(base, 'opencode-history.sqlite'),
  } });
  const window = await app.firstWindow();
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
  window.on('pageerror', error => console.error(error));
  await window.getByText('FlyCode', { exact: true }).first().waitFor();
  return window;
}

try {
  let page = await open();
  await page.getByRole('heading', { name: '打开一个项目' }).waitFor();
  if (artifacts) await page.screenshot({ path: join(artifacts, 'onboarding.png') });
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, projectDir);
  await page.getByRole('button', { name: '打开文件夹' }).click();
  await page.getByRole('heading', { name: '咖啡 Test', exact: true }).waitFor();
  await page.getByRole('button', { name: '项目设置' }).click();
  await page.getByLabel('项目名称').fill('咖啡工坊');
  await page.getByLabel('项目说明').fill('这里负责咖啡菜单。');
  await page.getByRole('button', { name: '保存项目' }).click();
  await page.getByRole('heading', { name: '咖啡工坊', exact: true }).waitFor();
  await page.getByRole('button', { name: '添加记忆' }).click();
  await page.getByLabel('记忆标题').fill('默认规则');
  await page.getByLabel('记忆内容').fill('先检查菜单再修改。');
  await page.getByRole('button', { name: '保存记忆' }).click();
  await page.getByText('默认规则', { exact: true }).waitFor();
  await page.getByRole('button', { name: '预览上下文' }).click();
  const preview = page.getByRole('dialog').locator('pre');
  await preview.getByText('先检查菜单再修改。', { exact: false }).waitFor();
  await page.keyboard.press('Escape');
  if (artifacts) {
    await page.screenshot({ path: join(artifacts, 'project.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(840, 730));
    await page.getByRole('button', { name: '显示上下文' }).click();
    await page.getByText('默认规则', { exact: true }).waitFor();
    await page.screenshot({ path: join(artifacts, 'compact.png') });
    await page.getByRole('button', { name: '关闭侧栏' }).click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 940));
  }
  await page.getByRole('button', { name: '打开终端', exact: true }).first().click();
  await page.locator('.xterm-screen').waitFor();
  const id = await page.evaluate(async () => (await window.flycode.workspace()).terminals[0].id);
  await page.evaluate(id => window.flycode.write(id, "pwd; locale charmap; printf 'WORKBENCH_%s\\n' OK\r"), id);
  await page.waitForFunction(async id => {
    const terminal = await window.flycode.attach(id);
    return terminal.chunks.map(chunk => chunk.data).join('').includes('WORKBENCH_OK');
  }, id);
  const gpuCanvas = page.locator('.xterm-screen > canvas:not([class])');
  await gpuCanvas.waitFor();
  assert.equal(await page.evaluate(() => [...document.fonts].some(font =>
    font.family.replaceAll('"', '') === 'JetBrains Mono' && font.status === 'loaded'
  )), true);
  const cjkReady = () => [...document.fonts].some(font =>
    font.family.replaceAll('"', '') === 'FlyCode Terminal CJK' && font.status === 'loaded'
  );
  await page.waitForFunction(cjkReady);
  assert.equal(await gpuCanvas.evaluate(canvas => {
    const context = canvas.getContext('webgl2');
    if (!context) return false;
    const extension = context.getExtension('WEBGL_lose_context');
    if (extension) extension.loseContext();
    else canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    return true;
  }), true);
  await gpuCanvas.waitFor({ state: 'detached' });
  await page.locator('.xterm-rows').getByText('WORKBENCH_OK', { exact: true }).waitFor();
  await page.locator('.xterm-rows').getByText(/^UTF-8$/i).waitFor({ timeout: 3500 });
  if (artifacts) await page.screenshot({ path: join(artifacts, 'terminal.png') });
  await page.reload();
  await page.locator('.xterm-screen').waitFor();
  assert.equal(await page.evaluate(async id => (await window.flycode.attach(id)).running, id), true);
  await page.getByRole('button', { name: '返回工作台' }).click();
  await page.getByRole('button', { name: '打开终端', exact: true }).click();
  await page.getByRole('button', { name: '分屏查看' }).click();
  assert.equal(await page.locator('.terminal-panes.split .xterm-screen').count(), 2);
  await page.locator('.terminal-panes.split .xterm-screen > canvas:not([class])').nth(1).waitFor();
  if (artifacts) await page.screenshot({ path: join(artifacts, 'split.png') });
  for (const id of await page.evaluate(async () => (await window.flycode.workspace()).terminals.map(item => item.id))) {
    await page.evaluate(id => window.flycode.write(id, 'exit\r'), id);
  }
  await page.getByText('已退出 · 0', { exact: true }).nth(1).waitFor();
  await page.getByRole('button', { name: '返回工作台' }).click();
  const openShell = () => page.getByRole('button', { name: '打开终端', exact: true }).click();
  const backToProject = () => page.getByRole('button', { name: '返回工作台' }).click();
  const split = () => page.getByRole('button', { name: '分屏查看' }).click();
  const shellLabel = number => `终端 ${number} · 咖啡工坊`;
  const rail = page.locator('.running-list');
  const railShell = number => rail.getByRole('button', { name: shellLabel(number) });
  const tabShell = number => page.locator('.terminal-tab-list').getByRole('button', { name: shellLabel(number) });
  const pane = number => page.locator('.terminal-pane').filter({ hasText: shellLabel(number) });
  const currentShell = number => railShell(number).and(rail.locator('[aria-current="true"]'));

  await openShell();
  await backToProject();
  await openShell();
  await split();
  await pane(4).getByRole('button', { name: '结束', exact: true }).click();
  await railShell(4).waitFor({ state: 'detached' });
  await pane(4).waitFor({ state: 'detached', timeout: 4000 });
  await pane(3).waitFor();
  await currentShell(3).waitFor({ timeout: 4000 });

  await backToProject();
  assert.equal(await rail.locator('[aria-current]').count(), 0);
  await openShell();
  await split();
  await pane(3).locator('.xterm-screen').click();
  await currentShell(3).waitFor();
  const railBackground = number => railShell(number).evaluate(button => getComputedStyle(button).backgroundColor);
  assert.notEqual(await railBackground(3), await railBackground(5));
  assert.equal(await tabShell(3).getAttribute('aria-current'), 'true');
  assert.equal(await page.locator('.terminal-pane-header strong').first().textContent(), shellLabel(5));
  await railShell(5).click();
  await currentShell(5).waitFor();
  await tabShell(3).click();
  await currentShell(3).waitFor();
  await pane(5).getByRole('button', { name: '结束', exact: true }).click();
  await pane(5).waitFor({ state: 'detached' });
  await currentShell(3).waitFor();
  await pane(3).getByRole('button', { name: '结束', exact: true }).click();
  await page.locator('.terminal-deck').waitFor({ state: 'detached' });
  await rail.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: '原生历史' }).click();
  await page.getByRole('dialog', { name: '原生会话历史' }).getByRole('button', { name: '关联原生会话' }).click();
  await page.getByLabel('原生会话 ID').fill('12345678-1234-4234-8234-123456789abc');
  await page.getByLabel('会话名称').fill('旧会话');
  await page.getByRole('button', { name: '保存关联' }).click();
  await page.getByText('旧会话', { exact: true }).waitFor();
  await page.getByRole('button', { name: '会话选项' }).click();
  await page.getByRole('button', { name: '标为等我' }).click();
  await page.getByText('等我处理', { exact: true }).first().waitFor();
  await app.close();
  page = await open();
  await page.getByText('默认规则', { exact: true }).waitFor();
  const snapshot = await page.evaluate(() => window.flycode.workspace());
  assert.equal(snapshot.projects[0].name, '咖啡工坊');
  assert.equal(snapshot.sessions[0].attention, true);
  assert.equal(snapshot.sessions[0].nativeId, '12345678-1234-4234-8234-123456789abc');
  await page.getByRole('button', { name: '会话选项' }).click();
  await page.getByRole('button', { name: '交接给另一位 Agent' }).click();
  await page.getByRole('dialog', { name: '交接给另一位 Agent' }).getByRole('radio', { name: /Claude Code/ }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByText('默认规则', { exact: true }).click();
  await page.getByRole('button', { name: '删除记忆' }).click();
  await page.getByRole('dialog', { name: '删除共享记忆' }).getByRole('button', { name: '删除记忆' }).click();
  await page.getByText('还没有项目记忆', { exact: true }).waitFor();
  const movedProject = join(base, 'moved-project');
  await rename(projectDir, movedProject);
  await symlink(movedProject, projectDir);
  const result = await page.evaluate(async projectId => {
    try { await window.flycode.start({ projectId, agent: 'shell' }); }
    catch (error) { return error.message; }
    return null;
  }, snapshot.projects[0].id);
  assert.match(result, /项目文件夹不可用/);
  console.log('Electron smoke passed: onboarding, project, memory context, real PTY, WebGL split panes, shell closure and sidebar selection, context loss fallback, renderer reload, session and attention across restart.');
} finally {
  await app?.close().catch(() => {});
  await rm(base, { recursive: true, force: true, maxRetries: 3 });
}
