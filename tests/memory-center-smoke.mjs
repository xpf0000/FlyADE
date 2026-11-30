import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { _electron as electron } from 'playwright';

const base = await realpath(await mkdtemp(join(tmpdir(), 'flycode-memory-center-')));
const profile = join(base, 'profile');
const codexHome = join(base, 'codex');
const project = join(base, 'Coffee Lab');
const backup = join(base, 'backup');
const bin = join(base, 'bin');
const executablePath = process.env.FLYCODE_TEST_EXECUTABLE;
let app;
let page;

try {
  await Promise.all([profile, codexHome, project, backup, bin].map(path => mkdir(path)));
  await writeFile(join(profile, 'preferences.json'), JSON.stringify({ language: 'zh' }));
  await writeFile(join(codexHome, 'config.toml'), 'model = "existing-test-model"\n');
  const windows = process.platform === 'win32';
  const fixture = join(bin, windows ? 'codex.cmd' : 'codex');
  await writeFile(fixture, windows ? '@echo off\r\necho codex fixture\r\n' : '#!/bin/sh\necho codex fixture\n');
  if (!windows) await chmod(fixture, 0o755);
  app = await electron.launch({ executablePath, args: executablePath ? [] : ['.'], env: {
    ...process.env, FLYCODE_DATA_DIR: profile, CODEX_HOME: codexHome, ZDOTDIR: base, LC_ALL: 'C', LANG: 'C',
    PATH: [bin, process.env.PATH].join(delimiter), CLAUDE_CONFIG_DIR: join(base, 'claude'), KIMI_CODE_HOME: join(base, 'kimi'),
    COPILOT_HOME: join(base, 'copilot'), OPENCODE_CONFIG_DIR: join(base, 'opencode'), OPENCODE_CONFIG: join(base, 'opencode', 'opencode.json'),
    GEMINI_HOME: join(base, 'gemini'),
  } });
  page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const chooseFolder = path => app.evaluate(({ dialog }, selectedPath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedPath] });
  }, path);
  await chooseFolder(project);
  await page.getByRole('button', { name: '打开文件夹', exact: true }).click();
  await page.getByRole('heading', { name: 'Coffee Lab', exact: true }).waitFor();
  const footer = page.locator('.mcp-status');
  await footer.filter({ hasText: 'MCP 已停止' }).waitFor();
  await footer.click();
  await footer.filter({ hasText: 'MCP 运行中' }).waitFor();
  await footer.click();
  await footer.filter({ hasText: 'MCP 已停止' }).waitFor();
  await page.getByRole('button', { name: '一键启用 AI 记忆' }).click();
  await footer.filter({ hasText: 'MCP 运行中' }).waitFor();
  await page.getByText(/已连接 .*Codex/).waitFor();
  const toastAnchor = () => page.locator('.toast').evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return [getComputedStyle(element).position, Math.round(bounds.x + bounds.width / 2), Math.round(window.innerHeight - bounds.bottom)];
  });
  const workbenchAnchor = await toastAnchor();
  assert.equal(workbenchAnchor[0], 'fixed');
  await page.getByRole('button', { name: '关闭提示' }).click();
  await page.evaluate(async path => {
    const projectId = (await window.flycode.workspace()).projects.find(entry => entry.path === path).id;
    for (let i = 0; i < 16; i++) await window.flycode.saveNote({ projectId, scope: 'project', title: `${i} ${'长标题'.repeat(25)}`, body: 'x'.repeat(190) });
  }, project);
  const sidebarScroll = page.locator('.memory-block .scroll-area-viewport');
  await page.locator('.memory-block .scroll-area-thumb').waitFor({ state: 'attached' });
  const context = page.locator('.context-block');
  const contextY = (await context.boundingBox()).y;
  assert.deepEqual(await sidebarScroll.evaluate(node => {
    node.scrollTop = node.scrollHeight;
    return [node.scrollTop > 0, node.scrollWidth === node.clientWidth, getComputedStyle(node).scrollbarWidth];
  }), [true, true, 'none']);
  assert.equal((await context.boundingBox()).y, contextY);
  await page.getByRole('button', { name: 'AI 记忆', exact: true }).click();
  const center = page.getByRole('dialog', { name: 'AI 记忆', exact: true });
  const map = center.getByRole('region', { name: '可交互的 3D 记忆星图' });
  const canvas = map.locator('canvas');
  const list = center.locator('.memory-map-panel');
  const chooseNotes = () => center.locator('.memory-map-legend').getByRole('button', { name: /^笔记/ }).click();
  const button = name => center.getByRole('button', { name, exact: true });
  const aside = center.getByRole('complementary', { name: '记忆详情' });
  const memoryToast = center.locator('.toast');
  const title = 'Memory UI smoke note';
  await canvas.waitFor();
  assert.equal(await canvas.evaluate(element => Boolean(element.getContext('webgl2'))), true);
  await list.getByRole('heading', { name: '记忆总览' }).waitFor();
  await list.getByText('连线图例', { exact: true }).waitFor();
  if (process.env.FLYCODE_ARTIFACTS) await page.screenshot({ path: join(process.env.FLYCODE_ARTIFACTS, 'memory-overview.png') });
  assert.equal(await center.locator('.memory-record-toolbar').getByRole('combobox').count(), 1);
  assert.equal(await center.getByRole('checkbox', { name: /^包含/ }).count(), 0);
  const legend = center.locator('.memory-map-legend');
  assert.ok(await legend.evaluate(element => {
    const { left, right } = element.getBoundingClientRect();
    const foot = element.parentElement.getBoundingClientRect();
    return Math.abs(left + right - foot.left - foot.right) < 2 && parseFloat(getComputedStyle(element).columnGap) >= 8;
  }));
  assert.equal(await center.getByRole('button', { name: '列表', exact: true }).count(), 0);

  await button('新增记忆').click();
  await aside.getByLabel('标题', { exact: true }).fill(title);
  await aside.getByLabel('主题', { exact: true }).fill('Brew guide');
  await aside.getByLabel('摘要', { exact: true }).fill('Project preparation');
  await aside.getByLabel('标签', { exact: true }).fill('brew, preparation');
  await aside.getByLabel('正文', { exact: true }).fill('Start with the project workflow.');
  const mapBounds = await map.boundingBox();
  await button('保存记忆').click();
  await aside.getByRole('heading', { name: title, exact: true }).waitFor();
  assert.deepEqual(await map.boundingBox(), mapBounds);
  await memoryToast.getByText('记忆已保存。').waitFor();
  assert.deepEqual(await toastAnchor(), workbenchAnchor);
  await center.locator('.memory-record-layout[aria-busy="false"]').waitFor();
  if (process.env.FLYCODE_ARTIFACTS) await page.screenshot({ path: join(process.env.FLYCODE_ARTIFACTS, 'memory-toast.png') });
  const currentCanvas = await canvas.elementHandle();
  await memoryToast.getByRole('button', { name: '关闭提示' }).click();
  await memoryToast.waitFor({ state: 'detached' });
  assert.deepEqual(await map.boundingBox(), mapBounds);
  assert.equal(await canvas.evaluate((element, previous) => element === previous, currentCanvas), true);
  await currentCanvas.dispose();
  await aside.getByText('关联记忆', { exact: true }).waitFor();
  await aside.getByText('Start with the project workflow.', { exact: true }).waitFor();
  if (process.env.FLYCODE_ARTIFACTS) await page.screenshot({ path: join(process.env.FLYCODE_ARTIFACTS, 'memory-detail.png') });
  const search = center.getByRole('textbox', { name: '搜索记忆' });
  await search.fill('does not exist');
  await list.getByText('当前视图没有记忆').waitFor();
  await search.fill('brew');
  await list.getByRole('button', { name: new RegExp(title) }).waitFor();

  await button('编辑').click();
  const editingCanvas = await canvas.elementHandle();
  await button('保存记忆').click();
  await memoryToast.and(center.getByRole('alert')).getByText('没有需要保存的修改。').waitFor();
  assert.deepEqual(await map.boundingBox(), mapBounds);
  assert.equal(await canvas.evaluate((element, previous) => element === previous, editingCanvas), true);
  await editingCanvas.dispose();
  await aside.getByRole('textbox', { name: '正文', exact: true }).fill('Start with the revised workflow.');
  await button('保存记忆').click();
  await aside.getByText('版本 2', { exact: true }).waitFor();
  await aside.getByText('Start with the revised workflow.', { exact: true }).waitFor();
  const externalUpdate = await page.evaluate(async project_path => {
    const scope = { scope: 'project', project_path };
    const matches = await window.flycode.memory.search({ ...scope, queries: ['brew'] });
    const hit = matches.data.results[0];
    return window.flycode.memory.update({ ...scope, id: hit.id, expected_revision: hit.revision,
      changes: { content: 'The project updated this memory elsewhere.' }, reason: 'External update', request_id: crypto.randomUUID() });
  }, project);
  assert.equal(externalUpdate.outcome, 'success');
  await aside.getByText('版本 3', { exact: true }).waitFor();
  await aside.getByText('The project updated this memory elsewhere.', { exact: true }).waitFor();
  await button('归档').click();
  await button('恢复为有效').click();
  await button('归档').waitFor();
  await button('关闭详情').click();
  await center.getByRole('checkbox', { name: '减少动态效果' }).check();
  await map.focus();
  const beforeRotate = await map.screenshot();
  await map.press('ArrowRight');
  const afterRotate = await map.screenshot();
  assert.notDeepEqual(afterRotate, beforeRotate);
  await button('放大').click();
  await button('重置视角').click();
  await chooseNotes();
  await list.getByRole('button', { name: new RegExp(title) }).click();
  await aside.getByRole('heading', { name: title, exact: true }).waitFor();

  await button('Agent 配置').click();
  await button('连接 Codex').click();
  await center.getByText('Codex 配置已就绪。 记忆规则已安装。', { exact: true }).waitFor();
  const configuration = await readFile(join(codexHome, 'config.toml'), 'utf8');
  assert.match(configuration, /existing-test-model/);
  assert.match(await readFile(join(codexHome, 'AGENTS.md'), 'utf8'), /# FlyCode 记忆规则[\s\S]*flycode_memory_search/);
  const endpoint = configuration.match(/url = "(http:\/\/127\.0\.0\.1:\d+\/mcp)"/)[1];
  const token = configuration.match(/Authorization = "(Bearer [A-Za-z0-9_-]+)"/)[1];
  const response = await fetch(endpoint, { method: 'POST', headers: {
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: token,
  }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'flycode_memory_search', arguments: { scope: 'project', project_path: project, queries: ['brew'] },
  } }) });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Memory UI smoke note/);
  await button('调用记录').click();
  const call = center.locator('summary').filter({ hasText: 'flycode_memory_search' }).first();
  await call.click();
  const requestDetails = center.getByRole('heading', { name: '请求', exact: true }).locator('..').locator('pre');
  await requestDetails.waitFor();
  assert.match(await requestDetails.textContent(), /"brew"/);
  const responseDetails = center.getByRole('heading', { name: '响应', exact: true }).locator('..').locator('pre');
  assert.doesNotMatch(await responseDetails.textContent(), /The project updated this memory elsewhere/);
  await button('MCP 服务').click();
  await center.getByText(endpoint, { exact: true }).waitFor();
  await button('停止服务').click();
  await button('启动服务').waitFor();

  await button('备份与恢复').click();
  await chooseFolder(backup);
  await button('创建备份').click();
  await center.getByText('备份已创建。', { exact: true }).waitFor();
  const [backupSet] = await readdir(backup);
  assert.ok(backupSet);
  await button('记忆').click();
  await chooseNotes();
  await list.getByRole('button', { name: new RegExp(title) }).click();
  await button('删除').click();
  await button('删除记忆').click();
  await center.getByText('记忆已删除。', { exact: true }).waitFor();
  await button('备份与恢复').click();
  await chooseFolder(join(backup, backupSet));
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
  await button('从备份恢复').click();
  await center.getByText('备份已恢复。', { exact: true }).waitFor();
  await button('记忆').click();
  await chooseNotes();
  await list.getByRole('button', { name: new RegExp(title) }).waitFor();
  if (process.env.FLYCODE_ARTIFACTS) await page.screenshot({ path: join(process.env.FLYCODE_ARTIFACTS, 'memory-center.png') });

  const movedProject = join(base, 'Moved Coffee Lab');
  await rename(project, movedProject);
  await button('刷新').click();
  await chooseFolder(movedProject);
  await button('重新关联项目文件夹').click();
  await center.getByText('已更新记忆项目文件夹。', { exact: true }).waitFor();
  await chooseNotes();
  await list.getByRole('button', { name: new RegExp(title) }).waitFor();

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('界面语言').selectOption('en');
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  await settings.waitFor({ state: 'hidden' });
  assert.ok(await page.locator('.top-actions > button').evaluateAll(elements => elements.some(element => element.getAttribute('aria-label') === 'AI Memory')));
  await page.getByRole('button', { name: 'AI Memory', exact: true }).click();
  const englishCenter = page.getByRole('dialog', { name: 'AI Memory', exact: true });
  await englishCenter.getByRole('button', { name: 'Agent setup', exact: true }).click();
  await englishCenter.getByRole('button', { name: 'Show instructions', exact: true }).click();
  await englishCenter.locator('pre').filter({ hasText: '# FlyCode Memory Rules' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Memory center passed in Electron with WebGL, scoped CRUD, Agent setup, MCP logs, backup restore, and English localization.');
} catch (error) {
  if (page && !page.isClosed()) {
    console.error(await page.locator('dialog:modal').first().ariaSnapshot({ timeout: 1000 }).catch(() => ''));
    console.error(await page.locator('.top-actions > button').evaluateAll(elements => elements.map(element => element.getAttribute('aria-label'))));
  }
  throw error;
} finally {
  await app?.close();
  await rm(base, { recursive: true, force: true });
}
