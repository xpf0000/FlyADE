import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import { fileListPlist } from '../desktop/finder-clipboard.mjs';

const fixture = await realpath(await mkdtemp(join(tmpdir(), 'flycode-expansion-')));
const profile = join(fixture, 'profile');
const project = join(fixture, '项目 with spaces');
const other = join(fixture, 'unrelated');
const nativeHome = join(fixture, 'codex');
const bin = join(fixture, 'bin');
const shell = join(bin, 'env-shell');
const codex = join(bin, 'codex');
const kimi = join(bin, 'kimi');
const id = '23456789-1234-4234-8234-123456789abc';
const hiddenId = '23456789-1234-4234-8234-123456789abd';
const executablePath = process.env.FLYCODE_TEST_EXECUTABLE;
const artifacts = process.env.FLYCODE_ARTIFACTS;
let app;
async function eventually(check, timeout = 10000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error('条件在规定时间内未出现。');
}
async function putHistory(cwd, nativeId, title) {
  const now = new Date();
  const local = [String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')];
  const folder = join(nativeHome, 'sessions', ...local);
  await mkdir(folder, { recursive: true });
  const lines = [
    { type: 'session_meta', payload: { id: nativeId, cwd, originator: 'codex_cli_rs', source: 'cli', timestamp: now.toISOString() } },
    { type: 'event_msg', payload: { type: 'user_message', message: title } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: title }] } },
  ];
  await writeFile(join(folder, `rollout-${now.toISOString().slice(0, 19)}-${nativeId}.jsonl`), lines.map(value => JSON.stringify(value)).join('\n') + '\n');
}
try {
  await Promise.all([profile, project, other, nativeHome, bin].map(path => mkdir(path)));
  await putHistory(project, id, '修复控制台布局');
  await putHistory(other, hiddenId, '其他项目私密会话');
  await writeFile(shell, "#!/bin/sh\nprintf '\\0__FLYCODE_ENV__\\0'\n/usr/bin/env -0\n");
  await writeFile(codex, `#!/bin/sh
if [ "$1" = "--version" ]; then echo 'codex-cli 0.172.0 fixture'; exit 0; fi
printf 'ACTUAL_ARGS:%s\\n' "$*"
printf '\\033[31mFLYCODE_RED\\033[0m\\n'
while IFS= read -r line; do
  if [ "$line" = "exit" ]; then exit 0; fi
  printf 'SUBMITTED:%s\\n' "$line"
done
`);
  await writeFile(kimi, `#!/bin/sh
if [ "$1" = "--version" ]; then echo 'Kimi Code 2.8.0 fixture'; exit 0; fi
printf 'KIMI_ARGS:%s\\n' "$*"
while IFS= read -r line; do printf 'SUBMITTED:%s\\n' "$line"; done
`);
  await Promise.all([chmod(shell, 0o755), chmod(codex, 0o755), chmod(kimi, 0o755)]);
  await writeFile(join(project, 'task.md'), '# First task\n');
  await writeFile(join(other, 'Finder & sample.txt'), 'External import\n');
  await writeFile(join(other, 'Capture.png'), 'Fixture path only\n');
  app = await electron.launch({
    executablePath, args: executablePath ? [] : ['.'],
    env: {
      PATH: [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
      HOME: fixture, LANG: 'en_US.UTF-8', SHELL: shell, TMPDIR: fixture,
      FLYCODE_DATA_DIR: profile, CODEX_HOME: nativeHome,
    },
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ dialog, clipboard, ipcMain }, { fileList, capture }) => {
    dialog.showMessageBoxSync = () => 1;
    clipboard.availableFormats = () => ['NSFilenamesPboardType'];
    clipboard.readBuffer = () => Buffer.from(fileList);
    ipcMain.removeHandler('terminal:capture');
    ipcMain.handle('terminal:capture', () => ({ value: capture }));
  }, { fileList: [...fileListPlist([join(other, 'Finder & sample.txt')])], capture: join(other, 'Capture.png') });
  await page.getByRole('heading', { name: '打开一个项目' }).waitFor();
  const projectId = await page.evaluate(async path => (await window.flycode.openProject(path)).id, project);
  await page.getByRole('navigation', { name: '本地项目' }).getByRole('button', { name: '项目 with spaces' }).click();
  await eventually(() => page.evaluate(async () => (await window.flycode.workspace()).agents.find(x => x.id === 'codex')?.available));
  await page.getByRole('button', { name: '原生历史' }).click();
  const history = page.getByRole('dialog', { name: '原生会话历史' });
  await history.getByText('修复控制台布局', { exact: true }).waitFor();
  assert.equal(await history.getByText('其他项目私密会话').count(), 0);
  await history.getByRole('searchbox').fill('不存在');
  await history.getByText('没有匹配的会话').waitFor();
  await history.getByRole('searchbox').fill('布局');
  if (artifacts) await page.screenshot({ path: join(artifacts, 'native-history.png') });
  await history.getByRole('checkbox', { name: /YOLO/ }).check();
  await history.getByRole('button', { name: '继续 修复控制台布局' }).click();
  const terminalId = await eventually(() => page.evaluate(async () => (await window.flycode.workspace()).terminals.find(x => x.running)?.id));
  async function output() {
    return await page.evaluate(async key => (await window.flycode.attach(key))?.chunks.map(chunk => chunk.data).join(''), terminalId);
  }
  assert.match(await eventually(async () => (await output())?.includes('FLYCODE_RED') && await output()), /ACTUAL_ARGS:resume.*--dangerously-bypass-approvals-and-sandbox.*23456789/s);
  const terminalScreen = page.locator('.xterm-screen').first();
  await terminalScreen.waitFor();
  await eventually(async () => {
    const png = (await terminalScreen.screenshot()).toString('base64');
    return page.evaluate(async base64 => {
      // Check visible ANSI output on either renderer.
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      let red = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (Math.abs(pixels[i] - 237) < 8 && Math.abs(pixels[i + 1] - 144) < 7 && Math.abs(pixels[i + 2] - 125) < 7) red++;
      }
      return red > 20;
    }, png);
  });
  await page.getByRole('button', { name: '截图到终端' }).click();
  await eventually(async () => (await output())?.includes('Capture.png'));
  assert.doesNotMatch(await output(), /SUBMITTED:/);

  await page.getByRole('button', { name: '项目文件', exact: true }).click();
  await page.getByText('task.md', { exact: true }).first().waitFor();
  const imported = await page.evaluate(projectId => window.flycode.files.clipboard({ projectId, destination: '' }), projectId);
  assert.ok(imported.paths.includes('Finder & sample.txt'));
  assert.equal(await readFile(join(project, 'Finder & sample.txt'), 'utf8'), 'External import\n');
  await page.getByText('task.md', { exact: true }).first().dragTo(page.locator('.xterm-host').first());
  await eventually(async () => (await output())?.includes('task.md'));
  if (artifacts) await page.screenshot({ path: join(artifacts, 'files-and-terminal.png') });
  await page.getByText('task.md', { exact: true }).first().click();
  const editor = page.locator('.monaco-editor');
  await editor.waitFor();
  await editor.locator('.view-lines').click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' updated');
  const save = page.getByRole('button', { name: '保存', exact: true });
  await save.waitFor();
  const blocked = await page.evaluate(async ({ projectId, other }) => {
    const project = (await window.flycode.workspace()).projects.find(item => item.id === projectId);
    try { await window.flycode.saveProject({ ...project, path: other }); }
    catch (error) { return error.message; }
    return 'unexpected project repoint';
  }, { projectId, other });
  assert.match(blocked, /有未保存的文件/);
  await save.click();
  await eventually(async () => (await readFile(join(project, 'task.md'), 'utf8')).includes('updated'));
  if (artifacts) await page.screenshot({ path: join(artifacts, 'file-editor.png') });
  assert.deepEqual(errors, []);
  await page.evaluate(id => window.flycode.stop(id), terminalId);
  await eventually(() => page.evaluate(async key => !(await window.flycode.attach(key))?.running, terminalId));
  const moved = await page.evaluate(async ({ projectId, terminalId, other }) => {
    const project = (await window.flycode.workspace()).projects.find(item => item.id === projectId);
    await window.flycode.saveProject({ ...project, path: other });
    try { await window.flycode.start({ projectId, id: terminalId }); }
    catch (error) { return error.message; }
    finally { await window.flycode.saveProject(project); }
    return 'unexpected resume';
  }, { projectId, terminalId, other });
  assert.match(moved, /绑定到之前的文件夹/);
  const editorBack = page.getByRole('button', { name: '返回终端', exact: true });
  if (await editorBack.isVisible()) await editorBack.click();
  await page.getByRole('button', { name: '返回工作台', exact: true }).click();
  await page.getByRole('button', { name: /Kimi Code/ }).click();
  const startDialog = page.getByRole('dialog', { name: '启动 Agent' });
  await startDialog.getByLabel('第一条消息').fill('FLYCODE_KIMI_DRAFT');
  await startDialog.getByRole('button', { name: '启动并准备草稿' }).click();
  const kimiId = await eventually(() => page.evaluate(async () => (await window.flycode.workspace()).terminals.find(x => x.running && x.agent === 'kimi')?.id));
  await page.getByRole('button', { name: '粘贴任务草稿' }).click();
  const kimiOutput = await eventually(() => page.evaluate(async key => {
    const text = (await window.flycode.attach(key))?.chunks.map(chunk => chunk.data).join('');
    return text?.includes('FLYCODE_KIMI_DRAFT') ? text : null;
  }, kimiId));
  assert.doesNotMatch(kimiOutput, /--yolo|SUBMITTED:/);
  await page.evaluate(id => window.flycode.stop(id), kimiId);
  await eventually(() => page.evaluate(async key => !(await window.flycode.attach(key))?.running, kimiId));
  console.log('Expansion smoke passed: scoped search and resume, YOLO and normal PTY, ANSI colors, capture, file drag, Finder clipboard, Monaco and task drafts.');
} finally {
  await app?.close().catch(() => {});
  await rm(fixture, { force: true, recursive: true, maxRetries: 3 });
}
