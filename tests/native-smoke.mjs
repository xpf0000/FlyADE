import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { gunzipSync, zstdDecompressSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';

const base = await realpath(await mkdtemp(join(tmpdir(), 'flyade-native-')));
const home = join(base, 'home');
const codexHome = join(home, '.codex');
const dataDir = join(base, 'profile');
const project = join(base, 'workspace');
const requests = [];
const responseText = 'FLYADE_LOOPBACK_REPLY';
const interruptPrompt = 'FLYADE_EDITOR_INTERRUPT';
let interruptedResponse;
const id = 'msg_flyade_loopback';
const usage = { input_tokens: 20, output_tokens: 6 };
const claudeUsage = { ...usage, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const codexMessage = {
  id, type: 'message', status: 'completed', role: 'assistant',
  content: [{ type: 'output_text', text: responseText, annotations: [] }],
};

function events(response, items) {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [event, data] of items) response.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  response.end();
}

const server = createServer(async (request, response) => {
  const parts = [];
  for await (const chunk of request) parts.push(chunk);
  const bytes = Buffer.concat(parts);
  const encoding = request.headers['content-encoding'];
  const body = (encoding === 'zstd' ? zstdDecompressSync(bytes) : encoding === 'gzip' ? gunzipSync(bytes) : bytes).toString('utf8');
  const path = new URL(request.url, 'http://localhost').pathname;
  requests.push({ path, body });
  if (path.endsWith('/responses')) {
    const info = { id: 'resp_flyade', object: 'response', model: 'flyade-loopback', created_at: 1, output: [], status: 'in_progress' };
    if (body.includes(interruptPrompt)) {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(`event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: info })}\n\n`);
      interruptedResponse = response;
      return;
    }
    events(response, [
      ['response.created', { response: info }],
      ['response.output_item.added', { output_index: 0, item: { ...codexMessage, status: 'in_progress', content: [] } }],
      ['response.output_text.delta', { item_id: id, output_index: 0, content_index: 0, delta: responseText }],
      ['response.output_item.done', { output_index: 0, item: codexMessage }],
      ['response.completed', { response: { ...info, status: 'completed', output: [codexMessage], usage: { ...usage, total_tokens: 26 } } }],
    ]);
  } else if (path.endsWith('/messages')) {
    const message = { id, type: 'message', role: 'assistant', model: 'flyade-loopback', content: [], stop_reason: null, usage: claudeUsage };
    events(response, [
      ['message_start', { message }],
      ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: responseText } }],
      ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 6 } }],
      ['message_stop', {}],
    ]);
  } else if (path.endsWith('/count_tokens')) {
    response.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":20}');
  } else {
    response.writeHead(200, { 'content-type': 'application/json' }).end('{"object":"list","data":[]}');
  }
});

let app;
let page;
const windows = process.platform === 'win32';
const nativeAgents = windows ? ['codex'] : ['codex', 'claude'];
const pathFor = cli => dirname(execFileSync('/usr/bin/which', [cli], { encoding: 'utf8' }).trim());
const shell = join(base, 'fixture-shell');

async function open() {
  const { port } = server.address();
  app = await electron.launch({
    executablePath: process.env.FLYADE_TEST_EXECUTABLE,
    args: process.env.FLYADE_TEST_EXECUTABLE ? [] : ['.'],
    env: {
      ...(windows ? process.env : {
        PATH: [...nativeAgents.map(pathFor), dirname(process.execPath), '/usr/bin', '/bin', '/usr/local/bin'].join(':'),
        HOME: home, LANG: 'en_US.UTF-8', SHELL: shell, TMPDIR: base,
      }),
      FLYADE_DATA_DIR: dataDir, CODEX_HOME: codexHome,
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_AUTH_TOKEN: 'loopback',
      ANTHROPIC_MODEL: 'claude-sonnet-4-5', CLAUDE_CONFIG_DIR: join(home, '.claude'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1',
    },
  });
  page = await app.firstWindow();
  let status;
  try {
    await eventually(async () => {
      status = (await page.evaluate(() => window.flyade?.workspace()))?.agents;
      return nativeAgents.every(id => status?.some(agent => agent.id === id && agent.available));
    }, windows ? 25000 : 8000);
  } catch (error) {
    console.error('Native CLI detection:', status?.map(({ id, available, problem }) => ({ id, available, problem })));
    throw error;
  }
}

async function eventually(check, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Condition did not become true within ' + timeout + ' ms');
}

async function stop(id) {
  await page.evaluate(id => window.flyade.stop(id), id);
  await eventually(() => page.evaluate(async id => !(await window.flyade.attach(id))?.running, id));
}

async function terminal(id) {
  const current = await page.evaluate(id => window.flyade.attach(id), id);
  return current?.chunks.map(chunk => chunk.data).join('') ?? '';
}

try {
  await Promise.all([mkdir(codexHome, { recursive: true }), mkdir(dataDir), mkdir(project), mkdir(join(home, '.claude'), { recursive: true })]);
  execFileSync('git', ['-C', project, 'init', '-q']);
  execFileSync('git', ['-C', project, '-c', 'user.name=FlyADE', '-c', 'user.email=test@example.invalid',
    'commit', '-qm', 'Initial commit', '--allow-empty']);
  await writeFile(join(dataDir, 'preferences.json'), JSON.stringify({ language: 'zh' }));
  await writeFile(shell, "#!/bin/sh\nprintf '\\0__FLYADE_ENV__\\0'\n/usr/bin/env -0\n");
  await chmod(shell, 0o755);
  await writeFile(join(home, '.claude', '.claude.json'), JSON.stringify({
    hasCompletedOnboarding: true,
    lastOnboardingVersion: '2.1.220',
    customApiKeyResponses: { approved: ['loopback'], rejected: [] },
    projects: { [project]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
  }));
  await writeFile(join(home, '.claude.json'), JSON.stringify({
    hasCompletedOnboarding: true, lastOnboardingVersion: '2.1.220',
    projects: { [project]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } },
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await writeFile(join(codexHome, 'config.toml'), `
model = "flyade-loopback"
model_provider = "local"
check_for_update_on_startup = false
[model_providers.local]
name = "Loopback"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
requires_openai_auth = false
[projects.${JSON.stringify(project)}]
trust_level = "trusted"
`);
  await open();
  const projectId = await page.evaluate(async path => (await window.flyade.openProject(path)).id, project);
  const sessions = {};
  let codexSession;
  for (const agent of nativeAgents) {
    try {
      sessions[agent] = await page.evaluate(({ projectId, agent }) => window.flyade.start({
        projectId, agent, title: agent, prompt: `FLYADE_${agent}_INITIAL`, includeContext: true, worktree: agent === 'codex',
      }), { projectId, agent });
      await page.evaluate(({ id, projectId }) => {
        localStorage.setItem('flyade.terminal', id);
        localStorage.setItem('flyade.project', projectId);
      }, { id: sessions[agent], projectId });
      await page.reload();
      await page.locator('.xterm-screen').waitFor();
      if (agent === 'claude') {
        const stage = await eventually(async () => {
          const output = (await terminal(sessions[agent])).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replaceAll(' ', '').toLowerCase();
          if (output.includes('yes,itrustthisfolder')) return 'trust';
          if (output.includes(responseText.toLowerCase())) return 'ready';
          return null;
        }, 20000);
        if (stage === 'trust') await page.evaluate(id => window.flyade.write(id, '\r'), sessions[agent]);
      }
      await eventually(async () => (await terminal(sessions[agent])).includes(responseText), 20000);
      if (agent === 'codex') {
        const text = 'FLYADE_EDITOR_SEND abc 你好';
        await page.getByRole('button', { name: '输入框', exact: true }).click();
        await page.getByRole('textbox', { name: '终端输入' }).fill(text);
        await page.getByRole('button', { name: '发送', exact: true }).click();
        await eventually(() => requests.some(request => request.path.endsWith('/responses') && request.body.includes(text)));

        const inputToggle = page.getByRole('button', { name: '输入框', exact: true });
        const inputEditor = page.getByRole('textbox', { name: '终端输入' });
        await inputToggle.click();
        await inputEditor.fill(interruptPrompt);
        await page.getByRole('button', { name: '发送', exact: true }).click();
        await eventually(() => interruptedResponse);
        await inputToggle.click();
        await inputEditor.fill('下一条草稿');
        await inputEditor.press('Escape');
        await eventually(() => interruptedResponse.destroyed).catch(() => {
          throw new Error('Escape in the terminal input editor did not cancel the in-flight Codex response');
        });
        assert.equal(await inputEditor.inputValue(), '下一条草稿');
        assert.equal(await page.evaluate(async id => (await window.flyade.attach(id)).running, sessions[agent]), true);
      }
      const linked = await eventually(() => page.evaluate(async id => (await window.flyade.workspace()).sessions.find(session => session.id === id && session.nativeId),
        sessions[agent]));
      if (agent === 'codex') codexSession = linked;
    } catch (error) {
      const output = sessions[agent] ? await terminal(sessions[agent]) : '';
      console.error(agent, output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').slice(-2200));
      console.error('Loopback requests:', requests.map(request => request.path));
      throw error;
    } finally {
      if (sessions[agent]) {
        await stop(sessions[agent]);
      }
    }
  }
  const codexSent = requests.find(request => request.path.endsWith('/responses') && request.body.includes('FLYADE_codex_INITIAL') && request.body.includes('当前项目'));
  assert.ok(codexSent, JSON.stringify(requests.map(({ path, body }) => [path, body.length, body.includes('FLYADE_codex_INITIAL'), body.includes('当前项目')])));
  if (!windows) assert.ok(requests.some(request => request.path.endsWith('/messages') && request.body.includes('FLYADE_claude_INITIAL') && request.body.includes('当前项目')));
  await page.evaluate(() => localStorage.removeItem('flyade.terminal'));
  await app.close();
  const workspace = new DatabaseSync(join(dataDir, 'workspace.sqlite'));
  try {
    assert.equal(workspace.prepare('UPDATE sessions SET native_id = NULL WHERE id = ?').run(codexSession.id).changes, 1);
  } finally {
    workspace.close();
  }
  await open();
  const codexRow = page.locator('.session-row').filter({ hasText: 'codex' });
  const continueCodex = codexRow.getByRole('button', { name: '继续', exact: true });
  await continueCodex.waitFor();
  const records = await page.evaluate(async () => (await window.flyade.workspace()).sessions);
  assert.equal(records.length, nativeAgents.length);
  for (const { id, agent, nativeId, cwd } of records) {
    assert.match(nativeId, /^[0-9a-f-]{36}$/i);
    try {
      if (agent === 'codex') {
        assert.equal(nativeId, codexSession.nativeId);
        assert.notEqual(cwd, project);
        await continueCodex.click();
        const resumed = await eventually(() => page.evaluate(async id => {
          const terminal = await window.flyade.attach(id);
          return terminal?.running && terminal.cwd;
        }, id));
        assert.equal(resumed, cwd);
      } else {
        await page.evaluate(({ projectId, id }) => window.flyade.start({ projectId, id }), { projectId, id });
      }
      await page.evaluate(id => localStorage.setItem('flyade.terminal', id), id);
      await page.reload();
      await page.locator('.xterm-screen').waitFor();
      await eventually(async () => (await terminal(id)).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').includes(`FLYADE_${agent}_INITIAL`), 12000);
    } catch (error) {
      const output = await terminal(id);
      console.error(agent, output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').slice(-2200));
      throw error;
    } finally {
      await stop(id);
    }
  }
  console.log('Native CLI startup and resume passed. Codex interrupted a response and an unlinked worktree session resumed from Recent Sessions.');
} finally {
  await app?.close().catch(() => {});
  await new Promise(resolve => server.close(resolve));
  await rm(base, { recursive: true, force: true, maxRetries: 3 });
}
