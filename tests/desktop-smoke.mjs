import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';

const base = await mkdtemp(join(tmpdir(), 'flyade-desktop-'));
const dataDir = join(base, 'profile');
const projectDir = join(base, '咖啡 Test');
const downloads = join(base, 'Downloads');
const desktop = join(base, 'Desktop');
await mkdir(projectDir);
const projectGit = (...args) => execFileSync('git', ['-C', projectDir, ...args], { windowsHide: true });
projectGit('init', '-q');
projectGit('-c', 'user.name=FlyADE', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Initial commit', '--allow-empty');
const initialBranch = projectGit('symbolic-ref', 'HEAD').toString().trim();
const sessionBase = projectGit('-c', 'user.name=FlyADE', '-c', 'user.email=test@example.invalid', 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Remote session base').toString().trim();
projectGit('update-ref', 'refs/heads/feature/session-base', 'HEAD');
projectGit('update-ref', 'refs/remotes/origin/feature/session-base', sessionBase);
projectGit('update-ref', 'refs/remotes/upstream/main', 'HEAD');
await mkdir(dataDir);
await mkdir(downloads);
await mkdir(desktop);
await writeFile(join(downloads, '下载示例.txt'), 'Downloaded file');
await writeFile(join(desktop, '桌面示例.txt'), 'Desktop file');
await writeFile(join(dataDir, 'preferences.json'), JSON.stringify({ language: 'zh' }));
const artifacts = process.env.FLYADE_ARTIFACTS;
const executablePath = process.env.FLYADE_TEST_EXECUTABLE;
const windows = process.platform === 'win32';
const agentFixture = join(base, 'claude.cmd');
if (windows) {
  await writeFile(agentFixture, [
    '@echo off',
    'if "%~1"=="--version" (echo fixture-cli 1.0.0& exit /b 0)',
    'echo AGENT_FIXTURE_READY',
    'set /p reply=',
    'if /I "%reply%"=="deliver-live" (',
    '  >session-report.md echo Agent delivery',
    '  >>"%FLYADE_AGENT_EVENTS%" echo completed',
    '  set /p next=',
    ')',
    'if /I "%reply%"=="deliver" (',
    '  mkdir .deliverables',
    '  >.deliverables\\agent-report.md echo Agent delivery',
    '  >>"%FLYADE_AGENT_EVENTS%" echo completed',
    ')',
    'exit /b 0',
    '',
  ].join('\r\n'));
}
let app;
async function open() {
  app = await electron.launch({ executablePath, args: executablePath ? [] : ['.'], env: {
    ...process.env, FLYADE_DATA_DIR: dataDir, LC_ALL: 'C', LANG: 'C', ZDOTDIR: base, HOME: base,
    CODEX_HOME: join(base, 'codex-history'), CLAUDE_CONFIG_DIR: join(base, 'claude-history'),
    KIMI_CODE_HOME: join(base, 'kimi-history'), COPILOT_HOME: join(base, 'copilot-history'),
    OPENCODE_DB: join(base, 'opencode-history.sqlite'),
    PI_CODING_AGENT_DIR: join(base, 'pi-history'),
    ...(windows ? { PATH: [base, process.env.PATH].join(delimiter) } : {}),
  } });
  const window = await app.firstWindow();
  await app.evaluate(({ app, dialog }, paths) => {
    app.setPath('downloads', paths.downloads);
    app.setPath('desktop', paths.desktop);
    dialog.showMessageBoxSync = () => 1;
  }, { downloads, desktop });
  window.on('pageerror', error => console.error(error));
  await window.getByText('FlyADE', { exact: true }).first().waitFor();
  return window;
}

try {
  let page = await open();
  const openProjectHome = () => page.getByRole('navigation', { name: '本地项目' })
    .getByRole('button', { name: '咖啡工坊', exact: true }).click();
  await page.getByRole('heading', { name: '打开一个项目' }).waitFor();
  assert.equal(await page.locator('link[rel="modulepreload"][href*="xterm-runtime-"]').count(), 0);
  if (artifacts) await page.screenshot({ path: join(artifacts, 'onboarding.png') });
  const initialSize = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const size = window.getSize();
    window.setSize(900, 600);
    return size;
  });
  await page.getByRole('button', { name: /本机 Agent/ }).first().click();
  const agentsDialog = page.getByRole('dialog', { name: '本机 Agent' });
  const agentsViewport = agentsDialog.getByRole('region', { name: '本机 Agent 列表' });
  await agentsViewport.waitFor({ timeout: 4000 });
  await agentsDialog.locator('.scroll-area-thumb').waitFor();
  assert.equal(await agentsDialog.evaluate(dialog => getComputedStyle(dialog).overflowY), 'hidden');
  assert.equal(await agentsViewport.evaluate(viewport => getComputedStyle(viewport).scrollbarWidth), 'none');
  const refreshAgents = agentsDialog.getByRole('button', { name: '重新检测', exact: true });
  const refreshPosition = await refreshAgents.boundingBox();
  await agentsViewport.hover();
  await page.mouse.wheel(0, 1200);
  await page.waitForFunction(() => document.querySelector('.agents-scroll .scroll-area-viewport')?.scrollTop > 0);
  assert.deepEqual(await refreshAgents.boundingBox(), refreshPosition);
  await page.keyboard.press('Escape');
  await agentsDialog.waitFor({ state: 'hidden' });
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), initialSize);
  if (windows) {
    const command = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
    await copyFile(command, join(base, 'git.exe'));
    await app.evaluate(({ app, shell }, command) => {
      const require = process.getBuiltinModule('module').createRequire(`${app.getAppPath()}/package.json`);
      const { ChildProcess } = require('node:child_process');
      const spawn = ChildProcess.prototype.spawn;
      const openExternal = shell.openExternal;
      const fixture = { gitReady: false, opened: null };
      globalThis.flyadeInstallFixture = fixture;
      ChildProcess.prototype.spawn = function (options) {
        if (!/[\\/]git\.exe$/i.test(options.file) || !options.args.includes('--version')) return spawn.call(this, options);
        const args = fixture.gitReady ? ['echo', 'git version 2.50.0'] : ['exit', '1'];
        return spawn.call(this, { ...options, file: command, args: [command, '/d', '/c', ...args] });
      };
      shell.openExternal = async url => { fixture.opened = url; };
      fixture.restore = () => {
        ChildProcess.prototype.spawn = spawn;
        shell.openExternal = openExternal;
      };
      const { Terminals } = require('./desktop/terminals.mjs');
      const start = Terminals.prototype.start;
      let attempt = 0;
      Terminals.prototype.start = function (options) {
        if (options.title !== 'ZCode' || options.projectId !== null) return start.call(this, options);
        // Replace the network build. Leave the real PTY, launcher publish and detection in place.
        const script = ++attempt === 1 ? 'Write-Output "ZCODE_FIXTURE_FAILED"; exit 19' : `
          $ErrorActionPreference = 'Stop'
          $folder = 'source/apps/zcode-cli/packages/cli/dist'
          New-Item -Force -ItemType Directory -Path $folder | Out-Null
          Set-Content -Encoding Ascii -Path "$folder/zcode.cjs" -Value 'console.log("fixture-zcode 1.2.3")'
          Write-Output 'ZCODE_FIXTURE_INSTALLED'`;
        const args = ['-NoLogo', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
        return start.call(this, { ...options, args });
      };
    }, command);
    const showAgents = page.getByRole('button', { name: /本机 Agent/ }).first();
    const agentDialog = page.getByRole('dialog', { name: '本机 Agent' });
    const zcodeRow = agentDialog.locator('.agents-status > div').filter({ hasText: 'ZCode' });
    const install = page.locator('.terminal-pane[data-position="1"]').filter({ hasText: '安装 ZCode' });
    await showAgents.click();
    assert.equal(await agentDialog.getByRole('button', { name: '安装', exact: true }).count(), 10);
    await zcodeRow.getByRole('button', { name: '安装', exact: true }).click();
    const requirements = page.getByRole('dialog', { name: 'ZCode 安装环境未就绪' });
    await requirements.getByText(/无法运行 Git/).waitFor();
    assert.equal(await page.evaluate(async () => (await window.flyade.workspace()).terminals.length), 0);
    await requirements.getByRole('button', { name: '下载 FlyEnv' }).click();
    assert.equal(await app.evaluate(() => globalThis.flyadeInstallFixture.opened), 'https://flyenv.com/download');
    await app.evaluate(() => { globalThis.flyadeInstallFixture.gitReady = true; });
    await requirements.getByRole('button', { name: '重新检测并安装' }).click();
    await install.getByRole('status').getByText('安装失败 · 退出码 19').waitFor({ timeout: 45000 });
    await showAgents.click();
    await zcodeRow.getByRole('button', { name: '安装日志', exact: true }).click();
    await install.getByRole('status').getByText('安装失败 · 退出码 19').waitFor();
    await showAgents.click();
    await zcodeRow.getByRole('button', { name: '安装', exact: true }).click();
    await install.getByRole('status').getByText('安装完成，已检测到 CLI').waitFor({ timeout: 45000 });
    const result = await page.evaluate(async () => {
      const state = await window.flyade.workspace();
      const terminal = state.terminals.findLast(item => item.installation?.agent === 'zcode');
      return { terminal: await window.flyade.attach(terminal.id), agent: state.agents.find(item => item.id === 'zcode') };
    });
    assert.match(result.terminal.chunks.map(chunk => chunk.data).join(''), /ZCODE_FIXTURE_INSTALLED/);
    assert.equal(result.agent.available, true);
    assert.equal(result.agent.version, 'fixture-zcode 1.2.3');
    assert.equal(result.agent.path, join(dataDir, 'agent-bin', 'zcode.cmd'));
    await app.evaluate(() => { globalThis.flyadeInstallFixture.restore(); });
    await rm(join(base, 'git.exe'));
    await page.locator('.sidebar').getByRole('button', { name: '工作台', exact: true }).click();
  }
  const footerFolders = page.locator('.app-footer .footer-files');
  assert.deepEqual(await footerFolders.allTextContents(), ['截图文件', '下载', '桌面']);
  await page.getByRole('button', { name: '截图文件', exact: true }).click();
  await page.getByRole('tree', { name: '截图文件树' }).waitFor();
  await page.getByRole('button', { name: '下载', exact: true }).click();
  const downloadsTree = page.getByRole('tree', { name: '下载文件树' });
  await downloadsTree.getByRole('treeitem', { name: '下载示例.txt' }).waitFor();
  await page.getByRole('button', { name: '新建文件夹', exact: true }).click();
  const newFolder = page.getByRole('dialog', { name: '新建文件夹' });
  await newFolder.getByLabel('名称').fill('测试目录');
  await newFolder.getByRole('button', { name: '创建', exact: true }).click();
  await downloadsTree.getByRole('treeitem', { name: '测试目录' }).waitFor();
  assert.ok((await stat(join(downloads, '测试目录'))).isDirectory());
  await downloadsTree.getByRole('treeitem', { name: '下载示例.txt' }).click({ modifiers: ['ControlOrMeta'] });
  assert.equal(await downloadsTree.getByRole('treeitem', { selected: true }).count(), 2);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Backspace' : 'Delete');
  const trashDialog = page.getByRole('dialog', { name: '移到废纸篓' });
  await trashDialog.getByRole('button', { name: '移到废纸篓', exact: true }).click();
  await trashDialog.waitFor({ state: 'detached' });
  await assert.rejects(stat(join(downloads, '下载示例.txt')), { code: 'ENOENT' });
  await assert.rejects(stat(join(downloads, '测试目录')), { code: 'ENOENT' });
  await writeFile(join(downloads, '下载示例.txt'), 'Downloaded file');
  await page.getByRole('button', { name: '桌面', exact: true }).click();
  await page.getByRole('tree', { name: '桌面文件树' }).getByRole('treeitem', { name: '桌面示例.txt' }).waitFor();
  assert.equal(await downloadsTree.count(), 0);
  await page.getByRole('button', { name: '关闭文件栏', exact: true }).click();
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
  const previewPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=', 'base64');
  const logoUrl = 'https://markdown-preview.example/logo.png';
  await page.route(logoUrl, route => route.fulfill({ contentType: 'image/png', body: previewPng }));
  await writeFile(join(projectDir, 'preview image.png'), previewPng);
  await mkdir(join(projectDir, '参考 资料'));
  await writeFile(join(projectDir, 'preview.md'), [
    '# 预览验证', '**正文**', '', 'FlyEnv 表情 :rocket:', '', '| 列名 |', '| --- |', '| 示例 |', '',
    `<div align="center" onclick="void 0"><h2>HTML 小标题</h2><img src="${logoUrl}" alt="远程图片"></div>`, '',
    '![本地图片](./preview%20image.png)', '',
  ].join('\n'));
  await page.getByRole('button', { name: '项目文件', exact: true }).click();
  for (const [label, path] of [
    ['项目根目录', projectDir],
    ['参考 资料', join(projectDir, '参考 资料')],
    ['preview image.png', join(projectDir, 'preview image.png')],
  ]) {
    await app.evaluate(({ clipboard }) => {
      const original = clipboard.writeText;
      globalThis.copiedPath = null;
      clipboard.writeText = async text => {
        clipboard.writeText = original;
        globalThis.copiedPath = text;
      };
    });
    await page.getByRole('treeitem', { name: label, exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: '复制路径', exact: true }).click({ timeout: 3000 });
    await page.getByText('已复制路径', { exact: true }).waitFor();
    assert.equal(await app.evaluate(() => globalThis.copiedPath), await realpath(path));
  }
  await page.getByRole('treeitem', { name: 'preview.md', exact: true }).click();
  await page.keyboard.press('F5');
  const copyDialog = page.getByRole('dialog', { name: '复制到文件夹' });
  const copyField = copyDialog.getByRole('textbox', { name: '名称' });
  const assertCopySelection = async () => {
    await copyField.waitFor();
    assert.deepEqual(await copyField.evaluate(input => [
      document.activeElement === input, input.value, input.selectionStart, input.selectionEnd,
    ]), [true, 'preview.md', 0, 'preview'.length]);
  };
  await assertCopySelection();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: '复制冲突' }).getByRole('button', { name: '改名' }).click();
  await assertCopySelection();
  await page.keyboard.insertText('副本');
  await page.keyboard.press('Enter');
  await page.getByRole('treeitem', { name: '副本.md', exact: true }).waitFor();
  assert.deepEqual(await readFile(join(projectDir, '副本.md')), await readFile(join(projectDir, 'preview.md')));
  const markdownModes = page.getByRole('group', { name: 'Markdown 查看模式' });
  const markdownSource = markdownModes.getByRole('button', { name: '源码', exact: true });
  const markdownEditor = page.locator('.files-monaco');
  const markdownPreview = page.locator('article.files-markdown-preview');
  await markdownSource.waitFor();
  assert.equal(await markdownSource.getAttribute('aria-pressed'), 'true');
  await markdownEditor.waitFor();
  await markdownModes.getByRole('button', { name: '分栏', exact: true }).click();
  await markdownPreview.getByRole('heading', { name: '预览验证', exact: true }).waitFor();
  assert.equal(await markdownEditor.isVisible(), true);
  assert.equal(await markdownPreview.locator('strong').textContent(), '正文');
  await markdownPreview.getByText('FlyEnv 表情 🚀', { exact: true }).waitFor({ timeout: 6000 });
  await markdownPreview.getByRole('cell', { name: '示例', exact: true }).waitFor();
  await markdownPreview.getByRole('heading', { name: 'HTML 小标题', exact: true }).waitFor({ timeout: 6000 });
  assert.equal(await markdownPreview.locator('[align="center"]').getAttribute('onclick'), null);
  await page.waitForFunction(() => ['远程图片', '本地图片'].every(alt =>
    document.querySelector(`.files-markdown-preview img[alt="${alt}"]`)?.naturalWidth === 1));
  await markdownModes.getByRole('button', { name: '预览', exact: true }).click();
  await markdownEditor.waitFor({ state: 'hidden' });
  assert.equal(await markdownPreview.isVisible(), true);
  await markdownSource.click();
  await markdownEditor.waitFor();
  await markdownPreview.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '关闭 preview.md', exact: true }).click();
  await page.getByRole('button', { name: '关闭文件栏', exact: true }).click();
  await page.unroute(logoUrl);
  if (windows) {
    const putClipboard = paths => app.evaluate(({ clipboard }, paths) => {
      const { pathToFileURL } = process.getBuiltinModule('node:url');
      const read = clipboard.read;
      clipboard.read = async () => {
        clipboard.read = read;
        const list = paths.map(path => pathToFileURL(path).href).join('\r\n');
        return [{ types: ['text/uri-list'], getType: async () => new Blob([list]) }];
      };
    }, paths);
    const pasteFromSystem = async paths => {
      await putClipboard(paths);
      await page.locator('.files-root-label').click();
      await page.keyboard.press('Control+Shift+v');
    };
    const incoming = [join(downloads, '下载示例.txt'), join(desktop, '桌面示例.txt')];
    await page.getByRole('button', { name: '项目文件', exact: true }).click();
    await putClipboard(incoming);
    await page.locator('.files-root-label').click();
    await page.keyboard.press('Control+v');
    const projectTree = page.getByRole('tree', { name: '项目文件树' });
    for (const name of ['下载示例.txt', '桌面示例.txt']) {
      await projectTree.getByRole('treeitem', { name, exact: true }).waitFor();
      assert.ok((await stat(join(projectDir, name))).isFile());
    }

    await pasteFromSystem([incoming[0]]);
    const copyName = page.getByRole('dialog', { name: '复制到文件夹' });
    const copyNameField = copyName.getByRole('textbox', { name: '名称' });
    await copyNameField.waitFor();
    await page.keyboard.insertText('重新命名');
    assert.equal(await copyNameField.inputValue(), '重新命名.txt');
    await page.keyboard.press('Enter');
    await projectTree.getByRole('treeitem', { name: '重新命名.txt', exact: true }).waitFor();
    assert.equal(await readFile(join(projectDir, '重新命名.txt'), 'utf8'), 'Downloaded file');

    await writeFile(incoming[0], 'New download');
    await writeFile(incoming[1], 'New desktop');
    const conflict = page.getByRole('dialog', { name: '复制冲突' });
    await pasteFromSystem(incoming);
    await conflict.getByRole('button', { name: '跳过', exact: true }).click();
    await conflict.getByText('桌面示例.txt', { exact: true }).waitFor();
    await conflict.getByRole('button', { name: '覆盖', exact: true }).click();
    await page.getByText('已复制 1 项', { exact: true }).waitFor();
    assert.equal(await readFile(join(projectDir, '下载示例.txt'), 'utf8'), 'Downloaded file');
    assert.equal(await readFile(join(projectDir, '桌面示例.txt'), 'utf8'), 'New desktop');

    await writeFile(incoming[1], 'Newer desktop');
    await pasteFromSystem(incoming);
    await conflict.getByRole('button', { name: '全部跳过' }).click();
    await page.getByText('已跳过所有同名项。', { exact: true }).waitFor();
    assert.equal(await readFile(join(projectDir, '桌面示例.txt'), 'utf8'), 'New desktop');

    await pasteFromSystem(incoming);
    await conflict.getByRole('button', { name: '全部覆盖' }).click();
    await page.getByText('已复制 2 项', { exact: true }).waitFor();
    assert.equal(await readFile(join(projectDir, '下载示例.txt'), 'utf8'), 'New download');
    assert.equal(await readFile(join(projectDir, '桌面示例.txt'), 'utf8'), 'Newer desktop');

    await page.getByRole('button', { name: '新建文件夹', exact: true }).click();
    await newFolder.getByRole('textbox', { name: '名称' }).fill('批量副本');
    await newFolder.getByRole('button', { name: '创建', exact: true }).click();
    const copies = projectTree.getByRole('treeitem', { name: '批量副本' });
    await copies.waitFor();
    const downloadRow = projectTree.getByRole('treeitem', { name: '下载示例.txt', exact: true });
    const desktopRow = projectTree.getByRole('treeitem', { name: '桌面示例.txt', exact: true });
    const renameRow = projectTree.getByRole('treeitem', { name: '重新命名.txt', exact: true });
    const selectedRows = projectTree.getByRole('treeitem', { selected: true });
    await page.locator('.files-root-label').click();
    await downloadRow.click({ modifiers: ['Control'] });
    await renameRow.click({ modifiers: ['Shift'] });
    assert.equal(await selectedRows.count(), 3);
    await desktopRow.click({ modifiers: ['Shift'] });
    assert.deepEqual(await selectedRows.allTextContents(), ['下载示例.txt', '桌面示例.txt']);
    await page.keyboard.press('Shift+ArrowUp');
    assert.deepEqual(await selectedRows.allTextContents(), ['下载示例.txt']);
    await renameRow.click({ modifiers: ['Control'] });
    assert.deepEqual(await selectedRows.allTextContents(), ['下载示例.txt', '重新命名.txt']);
    await renameRow.click({ modifiers: ['Control'] });
    await desktopRow.click({ modifiers: ['Control'] });
    assert.deepEqual(await selectedRows.allTextContents(), ['下载示例.txt', '桌面示例.txt']);
    await page.keyboard.press('Control+c');
    await copies.click();
    await page.keyboard.press('Control+v');
    await projectTree.getByRole('treeitem', { name: '桌面示例.txt', exact: true }).nth(1).waitFor();
    assert.equal(await readFile(join(projectDir, '批量副本', '下载示例.txt'), 'utf8'), 'New download');
    assert.equal(await readFile(join(projectDir, '批量副本', '桌面示例.txt'), 'utf8'), 'Newer desktop');
    await page.getByRole('button', { name: '关闭文件栏', exact: true }).click();
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600));
  await page.getByRole('button', { name: /启动会话/ }).click();
  const launchDialog = page.getByRole('dialog', { name: '启动 Agent' });
  const launchViewport = launchDialog.getByRole('region', { name: '会话启动选项' });
  await launchDialog.locator('.scroll-area-thumb').waitFor();
  assert.equal(await launchDialog.evaluate(dialog => getComputedStyle(dialog).overflowY), 'hidden');
  const launchButton = launchDialog.getByRole('button', { name: '启动会话', exact: true });
  const launchPosition = await launchButton.boundingBox();
  await launchViewport.hover();
  await page.mouse.wheel(0, 900);
  await page.waitForFunction(() => document.querySelector('.launch-scroll .scroll-area-viewport')?.scrollTop > 0);
  assert.deepEqual(await launchButton.boundingBox(), launchPosition);
  const optionalWorktree = launchDialog.getByRole('checkbox', { name: '新建 Git worktree' });
  const optionalBranch = launchDialog.getByRole('group', { name: '基准分支' });
  assert.equal(await optionalBranch.count(), 0);
  await optionalWorktree.check();
  await optionalBranch.waitFor({ timeout: 6000 });
  assert.equal(await optionalBranch.getByRole('radio', { checked: true }).inputValue(), initialBranch);
  const localBranches = optionalBranch.locator('summary').filter({ hasText: /^本地分支$/ }).locator('..');
  const localFeature = localBranches.getByText('feature', { exact: true });
  await localFeature.click();
  const localBase = localBranches.getByRole('radio', { name: 'session-base', exact: true });
  await localBase.check();
  assert.equal(await localBase.inputValue(), 'refs/heads/feature/session-base');
  await localFeature.click();
  assert.equal(await optionalBranch.locator('input:checked').inputValue(), 'refs/heads/feature/session-base');
  await optionalWorktree.uncheck();
  await optionalBranch.waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), initialSize);
  await page.getByRole('button', { name: '添加记忆' }).click();
  await page.getByLabel('记忆标题').fill('默认规则');
  await page.getByLabel('记忆内容').fill(`先检查菜单再修改。\n${'逐项检查项目说明。\n'.repeat(50)}`);
  await page.getByRole('button', { name: '保存记忆' }).click();
  await page.getByText('默认规则', { exact: true }).waitFor();
  await page.getByRole('button', { name: '预览上下文' }).click();
  const contextDialog = page.getByRole('dialog', { name: '项目上下文', exact: true });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600));
  const preview = contextDialog.locator('pre');
  await contextDialog.locator('pre[aria-busy="false"]').waitFor();
  assert.doesNotMatch(await preview.textContent(), /先检查菜单再修改。/);
  await contextDialog.getByRole('checkbox', { name: '默认规则', exact: true }).check();
  await preview.getByText('先检查菜单再修改。', { exact: false }).waitFor();
  const contextViewport = contextDialog.getByRole('region', { name: '项目上下文' });
  await contextViewport.waitFor({ timeout: 4000 });
  await contextDialog.locator('.scroll-area-thumb').waitFor();
  assert.equal(await contextDialog.evaluate(dialog => getComputedStyle(dialog).overflowY), 'hidden');
  assert.equal(await contextViewport.evaluate(viewport => getComputedStyle(viewport).scrollbarWidth), 'none');
  assert.equal(await preview.evaluate(element => getComputedStyle(element).overflowY), 'visible');
  const copyContext = contextDialog.getByRole('button', { name: '复制上下文' });
  const copyPosition = await copyContext.boundingBox();
  await contextViewport.hover();
  await page.mouse.wheel(0, 600);
  await page.waitForFunction(() => document.querySelector('dialog[open] .scroll-area-viewport')?.scrollTop > 0);
  assert.deepEqual(await copyContext.boundingBox(), copyPosition);
  await copyContext.click();
  await contextDialog.getByRole('button', { name: '已复制' }).waitFor();
  await page.keyboard.press('Escape');
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), initialSize);
  if (artifacts) {
    await page.screenshot({ path: join(artifacts, 'project.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(840, 730));
    await page.getByRole('button', { name: '显示上下文' }).click();
    await page.getByText('默认规则', { exact: true }).waitFor();
    await page.screenshot({ path: join(artifacts, 'compact.png') });
    await page.getByRole('button', { name: '关闭侧栏' }).click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 940));
  }
  const openShell = async ({ worktree = false } = {}) => {
    await page.getByRole('button', { name: '打开终端', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '打开终端' });
    const option = dialog.getByRole('checkbox', { name: '新建 Git worktree' });
    assert.equal(await option.isEnabled(), true);
    assert.equal(await option.isChecked(), false);
    if (worktree) await option.check();
    await dialog.getByRole('button', { name: '启动终端', exact: true }).click();
    await Promise.race([dialog.waitFor({ state: 'detached' }), dialog.getByRole('alert').waitFor().then(async () => {
      throw new Error(await dialog.getByRole('alert').innerText());
    })]);
  };
  await openShell();
  await page.locator('.xterm-screen').waitFor();
  const gitHead = page.locator('.terminal-pane[data-position="1"] .terminal-git-head');
  const originalBranch = initialBranch.slice('refs/heads/'.length);
  await gitHead.getByText(originalBranch, { exact: true }).waitFor({ timeout: 6000 });
  projectGit('switch', '-qc', 'terminal-header-test');
  await gitHead.getByText('terminal-header-test', { exact: true }).waitFor({ timeout: 6000 });
  projectGit('switch', '-q', '--detach', 'HEAD');
  const detachedCommit = projectGit('rev-parse', '--short', 'HEAD').toString().trim();
  await gitHead.getByText(`分离 HEAD · ${detachedCommit}`, { exact: true }).waitFor({ timeout: 6000 });
  projectGit('switch', '-q', originalBranch);
  await gitHead.getByText(originalBranch, { exact: true }).waitFor({ timeout: 6000 });
  const id = await page.evaluate(async () => (await window.flyade.workspace()).terminals.find(item => item.running && item.agent === 'shell').id);
  assert.equal(await page.evaluate(async id => (await window.flyade.attach(id)).cwd, id), await realpath(projectDir));
  const command = windows
    ? 'Write-Output ("WORKBENCH_" + "OK"); Write-Output ("项" + "目")\r'
    : "pwd; locale charmap; printf 'WORKBENCH_%s\\n' OK\r";
  await page.evaluate(({ id, command }) => window.flyade.write(id, command), { id, command });
  const gpuCanvas = page.locator('.xterm-screen > canvas:not([class])');
  await gpuCanvas.waitFor();
  assert.equal(await page.evaluate(() => [...document.fonts].some(font =>
    font.family.replaceAll('"', '') === 'JetBrains Mono' && font.status === 'loaded'
  )), true);
  const cjkReady = () => [...document.fonts].some(font =>
    font.family.replaceAll('"', '') === 'FlyADE Terminal CJK' && font.status === 'loaded'
  );
  await page.waitForFunction(cjkReady);
  assert.equal(await gpuCanvas.evaluate(canvas => {
    const context = canvas.getContext('webgl2');
    if (!context) return false;
    const extension = context.getExtension('WEBGL_lose_context');
    if (extension) {
      window.restoreTerminalContext = () => extension.restoreContext();
      extension.loseContext();
    } else {
      window.restoreTerminalContext = () => canvas.dispatchEvent(new Event('webglcontextrestored'));
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    }
    return true;
  }), true);
  await gpuCanvas.waitFor({ state: 'detached' });
  await page.locator('.xterm-rows').getByText('WORKBENCH_OK', { exact: true }).waitFor();
  await page.locator('.xterm-rows').getByText(windows ? /^项目$/ : /^UTF-8$/i).waitFor({ timeout: 3500 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const editorPane = page.locator('.terminal-pane[data-position="1"]');
  const terminalBounds = () => editorPane.locator('.xterm-host').boundingBox();
  const initialBounds = await terminalBounds();
  assert.ok(initialBounds);
  await editorPane.evaluate(pane => {
    pane.dataset.editorTransitions = '0';
    pane.addEventListener('transitionrun', event => {
      if (event.target.classList.contains('terminal-input-editor') && event.propertyName === 'opacity') {
        pane.dataset.editorTransitions = String(Number(pane.dataset.editorTransitions) + 1);
      }
    });
  });
  await page.getByRole('button', { name: '输入框', exact: true }).click({ timeout: 6000 });
  const editor = page.getByRole('textbox', { name: '终端输入' });
  assert.deepEqual(await terminalBounds(), initialBounds);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.terminal-input-editor')).opacity === '1');
  assert.equal(await editor.evaluate(element => element === document.activeElement), true);
  await editor.fill('0123456789');
  const selection = () => editor.evaluate(element => element.value.slice(element.selectionStart, element.selectionEnd));
  await editor.press('ControlOrMeta+a');
  assert.equal(await selection(), '0123456789');
  await editor.press('ArrowLeft');
  const drag = await editor.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const canvas = document.createElement('canvas').getContext('2d');
    canvas.font = `${style.fontSize} ${style.fontFamily}`;
    return {
      x: bounds.left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth),
      y: bounds.top + parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth) + parseFloat(style.fontSize) / 2,
      width: canvas.measureText('0').width,
    };
  });
  await page.mouse.move(drag.x + drag.width * 2, drag.y);
  await page.mouse.down();
  await page.mouse.move(drag.x + drag.width * 6, drag.y, { steps: 6 });
  await page.mouse.up();
  assert.equal(await selection(), '2345');
  await page.getByRole('button', { name: '清空输入', exact: true }).click();
  assert.equal(await editor.inputValue(), '');
  assert.equal(await editor.evaluate(element => element === document.activeElement), true);
  await editor.press('Enter');
  assert.equal(await editor.inputValue(), '\n');
  await editor.fill(windows ? "Write-Output ('EDITOR_' + 'SUBMITTED')" : "printf '%s%s\\n' EDITOR_ SUBMITTED");
  await page.getByRole('button', { name: '插入终端', exact: true }).click();
  await editorPane.locator('.terminal-input-editor').waitFor({ state: 'hidden' });
  assert.deepEqual(await terminalBounds(), initialBounds);
  assert.equal(await editorPane.getAttribute('data-editor-transitions'), '2');
  const terminalRows = page.locator('.xterm-rows');
  await terminalRows.getByText(/EDITOR_.*SUBMITTED/).waitFor();
  assert.equal(await terminalRows.getByText('EDITOR_SUBMITTED', { exact: true }).count(), 0);
  await page.keyboard.press('Enter');
  await terminalRows.getByText('EDITOR_SUBMITTED', { exact: true }).waitFor();
  await page.getByRole('button', { name: '输入框', exact: true }).click();
  const sendInput = page.getByRole('button', { name: '发送', exact: true });
  await sendInput.waitFor({ timeout: 6000 });
  assert.equal(await sendInput.isDisabled(), true);
  await editor.fill(windows ? "Write-Output ('EDITOR_' + 'SENT')" : "printf '%s%s\\n' EDITOR_ SENT");
  await sendInput.click();
  await terminalRows.getByText('EDITOR_SENT', { exact: true }).waitFor();
  await editorPane.locator('.terminal-input-editor').waitFor({ state: 'hidden' });
  if (windows) {
    const ttyOutput = () => page.evaluate(async id =>
      (await window.flyade.attach(id)).chunks.map(chunk => chunk.data).join(''), id);
    const input = page.locator('.xterm-helper-textarea');
    // Read a single Windows console key without sending a follow-up key to the PTY.
    const readEscape = "Write-Output ('FLYADE_ESC_' + 'READY'); $key = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown'); Write-Output ('FLYADE_ESC_' + $key.VirtualKeyCode)\r";
    for (const fromEditor of [false, true]) {
      const oldLength = (await ttyOutput()).length;
      await page.evaluate(({ id, command }) => window.flyade.write(id, command), { id, command: readEscape });
      const newOutput = async text => page.waitForFunction(async ({ id, oldLength, text }) =>
        (await window.flyade.attach(id)).chunks.map(chunk => chunk.data).join('').slice(oldLength).includes(text),
      { id, oldLength, text }, { timeout: 5000 });
      await newOutput('FLYADE_ESC_READY');
      if (fromEditor) await page.getByRole('button', { name: '输入框', exact: true }).click();
      await (fromEditor ? editor : input).press('Escape');
      await newOutput('FLYADE_ESC_27');
      if (fromEditor) await page.getByRole('button', { name: '输入框', exact: true }).click();
    }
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
      clipboard.readText = () => "Write-Output ('CLIPBOARD_' + 'PASTE_OK')";
    });
    await page.keyboard.press('Control+v');
    await page.locator('.xterm-rows').getByText(/Write-Output.*CLIPBOARD_.*PASTE_OK/).waitFor({ timeout: 6000 });
    await page.keyboard.press('Enter');
    await page.locator('.xterm-rows').getByText('CLIPBOARD_PASTE_OK', { exact: true }).waitFor({ timeout: 6000 });
    await app.evaluate(({ clipboard }) => {
      clipboard.writeText = text => { globalThis.flyadeCopiedText = text; };
    });
    const line = await page.locator('.xterm-rows').getByText('SECOND_LINE', { exact: true }).boundingBox();
    assert.ok(line);
    await page.mouse.dblclick(line.x + 8, line.y + line.height / 2);
    await page.keyboard.press('Control+c');
    let copied;
    const copyUntil = Date.now() + 3500;
    while (!copied && Date.now() < copyUntil) {
      copied = await app.evaluate(() => globalThis.flyadeCopiedText);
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
  await page.evaluate(() => window.restoreTerminalContext());
  await gpuCanvas.waitFor();
  assert.equal(await gpuCanvas.evaluate(canvas => canvas.getContext('webgl2')?.isContextLost()), false);
  if (artifacts) await page.screenshot({ path: join(artifacts, 'terminal.png') });
  await page.reload();
  await page.locator('.xterm-screen').waitFor();
  assert.equal(await page.evaluate(async id => (await window.flyade.attach(id)).running, id), true);
  await openProjectHome();
  await openShell({ worktree: true });
  const shellTab = label => page.locator('.terminal-tab-list').getByRole('button', { name: label });
  const terminalCanvas = label => page.getByLabel(label, { exact: true }).locator('.xterm-screen > canvas:not([class])');
  const firstShell = '终端 1 · 咖啡工坊';
  const secondShell = '终端 2 · 咖啡工坊';
  await terminalCanvas(secondShell).waitFor();
  const isolated = await page.evaluate(async () => (await window.flyade.workspace()).terminals.find(item => item.running && item.title === '终端 2'));
  assert.match(isolated.worktree.branch, /^flyade\//);
  assert.notEqual(isolated.cwd, projectDir);
  assert.equal(execFileSync('git', ['-C', isolated.cwd, 'branch', '--show-current'], { encoding: 'utf8' }).trim(), isolated.worktree.branch);
  await gitHead.getByText(isolated.worktree.branch, { exact: true }).waitFor({ timeout: 6000 });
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
  const displayedBranches = page.locator('.terminal-panes.split .terminal-git-head:visible');
  assert.deepEqual((await displayedBranches.allTextContents()).sort(), [originalBranch, isolated.worktree.branch].sort());
  await page.locator('.terminal-panes.split .xterm-screen > canvas:not([class])').nth(1).waitFor();
  const layoutSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  await mkdir(join(projectDir, 'main-project-folder'));
  await mkdir(join(isolated.cwd, 'worktree-folder'));
  await writeFile(join(projectDir, 'main-project-folder', 'main-project-only.txt'), 'Main project');
  await writeFile(join(isolated.cwd, 'worktree-folder', 'worktree-only.txt'), 'Worktree');
  await page.getByRole('button', { name: '项目文件', exact: true }).click();
  const splitProjectTree = page.getByRole('tree', { name: '项目文件树' });
  const splitRow = (name, state = {}) => splitProjectTree.getByRole('treeitem', { name, exact: true, ...state });
  await splitRow('worktree-folder').click();
  await splitRow('worktree-only.txt').click({ modifiers: ['ControlOrMeta'] });
  assert.equal(await splitRow('main-project-folder').count(), 0);
  await shellTab(firstShell).click();
  await splitRow('main-project-folder').click();
  await splitRow('main-project-only.txt').click({ modifiers: ['ControlOrMeta'] });
  assert.equal(await splitRow('worktree-folder').count(), 0);
  await shellTab(secondShell).click();
  await splitRow('worktree-folder', { expanded: true, selected: true }).waitFor();
  await splitRow('worktree-only.txt', { selected: true }).waitFor();
  assert.equal(await splitRow('main-project-folder').count(), 0);
  await shellTab(firstShell).click();
  await splitRow('main-project-folder', { expanded: true, selected: true }).waitFor();
  await splitRow('main-project-only.txt', { selected: true }).waitFor();
  await shellTab(secondShell).click();
  await page.locator('.top-actions').getByRole('button', { name: '关注' }).click();
  for (const width of [1320, 900]) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 775), width);
    await page.waitForFunction(() => {
      const center = document.querySelector('.files-main-content');
      const inspector = document.querySelector('.inspector-wrap');
      const panes = document.querySelectorAll('.terminal-pane:not([data-position="0"])');
      if (!center || !inspector?.clientWidth || panes.length !== 2 || center.scrollWidth > center.clientWidth + 1) return false;
      const edge = inspector.getBoundingClientRect().left;
      return [...panes].every(pane => {
        const host = pane.querySelector('.xterm-host');
        const screen = pane.querySelector('.xterm-screen');
        const lastControl = pane.querySelector('.terminal-pane-actions button:last-child');
        if (!screen?.clientWidth || !lastControl) return false;
        const paneRight = pane.getBoundingClientRect().right;
        return paneRight <= edge + 1 && lastControl.getBoundingClientRect().right <= paneRight + 1
          && screen.clientWidth <= host.clientWidth && host.clientWidth - screen.clientWidth <= 24;
      });
    }, undefined, { timeout: 6000 });
  }
  await page.getByRole('button', { name: '关闭侧栏' }).click();
  await page.getByRole('button', { name: '关闭文件栏', exact: true }).click();
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), layoutSize);
  if (artifacts) await page.screenshot({ path: join(artifacts, 'split.png') });
  const activeIds = await page.evaluate(async () => (await window.flyade.workspace()).terminals
    .filter(item => item.running).map(item => item.id));
  assert.equal(activeIds.length, 2);
  // A bare exit inherits the last status, including that of zsh's login files.
  const exitShell = id => page.evaluate(id => window.flyade.write(id, 'exit 0\r'), id);
  const [otherShell, activeShell] = activeIds;
  await exitShell(activeShell);
  await page.locator('.terminal-pane').filter({ hasText: '终端 2 · 咖啡工坊' }).waitFor({ state: 'detached', timeout: 6000 });
  await page.locator('.terminal-pane').filter({ hasText: '终端 1 · 咖啡工坊' }).waitFor();
  await page.locator('.terminal-tab-list').getByRole('button', { name: '终端 1 · 咖啡工坊' }).and(page.locator('[aria-current="true"]')).waitFor();
  await exitShell(otherShell);
  const shellOutput = async () => page.evaluate(ids => Promise.all(ids.map(id => window.flyade.attach(id))), activeIds);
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
  const split = () => page.getByRole('button', { name: '分屏查看' }).click();
  const shellLabel = number => `终端 ${number} · 咖啡工坊`;
  const rail = page.locator('.running-list');
  const railShell = number => rail.getByRole('button', { name: shellLabel(number) });
  const tabShell = number => page.locator('.terminal-tab-list').getByRole('button', { name: shellLabel(number) });
  const pane = number => page.locator('.terminal-pane').filter({ hasText: shellLabel(number) });
  const currentShell = number => railShell(number).and(rail.locator('[aria-current="true"]'));

  await openShell();
  await openProjectHome();
  await openShell();
  const shellDirectories = await page.evaluate(async () => (await window.flyade.workspace()).terminals
    .filter(item => item.running && item.agent === 'shell').map(item => item.cwd));
  const sharedDirectory = await realpath(projectDir);
  assert.deepEqual(shellDirectories, [sharedDirectory, sharedDirectory]);
  await split();
  await pane(4).getByRole('button', { name: '结束', exact: true }).click();
  await railShell(4).waitFor({ state: 'detached' });
  await pane(4).waitFor({ state: 'detached', timeout: 4000 });
  await pane(3).waitFor();
  await currentShell(3).waitFor({ timeout: 4000 });

  await openProjectHome();
  await currentShell(3).waitFor();
  await page.getByRole('heading', { name: '咖啡工坊', exact: true }).waitFor();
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
  await page.getByRole('button', { name: '项目文件', exact: true }).click();
  await page.getByRole('tree', { name: '项目文件树' }).waitFor();
  const geometry = windows ? await app.evaluate(({ BrowserWindow, screen }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const previous = window.getBounds();
    const { workArea } = screen.getDisplayMatching(previous);
    window.setBounds({ x: workArea.x + 30, y: workArea.y + 28, width: 1010, height: 700 });
    return { previous, expected: window.getBounds() };
  }) : null;
  await app.close();
  page = await open();
  await page.getByRole('tree', { name: '项目文件树' }).waitFor();
  await page.getByRole('button', { name: '关闭文件栏', exact: true }).click();
  if (geometry) {
    assert.deepEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds()), geometry.expected);
    await app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), geometry.previous);
  }
  await page.getByText('默认规则', { exact: true }).waitFor();
  const snapshot = await page.evaluate(() => window.flyade.workspace());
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
    const addedAgents = [['muse', 'muse'], ['pi', 'pi'], ['kiro', 'kiro-cli']];
    // Restrict fixture launches to this test profile even when those CLIs are installed.
    await app.evaluate((_electron, { folder, commands }) => {
      const fs = process.getBuiltinModule('node:fs');
      const { basename, join } = process.getBuiltinModule('node:path');
      const { syncBuiltinESMExports } = process.getBuiltinModule('node:module');
      const fixtures = new Map(commands.map(command => [command, join(folder, `${command}.cmd`).toLowerCase()]));
      function requireFixture(file) {
        const command = typeof file === 'string' && /^(.*)\.(?:com|exe|bat|cmd)$/.exec(basename(file).toLowerCase())?.[1];
        const fixture = fixtures.get(command);
        if (fixture && file.toLowerCase() !== fixture) {
          throw Object.assign(new Error('Use the local Agent fixture'), { code: 'ENOENT' });
        }
      }
      const syncAccess = fs.accessSync;
      const asyncAccess = fs.promises.access;
      fs.accessSync = (file, ...options) => {
        requireFixture(file);
        return syncAccess(file, ...options);
      };
      fs.promises.access = async (file, ...options) => {
        requireFixture(file);
        return asyncAccess(file, ...options);
      };
      syncBuiltinESMExports();
    }, { folder: base, commands: ['claude', ...addedAgents.map(([, command]) => command)] });
    const liveRail = page.locator('.running-list');
    const waitForFixture = async (title, id) => {
      await page.locator('.terminal-pane-header').getByText(`${title} · 咖啡工坊`, { exact: true }).waitFor();
      const until = Date.now() + 8000;
      while (!await page.evaluate(async id => (await window.flyade.attach(id))?.chunks.map(chunk => chunk.data).join('').includes('AGENT_FIXTURE_READY'), id)) {
        if (Date.now() >= until) throw new Error('Agent fixture did not start');
        await delay(100);
      }
    };
    const launchFixture = async (title, worktree = false) => {
      const id = await page.evaluate(input => window.flyade.start(input),
        { projectId: snapshot.projects[0].id, title, agent: 'claude', worktree });
      await liveRail.getByRole('button', { name: `${title} · 咖啡工坊` }).click();
      await waitForFixture(title, id);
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
    while (await page.evaluate(async id => (await window.flyade.attach(id))?.running, stoppedId)) {
      if (Date.now() >= stopDeadline) throw new Error('Stopped Agent fixture is still running');
      await delay(100);
    }

    const first = await launchFixture('并行测试一');
    await openProjectHome();
    await page.getByRole('button', { name: /启动会话/ }).click();
    const parallelLaunch = page.getByRole('dialog', { name: '启动 Agent' });
    await parallelLaunch.waitFor({ timeout: 6000 });
    const worktreeOption = parallelLaunch.getByRole('checkbox', { name: '新建 Git worktree' });
    assert.equal(await worktreeOption.isChecked(), true);
    assert.equal(await worktreeOption.isDisabled(), true);
    await parallelLaunch.getByRole('radio', { name: /Claude Code/ }).check();
    const branchPicker = parallelLaunch.getByRole('group', { name: '基准分支' });
    await branchPicker.getByText('远程分支', { exact: true }).click();
    await branchPicker.getByText('upstream', { exact: true }).waitFor();
    const originSummary = branchPicker.locator('summary').filter({ hasText: /^origin$/ });
    await originSummary.click();
    const originBranches = originSummary.locator('..');
    const remoteFeature = originBranches.getByText('feature', { exact: true });
    await remoteFeature.click();
    await originBranches.getByRole('radio', { name: 'session-base', exact: true }).check();
    await remoteFeature.click();
    const secondTitle = '并行测试二';
    await parallelLaunch.getByLabel(/会话名称/).fill(secondTitle);
    await parallelLaunch.getByRole('button', { name: '启动会话', exact: true }).click();
    await parallelLaunch.waitFor({ state: 'detached' });
    const second = await page.evaluate(async title => {
      const state = await window.flyade.workspace();
      return state.sessions.find(item => item.title === title)?.id;
    }, secondTitle);
    assert.ok(second);
    await waitForFixture(secondTitle, second);
    const parallel = await page.evaluate(async ids => {
      const state = await window.flyade.workspace();
      return state.sessions.filter(item => ids.includes(item.id) && state.terminals.some(terminal => terminal.id === item.id && terminal.running));
    }, [first, second]);
    assert.equal(parallel.length, 2);
    assert.equal(new Set(parallel.map(item => item.nativeId)).size, 2);
    assert.notEqual(parallel.find(item => item.id === first).cwd, parallel.find(item => item.id === second).cwd);
    assert.equal(execFileSync('git', ['-C', parallel.find(item => item.id === second).cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), sessionBase);
    assert.equal(await page.evaluate(({ id, projectId }) => window.flyade.start({ id, projectId }), parallel[0]), parallel[0].id);
    await split();
    assert.equal(await page.locator('.terminal-panes.split .xterm-screen:visible').count(), 2);
    await page.evaluate(id => {
      window.flyade.write(id, 'deliver-live');
      window.flyade.write(id, '\r', true);
    }, second);
    const firstHeader = page.locator('.terminal-pane-header').filter({ hasText: '并行测试一 · 咖啡工坊' });
    const secondHeader = page.locator('.terminal-pane-header').filter({ hasText: '并行测试二 · 咖啡工坊' });
    const parallelDelivery = secondHeader.getByRole('button', { name: '查看交付文件（1）' });
    await parallelDelivery.click();
    const parallelFiles = page.getByRole('dialog', { name: '交付文件' });
    await parallelFiles.getByRole('button', { name: '在文件管理器中定位 session-report.md' }).waitFor();
    assert.equal(await firstHeader.getByRole('button', { name: /查看交付文件/ }).count(), 0);
    await page.keyboard.press('Escape');
    await page.evaluate(async ids => { await Promise.all(ids.map(id => window.flyade.stop(id))); }, [first, second]);
    await page.locator('.terminal-deck').waitFor({ state: 'detached', timeout: 6000 });
    const waitForStops = async ids => {
      const deadline = Date.now() + 6000;
      while (!await page.evaluate(async ids => (await window.flyade.workspace()).terminals.every(item => !ids.includes(item.id) || !item.running), ids)) {
        if (Date.now() >= deadline) throw new Error('Agent fixture did not exit');
        await delay(100);
      }
    };
    await waitForStops([first, second]);
    const resumed = await page.evaluate(async ({ first, second, projectId }) => {
      const reused = await window.flyade.start({ id: second, projectId });
      const original = await window.flyade.start({ id: first, projectId });
      const state = await window.flyade.workspace();
      return { reused, original, terminals: state.terminals.filter(item => item.running) };
    }, { first, second, projectId: snapshot.projects[0].id });
    assert.equal(resumed.reused, second);
    assert.equal(resumed.terminals.find(item => item.id === second).cwd, parallel.find(item => item.id === second).cwd);
    assert.equal(resumed.original, first);
    assert.equal(resumed.terminals.find(item => item.id === first).cwd, parallel.find(item => item.id === first).cwd);
    await page.evaluate(async ids => { await Promise.all(ids.map(id => window.flyade.stop(id))); }, [first, second]);
    await waitForStops([first, second]);
    const fork = await page.evaluate(({ id, projectId }) => window.flyade.start({ id, projectId, worktree: true }),
      { id: first, projectId: snapshot.projects[0].id });
    assert.notEqual(fork, first);
    assert.ok(await page.evaluate(async id => (await window.flyade.workspace()).terminals.find(item => item.id === id).worktree, fork));
    await page.evaluate(id => window.flyade.stop(id), fork);
    await waitForStops([fork]);

    for (const [agent, command] of addedAgents) {
      await writeFile(join(base, `${command}.cmd`), [
        '@echo off',
        `if "%~1"=="--version" (echo ${agent} 1.2.3& exit /b 0)`,
        'if "%~1"=="serve" exit /b 0',
        `echo ${agent.toUpperCase()}_FIXTURE_READY %*`,
        'set /p reply=',
        'exit /b 0',
        '',
      ].join('\r\n'));
    }
    const additional = await page.evaluate(async ({ projectId, addedAgents }) => {
      await window.flyade.refreshAgents();
      const ids = [];
      for (const [agent] of addedAgents) ids.push(await window.flyade.start({ projectId, agent }));
      const state = await window.flyade.workspace();
      const sessions = ids.map(id => state.sessions.find(item => item.id === id));
      const terminals = ids.map(id => state.terminals.find(item => item.id === id));
      return { agents: state.agents.filter(item => addedAgents.some(([agent]) => agent === item.id)), sessions, terminals };
    }, { projectId: snapshot.projects[0].id, addedAgents });
    assert.deepEqual(additional.agents.map(item => [item.id, item.available, item.version]),
      addedAgents.map(([agent]) => [agent, true, `${agent} 1.2.3`]));
    assert.deepEqual(additional.terminals.map(item => Boolean(item.worktree)), [false, true, true]);
    assert.equal(new Set(additional.terminals.map(item => item.cwd)).size, 3);
    assert.match(additional.sessions[1].nativeId, /^[0-9a-f-]{36}$/);
    const outputs = [/MUSE_FIXTURE_READY/, new RegExp(`PI_FIXTURE_READY --session-id ${additional.sessions[1].nativeId}`), /KIRO_FIXTURE_READY chat/];
    for (const [index, terminal] of additional.terminals.entries()) {
      const pattern = outputs[index];
      const deadline = Date.now() + 8000;
      for (;;) {
        const output = await page.evaluate(async id => (await window.flyade.attach(id))?.chunks.map(chunk => chunk.data).join(''), terminal.id);
        if (pattern.test(output)) break;
        if (Date.now() >= deadline) assert.match(output, pattern);
        await delay(100);
      }
    }
    const additionalIds = additional.terminals.map(item => item.id);
    const kiro = additional.sessions[2];
    const kiroNativeId = 'a720a0d1-1322-4480-8598-abc000000001';
    const kiroHistory = join(base, '.kiro', 'sessions', 'cli');
    await mkdir(kiroHistory, { recursive: true });
    await writeFile(join(kiroHistory, `${kiroNativeId}.json`), JSON.stringify({
      session_id: kiroNativeId, cwd: kiro.cwd, created_at: new Date().toISOString(), title: 'Worktree history',
    }));
    await page.waitForFunction(({ id, nativeId }) => window.flyade.workspace().then(state => state.sessions.some(item => item.id === id && item.nativeId === nativeId)),
      { id: kiro.id, nativeId: kiroNativeId }, { timeout: 10000 });
    await page.evaluate(async ids => { await Promise.all(ids.map(id => window.flyade.stop(id))); }, additionalIds);
    await waitForStops(additionalIds);
    const otherWorktreeSession = additional.sessions[1];
    await page.evaluate(({ id, projectId }) => window.flyade.start({ id, projectId }), otherWorktreeSession);
    const scopedHistory = await page.evaluate(({ id, projectId }) => window.flyade.nativeHistory({ projectId, sessionId: id }), kiro);
    assert.deepEqual(scopedHistory.map(item => item.nativeId), [kiroNativeId]);
    assert.equal(await page.evaluate(input => window.flyade.resumeHistory(input), {
      agent: 'kiro', projectId: kiro.projectId, nativeId: kiroNativeId,
    }), kiro.id);
    assert.equal(await page.evaluate(async id => (await window.flyade.attach(id)).cwd, kiro.id), kiro.cwd);
    await page.evaluate(async ids => { await Promise.all(ids.map(id => window.flyade.stop(id))); }, [kiro.id, otherWorktreeSession.id]);
    await waitForStops([kiro.id, otherWorktreeSession.id]);
    const moved = `${kiro.cwd}-moved`;
    await rename(kiro.cwd, moved);
    try {
      await assert.rejects(() => page.evaluate(({ id, projectId }) => window.flyade.start({ id, projectId }), kiro), /原会话目录不可用/);
      await assert.rejects(() => page.evaluate(({ id, projectId }) => window.flyade.nativeHistory({ projectId, sessionId: id }), kiro), /原会话目录不可用/);
      const imported = await page.evaluate(({ id, projectId, agent, nativeId }) => window.flyade.importSession({ id, projectId, agent, nativeId }),
        { ...kiro, nativeId: kiroNativeId });
      assert.equal(imported.cwd, kiro.cwd);
    } finally {
      await rename(moved, kiro.cwd);
    }

    const otherProject = join(base, '备用项目');
    await mkdir(otherProject);
    await writeFile(join(otherProject, 'terminal-test.txt'), 'File editor beside the terminal.\n');
    const otherId = await page.evaluate(async path => {
      const project = await window.flyade.openProject(path);
      return window.flyade.start({ projectId: project.id, agent: 'shell' });
    }, otherProject);
    const otherProjectId = await page.evaluate(async id => (await window.flyade.attach(id)).projectId, otherId);
    assert.equal(await page.evaluate(id => window.flyade.terminalGitHead(id), otherId), null);
    await assert.rejects(() => page.evaluate(projectId => window.flyade.start({ projectId, agent: 'shell', worktree: true }), otherProjectId), /Git 仓库/);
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
    const id = await launchFixture('自然退出测试', true);
    const deliveryInput = page.locator('.terminal-pane[data-position="1"] .xterm-helper-textarea');
    await deliveryInput.focus();
    await page.keyboard.type('deliver');
    await page.keyboard.press('Enter');
    await otherTab.and(liveRail.locator('[aria-current="true"]')).waitFor({ timeout: 6000 });
    await terminalCanvas(otherLabel).waitFor();
    assert.ok(await terminalCanvas(otherLabel).evaluate((element, original) => element === original, otherCanvas),
      'Switching across projects should preserve the other terminal canvas');
    await app.evaluate(({ shell }) => {
      globalThis.originalReveal = shell.showItemInFolder;
      shell.showItemInFolder = path => { globalThis.revealedDelivery = path; };
    });
    await page.locator('.top-actions').getByRole('button', { name: '关注' }).click();
    const completion = page.locator('.attention-list').getByRole('button', { name: /自然退出测试.*本轮已完成/ });
    await completion.click();
    await completion.waitFor({ state: 'detached' });
    const deliveryPane = page.locator('.terminal-pane-header').filter({ hasText: '自然退出测试' });
    await deliveryPane.getByRole('button', { name: '查看交付文件（1）' }).click({ timeout: 4000 });
    const delivery = page.getByRole('dialog', { name: '交付文件' });
    const deliveryFolder = delivery.locator('summary').filter({ hasText: '.deliverables' });
    const deliveryFile = delivery.getByRole('button', { name: '在文件管理器中定位 .deliverables/agent-report.md' });
    await deliveryFolder.waitFor({ timeout: 4000 });
    assert.equal(await deliveryFile.isVisible(), false);
    await deliveryFolder.click();
    await deliveryFile.waitFor();
    assert.equal(await deliveryFile.innerText(), 'agent-report.md');
    await deliveryFolder.click();
    await deliveryFile.waitFor({ state: 'hidden' });
    await deliveryFolder.click();
    await deliveryFile.click();
    const deliveryRoot = await page.evaluate(async id => (await window.flyade.workspace()).sessions.find(session => session.id === id).cwd, id);
    assert.notEqual(deliveryRoot, await realpath(projectDir));
    const expectedDelivery = await realpath(join(deliveryRoot, '.deliverables', 'agent-report.md'));
    const revealed = await app.evaluate(async () => {
      const deadline = Date.now() + 4000;
      while (!globalThis.revealedDelivery && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
      return globalThis.revealedDelivery;
    });
    assert.equal(revealed, expectedDelivery);
    await app.evaluate(({ shell }) => { shell.showItemInFolder = globalThis.originalReveal; });
    await delivery.waitFor({ state: 'detached', timeout: 4000 });
    const deliveryTree = page.getByRole('tree', { name: '项目文件树' });
    await deliveryTree.getByRole('treeitem', { name: '.deliverables', expanded: true }).waitFor();
    const selectedDelivery = deliveryTree.getByRole('treeitem', { name: 'agent-report.md', selected: true });
    await selectedDelivery.waitFor();
    assert.equal(await selectedDelivery.getAttribute('title'), '.deliverables/agent-report.md');
    await page.getByRole('button', { name: '关闭文件栏', exact: true }).click();
    await page.getByRole('button', { name: '上下文', exact: true }).click();
    await exitShell(otherId);
    await openProjectHome();
    await page.locator('.terminal-deck').waitFor({ state: 'detached', timeout: 6000 });
    await page.getByRole('button', { name: '咖啡工坊', exact: true }).click();
    const row = page.locator('.session-row').filter({ hasText: '自然退出测试' });
    await row.getByRole('button', { name: '会话选项' }).click();
    await row.getByRole('button', { name: '查看交付文件' }).click();
    await delivery.waitFor();
    await page.keyboard.press('Escape');
    await row.getByRole('button', { name: '会话选项' }).click();
    await row.getByRole('button', { name: '查看终端输出' }).click();
    await page.getByText('已退出 · 0', { exact: true }).waitFor();
    assert.ok(await page.evaluate(async id => (await window.flyade.attach(id)).chunks.map(chunk => chunk.data).join('').includes('AGENT_FIXTURE_READY'), id));
    await openProjectHome();
    await app.close();
    page = await open();
    const reopened = await page.evaluate(async id => (await window.flyade.workspace()).sessions.find(item => item.id === id), id);
    assert.equal(reopened.id, id);
    assert.equal(reopened.delivery, undefined);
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
  assert.ok(!(await page.evaluate(() => window.flyade.workspace())).sessions.some(row => row.projectId === snapshot.projects[0].id));
  assert.equal((await page.evaluate(path => window.flyade.openProject(path), projectDir)).id, snapshot.projects[0].id);
  await railProject.click();
  await page.getByText('旧会话', { exact: true }).waitFor();

  const movedProject = join(base, 'moved-project');
  await rename(projectDir, movedProject);
  await symlink(movedProject, projectDir, windows ? 'junction' : 'dir');
  const result = await page.evaluate(async projectId => {
    try { await window.flyade.start({ projectId, agent: 'shell' }); }
    catch (error) { return error.message; }
    return null;
  }, snapshot.projects[0].id);
  assert.match(result, /项目文件夹不可用/);
  console.log('Electron smoke passed: onboarding, project, memory context, real PTY, WebGL split panes, shell closure and sidebar selection, context loss fallback, renderer reload, session and attention across restart.');
} finally {
  await app?.close().catch(() => {});
  await rm(base, { recursive: true, force: true, maxRetries: 3 });
}
