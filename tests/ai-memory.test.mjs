import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { parse as parseJsonc } from 'jsonc-parser';
import { Workspace } from '../desktop/workspace.mjs';

const load = () => import('../desktop/ai-memory/index.mjs');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'flyade-memory-test-'));
  const resources = [];
  const cleanup = close => resources.push(close);
  t.after(async () => {
    try {
      for (const close of resources.reverse()) await close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  const { createMemoryService } = await load();
  const open = async options => {
    const memory = await createMemoryService(root, { home: join(root, 'home'), env: {}, ...options });
    cleanup(() => memory.close());
    return memory;
  };
  return { root, open, cleanup };
}

const draft = (content = 'Private body text') => ({
  scope: 'global',
  type: 'note',
  topic: 'Build instructions',
  title: 'Run the build',
  summary: 'Build commands',
  tags: ['build'],
  content,
  source: { kind: 'user_statement', agent: 'test', description: 'Explicit sample' },
  request_id: randomUUID(),
});

test('SQLite notes migrate with original IDs and dates, including unavailable project paths', async t => {
  const { root, open, cleanup } = await fixture(t);
  const db = new Workspace(join(root, 'old.sqlite'));
  cleanup(() => db.close());
  const path = join(root, 'moved-project');
  await mkdir(path);
  const project = db.saveProject({ path, name: 'Moved project' });
  const note = db.saveNote({ scope: 'project', projectId: project.id, title: 'Project note', body: 'Original project content', pinned: true });
  await rmdir(path);
  const memory = await open({ legacyDb: db });
  const projects = await memory.listProjects();
  assert.equal(projects.data[0].projectId, project.id);
  assert.equal(projects.data[0].path_status, 'missing');
  assert.deepEqual((await memory.legacyList(project.path)).project.map(({ projectId, ...record }) => record), [
    { id: note.id, scope: 'project', title: note.title, body: note.body, pinned: true, updatedAt: note.updatedAt },
  ]);
  const global = await memory.call('store', draft());
  assert.deepEqual(await memory.contextNotes(project.path, {}), []);
  assert.deepEqual((await memory.contextNotes(project.path, { projectMemoryIds: [note.id, global.data.id] })).map(record => record.id), [note.id]);
  assert.deepEqual((await memory.contextNotes(project.path, { globalMemoryIds: [global.data.id, note.id] })).map(record => record.id), [global.data.id]);
  await memory.legacyRemove(note.id, project.path);
  await memory.close();
  const restarted = await open({ legacyDb: db });
  assert.deepEqual((await restarted.legacyList(project.path)).project, []);
  assert.equal(db.notes(project.id)[0].id, note.id);
});

test('restoring the FlyEnv-format backup replaces memories and keeps a safety backup', async t => {
  const { root, open } = await fixture(t);
  const memory = await open();
  const before = await memory.call('store', draft());
  const backups = join(root, 'backups');
  await mkdir(backups);
  const backup = await memory.backup(backups);
  assert.equal(backup.outcome, 'success');
  const manifest = JSON.parse(await readFile(join(backup.data.path, 'manifest.json'), 'utf8'));
  assert.equal(manifest.format, 'flyenv-ai-memory');
  assert.equal(manifest.files.some(({ path }) => path.includes('ai-memory-audit')), false);
  const after = await memory.call('store', draft('Post-backup body'));
  const restored = await memory.restoreBackup(backup.data.path);
  assert.equal(restored.outcome, 'success');
  assert.ok(restored.data.safetyBackupPath);
  assert.equal((await memory.call('get', { scope: 'global', id: before.data.id })).data.content, 'Private body text');
  assert.equal((await memory.call('get', { scope: 'global', id: after.data.id })).error_code, 'record_not_found');
});

test('agent connection keeps comments, other server definitions and malformed configs intact', async t => {
  const { root, open } = await fixture(t);
  const memory = await open();
  const config = join(root, 'home', '.config', 'opencode', 'opencode.jsonc');
  await mkdir(join(root, 'home', '.config', 'opencode'), { recursive: true });
  await writeFile(config, '{\n  // keep this comment\n  "mcp": { "flyenv": { "type": "local", "command": ["flyenv"] }, "third-party-memory": { "type": "remote", "url": "http://127.0.0.1:9876/mcp" }, },\n}\n');
  assert.equal((await memory.configureClient('opencode')).outcome, 'success');
  const configured = await readFile(config, 'utf8');
  assert.match(configured, /keep this comment/);
  const parsed = parseJsonc(configured);
  assert.deepEqual(parsed.mcp.flyenv, { type: 'local', command: ['flyenv'] });
  assert.deepEqual(parsed.mcp['third-party-memory'], { type: 'remote', url: 'http://127.0.0.1:9876/mcp' });
  assert.equal(parsed.mcp['flyade-memory']?.type, 'remote');
  assert.equal((await memory.configureClient('opencode')).data.changed, false);
  const codexHome = join(root, 'home', '.codex');
  const codexPath = join(codexHome, 'config.toml');
  await mkdir(codexHome, { recursive: true });
  await writeFile(codexPath, 'invalid = [');
  assert.equal((await memory.configureClient('codex')).outcome, 'failed');
  assert.equal(await readFile(codexPath, 'utf8'), 'invalid = [');
});

test('installing memory rules preserves existing FlyEnv blocks and user-owned instructions', async t => {
  const { root, open } = await fixture(t);
  const memory = await open();
  const codex = join(root, 'home', '.codex');
  const instructions = join(codex, 'AGENTS.md');
  const prior = '# User instructions\n\n<!-- flyenv-ai-memory:start -->\nAn existing FlyEnv block.\n<!-- flyenv-ai-memory:end -->\n';
  await mkdir(codex, { recursive: true });
  await writeFile(instructions, prior);
  assert.equal((await memory.installRules('codex', 'en')).outcome, 'success');
  const withForeignBlock = await readFile(instructions, 'utf8');
  assert.ok(withForeignBlock.startsWith(prior));
  assert.match(withForeignBlock, /<!-- flyade-ai-memory:start -->\n# FlyADE Memory Rules/);

  const project = join(root, 'project');
  await mkdir(project);
  const projectInstructions = join(project, 'AGENTS.md');
  await writeFile(projectInstructions, '# Project-owned content\n\n<!-- flyade-ai-memory:start -->\n# FlyADE 记忆规则\nExisting project rule\n<!-- flyade-ai-memory:end -->\n\n# After\n');
  assert.equal((await memory.installRules('codex', 'en', project)).outcome, 'success');
  const installed = await readFile(projectInstructions, 'utf8');
  assert.match(installed, /^# Project-owned content\n/);
  assert.match(installed, /<!-- flyade-ai-memory:start -->\n# FlyADE Memory Rules/);
  assert.doesNotMatch(installed, /Existing project rule/);
  assert.equal((await memory.installRules('codex', 'en', project)).data.unchanged, true);
  assert.equal(await readFile(projectInstructions, 'utf8'), installed);
  await memory.installRules('codex', 'zh', project);
  const localized = await readFile(projectInstructions, 'utf8');
  assert.match(localized, /<!-- flyade-ai-memory:start -->\n# FlyADE 记忆规则/);
  assert.ok(localized.endsWith('\n\n# After\n'));
});

test('one-click setup starts MCP, configures supported clients, and preserves conflicting configs', async t => {
  const { root, open } = await fixture(t);
  const changes = [];
  const memory = await open({ onServiceChange: status => changes.push(status.running) });
  assert.equal((await memory.quickSetup([], 'en')).error_code, 'memory_no_agents');
  assert.equal(memory.serviceStatus().running, false);

  const codex = join(root, 'home', '.codex');
  await mkdir(codex, { recursive: true });
  const custom = '[mcp_servers."flyade-memory"]\nurl = "http://localhost:9876/mcp"\n';
  await writeFile(join(codex, 'config.toml'), custom);
  const result = await memory.quickSetup(['codex', 'opencode', 'opencode', 'unsupported'], 'en');
  assert.deepEqual(result.data.map(row => [row.client, row.connected, row.error_code]), [
    ['codex', false, 'client_config_conflict'], ['opencode', true, undefined],
  ]);
  assert.deepEqual(await memory.configuredClients(), ['opencode']);
  assert.equal(await readFile(join(codex, 'config.toml'), 'utf8'), custom);
  const rulesPath = join(root, 'home', '.config', 'opencode', 'AGENTS.md');
  const rules = await readFile(rulesPath, 'utf8');
  assert.match(rules, /flyade_memory_search/);
  await memory.quickSetup(['opencode'], 'en');
  assert.equal(await readFile(rulesPath, 'utf8'), rules);
  assert.deepEqual(await memory.configuredClients('zh'), []);
  await memory.quickSetup(['opencode'], 'zh');
  assert.match(await readFile(rulesPath, 'utf8'), /# FlyADE 记忆规则/);
  assert.deepEqual(await memory.configuredClients('zh'), ['opencode']);
  await memory.stopService();
  assert.equal(changes[0], true);
  assert.equal(changes.at(-1), false);
});

test('Antigravity quick setup uses serverUrl and installs the selected memory rules', async t => {
  const { root, open } = await fixture(t);
  const gemini = join(root, 'custom-gemini');
  const config = join(gemini, 'config', 'mcp_config.json');
  const memory = await open({ env: { GEMINI_HOME: gemini } });
  await mkdir(join(gemini, 'config'), { recursive: true });
  await writeFile(config, JSON.stringify({ mcpServers: { other: { command: 'keep-me' } } }));
  const result = await memory.quickSetup(['antigravity'], 'zh');
  assert.deepEqual(result.data?.map(({ client, connected, error_code }) => [client, connected, error_code]), [['antigravity', true, undefined]]);
  const data = JSON.parse(await readFile(config, 'utf8'));
  assert.deepEqual(data.mcpServers.other, { command: 'keep-me' });
  assert.equal(data.mcpServers['flyade-memory'].serverUrl, memory.serviceStatus().url);
  assert.match(data.mcpServers['flyade-memory'].headers.Authorization, /^Bearer /);
  assert.match(await readFile(join(gemini, 'GEMINI.md'), 'utf8'), /^<!-- flyade-ai-memory:start -->\r?\n# FlyADE 记忆规则/);
  assert.deepEqual(await memory.configuredClients('zh'), ['antigravity']);
});

test('ZCode quick setup preserves its config and writes MCP servers and AGENTS.md', async t => {
  const { root, open } = await fixture(t);
  const zcode = join(root, 'home', '.zcode');
  const config = join(zcode, 'cli', 'config.json');
  await mkdir(join(zcode, 'cli'), { recursive: true });
  await writeFile(config, JSON.stringify({ mcp: { servers: { other: { type: 'stdio', command: 'keep-me' } } } }));
  const memory = await open();
  const result = await memory.quickSetup(['zcode'], 'zh');
  assert.deepEqual(result.data?.map(({ client, connected, error_code }) => [client, connected, error_code]),
    [['zcode', true, undefined]]);
  const snippet = JSON.parse(memory.configSnippet('zcode'));
  const data = JSON.parse(await readFile(config, 'utf8'));
  assert.deepEqual(data.mcp.servers, { other: { type: 'stdio', command: 'keep-me' }, ...snippet.mcp.servers });
  assert.equal(data.mcp.servers['flyade-memory'].url, memory.serviceStatus().url);
  assert.match(await readFile(join(zcode, 'AGENTS.md'), 'utf8'), /flyade_memory_search/);
  assert.deepEqual(await memory.configuredClients('zh'), ['zcode']);
});

test('Muse Code, Pi and Kiro get their native MCP configuration and instructions', async t => {
  const { root, open } = await fixture(t);
  const home = join(root, 'home');
  const pi = join(root, 'pi-agent');
  const muse = join(home, '.config', 'muse');
  const kiro = join(home, '.kiro');
  const memory = await open({ env: { PI_CODING_AGENT_DIR: pi } });
  const result = await memory.quickSetup(['muse', 'pi', 'kiro'], 'en');
  assert.deepEqual(result.data?.map(({ client, connected }) => [client, connected]), [['muse', true], ['pi', true], ['kiro', true]]);
  for (const [client, config, rules] of [
    ['muse', join(muse, 'settings.json'), join(muse, 'AGENTS.md')],
    ['pi', join(pi, 'mcp.json'), join(pi, 'AGENTS.md')],
    ['kiro', join(kiro, 'settings', 'mcp.json'), join(kiro, 'steering', 'flyade-memory.md')],
  ]) {
    assert.deepEqual(JSON.parse(await readFile(config, 'utf8')), JSON.parse(memory.configSnippet(client)));
    assert.match(await readFile(rules, 'utf8'), /flyade_memory_search/);
  }
  assert.equal(JSON.parse(await readFile(join(muse, 'settings.json'), 'utf8')).schema_version, 1);
});

test('authenticated MCP exposes five tools and persists an audit without bodies or credentials', async t => {
  const { root, open, cleanup } = await fixture(t);
  const memory = await open();
  assert.equal((await memory.serviceStatus()).running, false);
  const status = await memory.startService();
  const details = JSON.parse(await memory.configSnippet('claude')).mcpServers['flyade-memory'];
  assert.match(status.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  assert.equal((await fetch(status.url, { method: 'POST' })).status, 401);
  assert.equal((await fetch(status.url, { method: 'POST', headers: { ...details.headers, Origin: 'https://example.invalid' } })).status, 403);
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const client = new Client({ name: 'codex', version: '1.0.0' });
  cleanup(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(new URL(status.url), {
    requestInit: { headers: details.headers },
  }));
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name), [
    'flyade_memory_search', 'flyade_memory_get', 'flyade_memory_store',
    'flyade_memory_update', 'flyade_memory_forget',
  ]);
  const credential = 'sk-test-SandboxSecretExample';
  const saved = await client.callTool({
    name: 'flyade_memory_store',
    arguments: { ...draft(), summary: `api_key=${credential}` },
  });
  assert.equal(saved.isError, false);
  const { id } = JSON.parse(saved.content[0].text).data;
  assert.equal((await client.callTool({ name: 'flyenv_memory_get', arguments: { scope: 'global', id } })).isError, false);
  assert.equal(memory.calls()[0].tool, 'flyade_memory_get');
  assert.doesNotMatch(JSON.stringify(memory.calls()), /Private body text/);
  assert.doesNotMatch(JSON.stringify(memory.calls()), /SandboxSecretExample/);

  await client.close();
  await memory.close();
  const reopened = await open();
  assert.deepEqual(reopened.calls().map(({ call_id, tool }) => ({ call_id, tool })), [
    { call_id: 2, tool: 'flyade_memory_get' },
    { call_id: 1, tool: 'flyade_memory_store' },
  ]);
  const auditPath = join(root, 'ai-memory-audit.sqlite');
  const auditDb = await readFile(auditPath);
  assert.equal(auditDb.includes('Private body text'), false);
  assert.equal(auditDb.includes(credential), false);
  const sql = new DatabaseSync(auditPath, { readOnly: true });
  cleanup(() => sql.close());
  assert.equal(sql.prepare('SELECT COUNT(*) AS entries FROM calls WHERE json_valid(payload)').get().entries, 2);
});

test('MCP config keeps its endpoint across restart and stays stopped when disabled', async t => {
  const { open } = await fixture(t);
  const first = await open();
  const status = await first.startService();
  const snippet = first.configSnippet('codex');
  await first.close();

  const second = await open();
  assert.deepEqual(second.serviceStatus(), status);
  assert.equal(second.configSnippet('codex'), snippet);
  assert.equal((await second.stopService()).running, false);
  await second.close();

  const third = await open();
  assert.equal(third.serviceStatus().running, false);
  assert.equal(third.serviceStatus().url, status.url);
});
