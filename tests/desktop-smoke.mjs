import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';

const base = await mkdtemp(join(tmpdir(), 'flycode-desktop-'));
const dataDir = join(base, 'profile');
const projectDir = join(base, '咖啡 Test');
await mkdir(projectDir);
await mkdir(dataDir);
await writeFile(join(dataDir, 'preferences.json'), JSON.stringify({ language: 'zh' }));
const artifacts = process.env.FLYCODE_ARTIFACTS;
const executablePath = process.env.FLYCODE_TEST_EXECUTABLE;
const windows = process.platform === 'win32';
const agentFixture = join(base, 'claude.cmd');
if (windows) {
  await writeFile(agentFixture, '@echo off\r\nif "%~1"=="--version" (echo fixture-cli 1.0.0& exit /b 0)\r\necho AGENT_FIXTURE_READY\r\nset /p reply=\r\nexit /b 0\r\n');
}
let app;
async function open() {
  app = await electron.launch({ executablePath, args: executablePath ? [] : ['.'], env: {
    ...process.env, FLYCODE_DATA_DIR: dataDir, LC_ALL: 'C', LANG: 'C', ZDOTDIR: base,
    CODEX_HOME: join(base, 'codex-history'), CLAUDE_CONFIG_DIR: join(base, 'claude-history'),
    KIMI_CODE_HOME: join(base, 'kimi-history'), COPILOT_HOME: join(base, 'copilot-history'),
    OPENCODE_DB: join(base, 'opencode-history.sqlite'),
    ...(windows ? { PATH: [base, process.env.PATH].join(delimiter) } : {}),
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
  const command = windows
    ? 'Write-Output ("WORKBENCH_" + "OK"); Write-Output ("项" + "目")\r'
    : "pwd; locale charmap; printf 'WORKBENCH_%s\\n' OK\r";
  await page.evaluate(({ id, command }) => window.flycode.write(id, command), { id, command });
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
  await page.locator('.xterm-rows').getByText(windows ? /^项目$/ : /^UTF-8$/i).waitFor({ timeout: 3500 });
  if (windows) {
    const ttyOutput = () => page.evaluate(async id =>
      (await window.flycode.attach(id)).chunks.map(chunk => chunk.data).join(''), id);
    const input = page.locator('.xterm-helper-textarea');
    await input.focus();
    await page.keyboard.type("Write-Output ('FIRST_' + 'LINE')");
    await page.keyboard.press('Control+j');
    await page.keyboard.type("Write-Output ('SECOND_' + 'LINE')");
    await page.keyboard.press('Enter');
    let output = '';
    const until = Date.now() + 6000;
    while (!output.includes('FIRST_LINE\r\nSECOND_LINE') && Date.now() < until) {
      await delay(100);
      output = (await ttyOutput()).replace(/\x1b\[[?0-9;]*[A-Za-z]/g, '');
    }
    assert.match(output, /FIRST_LINE\r\nSECOND_LINE/, 'Ctrl+J should add a line after the first command');
    await app.evaluate(({ clipboard }) => {
      clipboard.writeText = text => { globalThis.flycodeCopiedText = text; };
    });
    const line = await page.locator('.xterm-rows').getByText('SECOND_LINE', { exact: true }).boundingBox();
    assert.ok(line);
    await page.mouse.dblclick(line.x + 8, line.y + line.height / 2);
    await page.keyboard.press('Control+c');
    let copied;
    const copyUntil = Date.now() + 3500;
    while (!copied && Date.now() < copyUntil) {
      copied = await app.evaluate(() => globalThis.flycodeCopiedText);
      if (!copied) await delay(100);
    }
    assert.equal(copied, 'SECOND_LINE');
    await page.mouse.click(line.x + 8, line.y + line.height / 2);
    await page.keyboard.type("Write-Output ('SLEEP_' + 'START'); Start-Sleep -Seconds 20; Write-Output ('SLEEP_' + 'DONE')");
    await page.keyboard.press('Enter');
    await page.locator('.xterm-rows').getByText('SLEEP_START', { exact: true }).waitFor();
    await page.keyboard.press('Control+c');
    const promptAfterInterrupt = /SLEEP_START\r\n[\s\S]*PS [^\r\n]+> *$/;
    const interruptUntil = Date.now() + 6000;
    do {
      output = (await ttyOutput()).replace(/\x1b\[[?0-9;]*[A-Za-z]/g, '');
      if (promptAfterInterrupt.test(output)) break;
      await delay(100);
    } while (Date.now() < interruptUntil);
    assert.match(output.slice(-1000), promptAfterInterrupt, 'Ctrl+C should return to the PowerShell prompt');
    await page.keyboard.type("Write-Output ('INTERRUPT_' + 'OK')");
    await page.keyboard.press('Enter');
    await page.locator('.xterm-rows').getByText('INTERRUPT_OK', { exact: true }).waitFor({ timeout: 6000 });
    assert.doesNotMatch(await ttyOutput(), /SLEEP_DONE/);
  }
  if (artifacts) await page.screenshot({ path: join(artifacts, 'terminal.png') });
  await page.reload();
  await page.locator('.xterm-screen').waitFor();
  assert.equal(await page.evaluate(async id => (await window.flycode.attach(id)).running, id), true);
  await page.getByRole('button', { name: '返回工作台' }).click();
  await page.getByRole('button', { name: '打开终端', exact: true }).click();
  const shellTab = label => page.locator('.terminal-tab-list').getByRole('button', { name: label });
  const terminalCanvas = label => page.getByLabel(label, { exact: true }).locator('.xterm-screen > canvas:not([class])');
  const firstShell = '终端 1 · 咖啡工坊';
  const secondShell = '终端 2 · 咖啡工坊';
  await terminalCanvas(secondShell).waitFor();
  const canvas = await terminalCanvas(secondShell).elementHandle();
  const size = await canvas.evaluate(element => [element.width, element.height]);
  await shellTab(firstShell).click();
  await terminalCanvas(firstShell).waitFor();
  await shellTab(secondShell).click();
  await terminalCanvas(secondShell).waitFor();
  assert.ok(await terminalCanvas(secondShell).evaluate((element, original) => element === original, canvas),
    'Switching back to a running terminal should reuse its WebGL canvas');
  assert.deepEqual(await canvas.evaluate(element => [element.width, element.height]), size);
  await page.getByRole('button', { name: '分屏查看' }).click();
  assert.equal(await page.locator('.terminal-panes.split .xterm-screen:visible').count(), 2);
  await page.locator('.terminal-panes.split .xterm-screen > canvas:not([class])').nth(1).waitFor();
  if (artifacts) await page.screenshot({ path: join(artifacts, 'split.png') });
  const activeIds = await page.evaluate(async () => (await window.flycode.workspace()).terminals
    .filter(item => item.running).map(item => item.id));
  assert.equal(activeIds.length, 2);
  const exitShell = id => page.evaluate(({ id, command }) => window.flycode.write(id, command),
    { id, command: windows ? 'exit 0\r' : 'exit\r' });
  const [otherShell, activeShell] = activeIds;
  await exitShell(activeShell);
  await page.locator('.terminal-pane').filter({ hasText: '终端 2 · 咖啡工坊' }).waitFor({ state: 'detached', timeout: 6000 });
  await page.locator('.terminal-pane').filter({ hasText: '终端 1 · 咖啡工坊' }).waitFor();
  await page.locator('.terminal-tab-list').getByRole('button', { name: '终端 1 · 咖啡工坊' }).and(page.locator('[aria-current="true"]')).waitFor();
  await exitShell(otherShell);
  const shellOutput = async () => page.evaluate(ids => Promise.all(ids.map(id => window.flycode.attach(id))), activeIds);
  let states = await shellOutput();
  const deadline = Date.now() + 10000;
  while (states.some(item => item.running) && Date.now() < deadline) {
    await delay(100);
    states = await shellOutput();
  }
  assert.deepEqual(states.map(item => [item.running, item.exitCode]), [[false, 0], [false, 0]],
    JSON.stringify(states.map(({ title, chunks }) => ({ title, output: chunks.map(chunk => chunk.data).join('').slice(-1200) }))));
  await page.locator('.terminal-deck').waitFor({ state: 'detached', timeout: 6000 });
  await page.getByRole('heading', { name: '咖啡工坊', exact: true }).waitFor();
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
  const firstPane = await pane(5).boundingBox();
  const secondPane = await pane(3).boundingBox();
  assert.ok(firstPane.x < secondPane.x || firstPane.y < secondPane.y, 'Split panes should retain their positions when focus changes');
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
  if (windows) {
    // Route launches through a local CLI fixture while keeping the Windows registry intact.
    await app.evaluate((_electron, fixture) => {
      const fs = process.getBuiltinModule('node:fs');
      const { basename } = process.getBuiltinModule('node:path');
      const { syncBuiltinESMExports } = process.getBuiltinModule('node:module');
      const access = fs.accessSync;
      fs.accessSync = (file, ...options) => {
        if (typeof file === 'string' && /^claude\.(?:com|exe|bat|cmd)$/i.test(basename(file)) && file !== fixture) {
          throw Object.assign(new Error('Use the local Agent fixture'), { code: 'ENOENT' });
        }
        return access(file, ...options);
      };
      syncBuiltinESMExports();
    }, agentFixture);
    const liveRail = page.locator('.running-list');
    const launchFixture = async title => {
      const id = await page.evaluate(({ projectId, title }) => window.flycode.start({ projectId, title, agent: 'claude' }),
        { projectId: snapshot.projects[0].id, title });
      await liveRail.getByRole('button', { name: `${title} · 咖啡工坊` }).click();
      await page.locator('.terminal-pane-header').getByText(`${title} · 咖啡工坊`, { exact: true }).waitFor();
      const until = Date.now() + 8000;
      while (!await page.evaluate(async id => (await window.flycode.attach(id))?.chunks.map(chunk => chunk.data).join('').includes('AGENT_FIXTURE_READY'), id)) {
        if (Date.now() >= until) throw new Error('Agent fixture did not start');
        await delay(100);
      }
      return id;
    };
    await openShell();
    const stoppedId = await launchFixture('停止测试');
    await split();
    const stoppedPane = page.locator('.terminal-pane').filter({ hasText: '停止测试 · 咖啡工坊' });
    await stoppedPane.getByRole('button', { name: '结束', exact: true }).click();
    await stoppedPane.waitFor({ state: 'detached', timeout: 6000 });
    await liveRail.getByRole('button', { name: shellLabel(1) }).and(liveRail.locator('[aria-current="true"]')).waitFor();
    await page.locator('.terminal-pane').getByRole('button', { name: '结束', exact: true }).click();
    await page.locator('.terminal-deck').waitFor({ state: 'detached' });
    const stopDeadline = Date.now() + 5000;
    while (await page.evaluate(async id => (await window.flycode.attach(id))?.running, stoppedId)) {
      if (Date.now() >= stopDeadline) throw new Error('Stopped Agent fixture is still running');
      await delay(100);
    }

    const otherProject = join(base, '备用项目');
    await mkdir(otherProject);
    await writeFile(join(otherProject, 'terminal-test.txt'), 'File editor beside the terminal.\n');
    const otherId = await page.evaluate(async path => {
      const project = await window.flycode.openProject(path);
      return window.flycode.start({ projectId: project.id, agent: 'shell' });
    }, otherProject);
    const otherLabel = '终端 2 · 备用项目';
    const otherTab = liveRail.getByRole('button', { name: otherLabel });
    await otherTab.click();
    await page.getByRole('button', { name: '项目文件', exact: true }).click();
    await terminalCanvas(otherLabel).waitFor();
    const otherCanvas = await terminalCanvas(otherLabel).elementHandle();
    await page.getByText('terminal-test.txt', { exact: true }).click();
    await page.locator('.monaco-editor').waitFor();
    await terminalCanvas(otherLabel).waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '返回终端', exact: true }).click();
    await terminalCanvas(otherLabel).waitFor();
    const id = await launchFixture('自然退出测试');
    await page.evaluate(id => window.flycode.write(id, 'done\r'), id);
    await otherTab.and(liveRail.locator('[aria-current="true"]')).waitFor({ timeout: 6000 });
    await terminalCanvas(otherLabel).waitFor();
    assert.ok(await terminalCanvas(otherLabel).evaluate((element, original) => element === original, otherCanvas),
      'Switching across projects should preserve the other terminal canvas');
    await exitShell(otherId);
    await page.locator('.terminal-deck').waitFor({ state: 'detached', timeout: 6000 });
    await page.getByRole('button', { name: '咖啡工坊', exact: true }).click();
    const row = page.locator('.session-row').filter({ hasText: '自然退出测试' });
    await row.getByRole('button', { name: '会话选项' }).click();
    await row.getByRole('button', { name: '查看终端输出' }).click();
    await page.getByText('已退出 · 0', { exact: true }).waitFor();
    assert.ok(await page.evaluate(async id => (await window.flycode.attach(id)).chunks.map(chunk => chunk.data).join('').includes('AGENT_FIXTURE_READY'), id));
    await backToProject();
    console.log('Agent terminal closes on stop and natural exit, switches across projects, and retains output in session history.');
  }
  await page.getByRole('navigation', { name: '本地项目' }).getByRole('button', { name: '咖啡工坊', exact: true }).click();
  await page.getByRole('button', { name: '项目设置', exact: true }).click();
  await page.getByRole('button', { name: '移除项目', exact: true }).click();
  const removeProject = page.getByRole('dialog', { name: '移除项目', exact: true });
  await removeProject.getByRole('button', { name: '确认移除', exact: true }).click();
  await removeProject.waitFor({ state: 'detached' });
  const railProject = page.getByRole('navigation', { name: '本地项目' }).getByRole('button', { name: '咖啡工坊', exact: true });
  await railProject.waitFor({ state: 'detached' });
  assert.ok(!(await page.evaluate(() => window.flycode.workspace())).sessions.some(row => row.projectId === snapshot.projects[0].id));
  assert.equal((await page.evaluate(path => window.flycode.openProject(path), projectDir)).id, snapshot.projects[0].id);
  await railProject.click();
  await page.getByText('旧会话', { exact: true }).waitFor();

  const movedProject = join(base, 'moved-project');
  await rename(projectDir, movedProject);
  await symlink(movedProject, projectDir, windows ? 'junction' : 'dir');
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
