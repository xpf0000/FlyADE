import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import * as adapters from '../desktop/agents.mjs';

const id = 'b720a0d1-1322-4480-8598-abc000000001';
const otherId = 'b720a0d1-1322-4480-8598-abc000000002';
const legacyId = 'b720a0d1-1322-4480-8598-abc000000003';
const openId = 'ses_abcdef125670H67d4Y7D26lq9A';
const openChild = 'ses_abcdef125671H67d4Y7D26lq9A';
const windows = process.platform === 'win32';

test('launches native sessions interactively and grants permissions only when selected', () => {
  const { agentCommand, validAgentNativeId } = adapters;
  assert.equal(adapters.agents.find(a => a.id === 'kimi')?.initialPrompt, 'draft');
  assert.equal(adapters.agents.find(a => a.id === 'copilot')?.initialPrompt, 'draft');
  assert.deepEqual(agentCommand('codex', { nativeId: id, yolo: true }).args,
    ['resume', '--no-alt-screen', '--dangerously-bypass-approvals-and-sandbox', id]);
  assert.deepEqual(agentCommand('claude', { nativeId: id, yolo: true }).args,
    ['--dangerously-skip-permissions', '--resume', id]);
  assert.deepEqual(agentCommand('copilot', { newId: id, prompt: '--next flag' }),
    { command: 'copilot', env: {}, args: [`--session-id=${id}`], input: '--next flag' });
  assert.deepEqual(agentCommand('copilot', { nativeId: id, yolo: true }).args, ['--yolo', `--resume=${id}`]);
  assert.deepEqual(agentCommand('kimi', { nativeId: `session_${id}`, yolo: true }).args,
    ['--yolo', '--session', `session_${id}`]);
  assert.deepEqual(agentCommand('kimi', { prompt: 'keep this in the terminal' }),
    { command: 'kimi', args: [], env: {}, input: 'keep this in the terminal' });
  assert.deepEqual(agentCommand('opencode', { cwd: '/tmp/FlyADE Workspace', nativeId: openId }).args,
    ['/tmp/FlyADE Workspace', '--session', openId]);
  assert.deepEqual(agentCommand('opencode', { prompt: '--help' }).args, ['--prompt=--help']);
  assert.deepEqual(agentCommand('opencode', { yolo: true }).env, { OPENCODE_PERMISSION: '{"*":"allow"}' });
  assert.equal(adapters.agents.find(agent => agent.id === 'antigravity')?.command, 'agy');
  assert.deepEqual(agentCommand('antigravity', { prompt: '--version' }).args, ['--prompt-interactive=--version']);
  assert.deepEqual(agentCommand('antigravity', { nativeId: id, yolo: true, prompt: 'ignore' }).args,
    ['--dangerously-skip-permissions', '--conversation', id]);
  assert.throws(() => agentCommand('antigravity', { nativeId: '--continue' }), /会话 ID/);
  assert.equal(adapters.agents.find(agent => agent.id === 'zcode')?.command, 'zcode');
  assert.deepEqual(agentCommand('zcode', { prompt: '--version' }), {
    command: 'zcode', args: ['tui', '--mode', 'build'], env: {}, input: '--version',
  });
  assert.deepEqual(agentCommand('zcode', { nativeId: `sess_${id}`, yolo: true, prompt: 'ignore' }).args,
    ['tui', '--mode', 'yolo', '--resume', `sess_${id}`]);
  assert.throws(() => agentCommand('zcode', { nativeId: '--continue' }), /会话 ID/);
  assert.equal(validAgentNativeId('kimi', `ses_${id}`), true);
  assert.equal(validAgentNativeId('opencode', openId), true);
  assert.equal(validAgentNativeId('claude', openId), false);
  assert.throws(() => agentCommand('opencode', { nativeId: '--continue' }), /会话 ID/);
  assert.throws(() => agentCommand('kimi', { nativeId: '../../temporary' }), /会话 ID/);
  assert.deepEqual(agentCommand('muse', { nativeId: id }).args, ['resume', id]);
  assert.deepEqual(agentCommand('pi', { newId: id, prompt: 'draft' }), {
    command: 'pi', args: ['--session-id', id], env: {}, input: 'draft',
  });
  assert.deepEqual(agentCommand('pi', { nativeId: id }).args, ['--session', id]);
  assert.deepEqual(agentCommand('kiro', { nativeId: id }).args, ['chat', '--resume-id', id]);
  for (const agent of ['muse', 'pi', 'kiro']) assert.throws(() => agentCommand(agent, { nativeId: '--help' }), /会话 ID/);
});

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'flyade-history-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const cwd = join(base, 'FlyADE Workspace');
  const other = join(cwd, 'nested');
  await mkdir(other, { recursive: true });
  const env = {
    CODEX_HOME: join(base, 'codex'),
    CLAUDE_CONFIG_DIR: join(base, 'claude'),
    KIMI_CODE_HOME: join(base, 'kimi'),
    COPILOT_HOME: join(base, 'copilot'),
    OPENCODE_DB: join(base, 'opencode.db'),
    GEMINI_HOME: join(base, 'gemini'),
  };
  return { base, cwd, other, env };
}

test('Pi and Kiro history only expose native records for the selected workspace', async t => {
  const { listNativeHistory } = await import('../desktop/history.mjs');
  const { base, cwd, other, env } = await fixture(t);
  const pi = join(base, 'pi-sessions');
  const kiro = join(base, '.kiro', 'sessions', 'cli');
  await Promise.all([mkdir(pi), mkdir(kiro, { recursive: true })]);
  for (const [sessionId, directory] of [[id, cwd], [otherId, other]]) {
    await writeFile(join(pi, `${sessionId}.jsonl`), [
      { type: 'session', version: 3, id: sessionId, cwd: directory },
      { type: 'session_info', name: 'Pi task' },
    ].map(item => JSON.stringify(item)).join('\n'));
    await writeFile(join(kiro, `${sessionId}.json`), JSON.stringify({ session_id: sessionId, cwd: directory, title: 'Kiro task', updated_at: 400 }));
  }
  const rows = await listNativeHistory({ cwd, env: { ...env, HOME: base, PI_CODING_AGENT_SESSION_DIR: pi }, agents: ['pi', 'kiro'] });
  assert.deepEqual(rows.map(({ agent, nativeId, title }) => [agent, nativeId, title]), [
    ['pi', id, 'Pi task'], ['kiro', id, 'Kiro task'],
  ]);
});

test('automatic association only accepts a unique new native record from the session directory', async t => {
  const { findNativeSessionId } = await import('../desktop/history.mjs');
  const { base, cwd, other, env } = await fixture(t);
  const kiro = join(base, '.kiro', 'sessions', 'cli');
  await mkdir(kiro, { recursive: true });
  const createdAt = Date.now() - 500;
  const olderTime = new Date(createdAt - 10_000).toISOString();
  const newTime = new Date(createdAt + 100).toISOString();
  const write = (sessionId, directory, created, updated = newTime) => writeFile(join(kiro, `${sessionId}.json`),
    JSON.stringify({ session_id: sessionId, cwd: directory, created_at: created, updated_at: updated }));
  await write(legacyId, cwd, olderTime);
  await write(id, cwd, newTime);
  await write(otherId, other, newTime);
  const session = { agent: 'kiro', cwd, createdAt };
  assert.equal(await findNativeSessionId(session, { ...env, HOME: base }), id);
  await write(otherId, cwd, newTime);
  assert.equal(await findNativeSessionId(session, { ...env, HOME: base }), null);
});

test('Muse history uses a workspace-scoped read-only session listing', async t => {
  const { findNativeSessionId, listNativeHistory } = await import('../desktop/history.mjs');
  const { base, cwd, other, env } = await fixture(t);
  const script = join(base, 'muse-fixture.mjs');
  const launcher = join(base, windows ? 'muse.cmd' : 'muse');
  const sessions = [
    { sessionId: id, workspaceRoot: cwd, title: 'Muse task', createdAt: 200, updatedAt: 300 },
    { sessionId: otherId, workspaceRoot: other, name: 'Other project', updatedAt: 500 },
    { sessionId: legacyId, workspaceRoot: cwd, parentSessionId: id, name: 'Subagent', updatedAt: 600 },
  ];
  await writeFile(script, `
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
assert.equal(process.argv[2], 'serve');
let ready = false;
for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  let result;
  if (request.method === 'initialize') result = { schema: { fingerprint: 'fixture' } };
  else if (request.method === 'initialized') { ready = true; continue; }
  else {
    assert.equal(request.method, 'session/list');
    assert.ok(ready);
    assert.equal(request.params.workspaceRoot, ${JSON.stringify(cwd)});
    result = { sessions: ${JSON.stringify(sessions)} };
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }));
}
`);
  await writeFile(launcher, windows ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  if (!windows) await chmod(launcher, 0o755);
  const museEnv = { ...process.env, ...env, PATH: base };
  assert.deepEqual(await listNativeHistory({ cwd, env: museEnv, agents: ['muse'] }),
    [{ agent: 'muse', nativeId: id, title: 'Muse task', updatedAt: 300 }]);
  assert.equal(await findNativeSessionId({ agent: 'muse', cwd, createdAt: 150 }, museEnv, { endedAt: 250 }), id);
});

test('Antigravity history matches the workspace metadata and resumes the original identifier', async t => {
  const { findNativeSessionId, listNativeHistory } = await import('../desktop/history.mjs');
  const { cwd, other, env } = await fixture(t);
  const path = join(env.GEMINI_HOME, 'antigravity-cli', 'conversations');
  await mkdir(path, { recursive: true });
  function field(value) {
    const bytes = Buffer.from(value);
    const length = bytes.length < 128 ? [bytes.length] : [bytes.length % 128 + 128, Math.floor(bytes.length / 128)];
    return Buffer.concat([Buffer.from([10, ...length]), bytes]);
  }
  function write(session, folder, cascadeId = session) {
    const db = new DatabaseSync(join(path, `${session}.db`));
    try {
      db.exec('CREATE TABLE trajectory_meta (cascade_id TEXT); CREATE TABLE trajectory_metadata_blob (id TEXT, data BLOB)');
      db.prepare('INSERT INTO trajectory_meta VALUES (?)').run(cascadeId);
      db.prepare('INSERT INTO trajectory_metadata_blob VALUES (?, ?)').run('main', Buffer.concat([
        field(field(pathToFileURL(folder).href)), field(pathToFileURL(cwd).href),
      ]));
    } finally { db.close(); }
  }
  const createdAt = Date.now() - 1000;
  write(id, cwd);
  write(otherId, other);
  write(legacyId, cwd, otherId);
  const items = await listNativeHistory({ cwd, env, agents: ['antigravity'] });
  assert.deepEqual(items.map(({ nativeId }) => nativeId), [id]);
  assert.equal(await findNativeSessionId({ agent: 'antigravity', cwd, createdAt }, env), id);
  assert.deepEqual(adapters.agentCommand(items[0].agent, { nativeId: items[0].nativeId }).args, ['--conversation', id]);
});

async function jsonl(file, records) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, records.map(record => JSON.stringify(record)).join('\n') + '\n');
}

test('ZCode history reads the configured store and exposes only active root sessions for the workspace', async t => {
  const { findNativeSessionId, listNativeHistory } = await import('../desktop/history.mjs');
  const { base, cwd, other, env } = await fixture(t);
  const file = join(base, 'zcode.sqlite');
  const nativeId = `sess_${id}`;
  const db = new DatabaseSync(file);
  try {
    db.exec(`CREATE TABLE session (id TEXT, directory TEXT, parent_id TEXT, title TEXT,
      time_updated INTEGER, time_deleted INTEGER, time_archived INTEGER, time_created INTEGER)`);
    const insert = db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, ?, 70)');
    const directory = windows ? cwd.replaceAll('\\', '/') : cwd;
    insert.run(nativeId, directory, null, 'Continue this project', 100, null, null);
    insert.run(`sess_${otherId}`, other, null, 'Other project', 500, null, null);
    insert.run(`sess_${legacyId}`, directory, nativeId, 'Subagent', 400, null, null);
    insert.run(`session_${otherId}`, directory, null, 'Deleted', 300, 300, null);
    insert.run(`session_${legacyId}`, directory, null, 'Archived', 200, null, 200);
  } finally { db.close(); }
  const zcodeEnv = { ...env, ZCODE_SESSION_DB_PATH: file };
  assert.deepEqual(await listNativeHistory({ cwd, env: zcodeEnv, agents: ['zcode'] }),
    [{ agent: 'zcode', nativeId, title: 'Continue this project', updatedAt: 100 }]);
  assert.equal(await findNativeSessionId({ agent: 'zcode', cwd, createdAt: 60 }, zcodeEnv, { endedAt: 90 }), nativeId);
});

test('indexes only the selected project, preserving native IDs and returning display metadata', async t => {
  const { findNativeSessionId, listNativeHistory } = await import('../desktop/history.mjs');
  const { cwd, other, env, base } = await fixture(t);
  const alias = join(base, 'alias');
  await symlink(cwd, alias, windows ? 'junction' : 'dir');
  const codex = join(env.CODEX_HOME, 'sessions', '2026', '11', '28');
  const meta = (id, cwd, source = 'cli') => ({ type: 'session_meta', payload: { id, source, cwd } });
  const user = (message) => ({ type: 'event_msg', payload: { type: 'user_message', message } });
  await jsonl(join(codex, 'rollout-2026-11-28T10-20-00-first.jsonl'), [
    meta(id, alias), user('Build the history view\n\nusing native records'),
  ]);
  await jsonl(join(codex, 'rollout-2026-11-28T10-20-01-other.jsonl'), [
    meta(otherId, other), user('Excluded nested directory'),
  ]);
  await jsonl(join(codex, 'rollout-2026-11-28T10-20-02-child.jsonl'), [
    meta('b720a0d1-1322-4480-8598-abc000000003', cwd, { subagent: 'review' }), user('Excluded subagent'),
  ]);

  const claude = join(env.CLAUDE_CONFIG_DIR, 'projects', cwd.replace(/[^a-zA-Z0-9-]/g, '-'));
  const claudeUser = (id, cwd, content, isSidechain = false) =>
    ({ type: 'user', cwd, sessionId: id, isSidechain, message: { role: 'user', content } });
  await jsonl(join(claude, `${id}.jsonl`), [
    { type: 'ai-title', sessionId: id, aiTitle: 'Claude history title' },
    claudeUser(id, cwd, [{ type: 'text', text: 'Do the work' }]),
  ]);
  await jsonl(join(claude, `${otherId}.jsonl`), [claudeUser(otherId, other, 'Other project')]);
  await jsonl(join(claude, id, 'subagents', `${otherId}.jsonl`), [claudeUser(otherId, cwd, 'Worker', true)]);

  const kimiId = `session_${id}`;
  const kimiDir = join(env.KIMI_CODE_HOME, 'sessions', 'wd_FlyADE-Workspace_d76eed4211e7', kimiId);
  const kimiWrong = join(env.KIMI_CODE_HOME, 'sessions', 'wd_FlyADE-Workspace_d76eed4211e7', `ses_${otherId}`);
  const kimiLegacy = join(env.KIMI_CODE_HOME, 'sessions', 'wd_FlyADE-Workspace_d76eed4211e7', `ses_${legacyId}`);
  const managedId = 'session_b720a0d1-1322-4480-8598-abc000000010';
  const kimiManaged = join(env.KIMI_CODE_HOME, 'sessions', `wm_${otherId}`, managedId);
  await jsonl(join(env.KIMI_CODE_HOME, 'session_index.jsonl'), [
    { sessionId: kimiId, workDir: cwd, sessionDir: kimiDir },
    { sessionId: kimiId, workDir: cwd, sessionDir: kimiDir },
    { sessionId: `ses_${otherId}`, workDir: cwd, sessionDir: kimiWrong },
    { sessionId: `ses_${legacyId}`, workDir: cwd, sessionDir: kimiLegacy },
    { sessionId: managedId, workDir: cwd, sessionDir: kimiManaged },
  ]);
  await jsonl(join(kimiDir, 'state.json'), [
    { id: kimiId, cwd, title: 'Kimi history title', createdAt: 1795859990000, updatedAt: 1795860000000, arbitraryTranscript: 'hidden' },
  ]);
  await jsonl(join(kimiWrong, 'state.json'), [
    { id: `ses_${otherId}`, cwd: other, title: 'Mismatched workspace' },
  ]);
  await jsonl(join(kimiLegacy, 'state.json'), [
    { agents: {}, createdAt: 1795850000000, title: 'A saved legacy conversation', updatedAt: 1795850100000 },
  ]);
  await jsonl(join(kimiManaged, 'state.json'), [
    { id: managedId, cwd, version: 2, title: 'A managed workspace conversation', updatedAt: 1795850100001 },
  ]);

  const opencode = new DatabaseSync(env.OPENCODE_DB);
  opencode.exec('CREATE TABLE session (id TEXT, parent_id TEXT, directory TEXT, title TEXT, time_updated INTEGER, time_archived INTEGER)');
  const insertOpen = opencode.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?)');
  insertOpen.run(openId, null, cwd, 'OpenCode history title', 1795860100000, null);
  insertOpen.run(openChild, openId, cwd, 'OpenCode subagent', 1795860200000, null);
  opencode.close();
  assert.equal(await findNativeSessionId({ agent: 'kimi', cwd, createdAt: 1795859980000 }, env, { endedAt: 1795860001000 }), kimiId);
  assert.equal(await findNativeSessionId({ agent: 'opencode', cwd, createdAt: 1795860090000 }, env, { before: new Set(), endedAt: 1795860101000 }), openId);

  await mkdir(env.COPILOT_HOME);
  const copilot = new DatabaseSync(join(env.COPILOT_HOME, 'session-store.db'));
  copilot.exec('CREATE TABLE sessions (id TEXT, cwd TEXT, summary TEXT, updated_at TEXT); CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT)');
  const insertCopilot = copilot.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)');
  insertCopilot.run(id, cwd, null, '2026-11-28T12:00:00Z');
  insertCopilot.run(otherId, other, 'Nested Copilot', '2026-11-28T12:10:00Z');
  copilot.prepare('INSERT INTO turns VALUES (?, ?, ?)').run(id, 0, 'Copilot first prompt');
  copilot.close();

  const found = await listNativeHistory({ cwd: alias, env });
  assert.deepEqual(found.map(({agent,nativeId,title}) => [agent,nativeId,title]).sort(), [
    ['claude', id, 'Claude history title'],
    ['codex', id, 'Build the history view using native records'],
    ['copilot', id, 'Copilot first prompt'],
    ['kimi', `ses_${legacyId}`, 'A saved legacy conversation'],
    ['kimi', kimiId, 'Kimi history title'],
    ['kimi', managedId, 'A managed workspace conversation'],
    ['opencode', openId, 'OpenCode history title'],
  ]);
  assert.ok(found.every(item => Object.keys(item).sort().join(',') === 'agent,nativeId,title,updatedAt'));
  assert.ok(found.every((item, index) => Number.isFinite(item.updatedAt) &&
    (index === 0 || found[index - 1].updatedAt >= item.updatedAt)));
  assert.deepEqual((await listNativeHistory({ cwd, env, agents: ['opencode'] })).map(item => item.nativeId), [openId]);
});

test('does not expose prompt credentials or follow transcript symlinks', async t => {
  const { listNativeHistory } = await import('../desktop/history.mjs');
  const { cwd, env, base } = await fixture(t);
  const codex = join(env.CODEX_HOME, 'sessions', '2026', '11', '28');
  const makeRecords = (nativeId, message) => [
    { type: 'session_meta', payload: { id: nativeId, cwd, source: { custom: 'IDE' } } },
    { type: 'event_msg', payload: { type: 'user_message', message } },
  ];
  await jsonl(join(codex, 'rollout-session.jsonl'), makeRecords(id,
    'Open \u001b[32mnotes\u001b[0m in /private/work/notes.md using token=not-for-display'));
  if (windows) {
    const external = join(base, 'external');
    await jsonl(join(external, 'rollout-link.jsonl'), makeRecords(otherId, 'A linked directory must be ignored'));
    await symlink(external, join(dirname(codex), '27'), 'junction');
  } else {
    const external = join(base, 'external.jsonl');
    await jsonl(external, makeRecords(otherId, 'A linked file must be ignored'));
    await symlink(external, join(codex, 'rollout-link.jsonl'));
  }
  const found = await listNativeHistory({ cwd, env, agents: ['codex'] });
  assert.deepEqual(found.map(item => [item.nativeId, item.title]), [[id, 'Open notes in … using token •••']]);
});

test('reads bounded metadata from native Codex zstd rollouts', async t => {
  const { listNativeHistory } = await import('../desktop/history.mjs');
  const { cwd, env } = await fixture(t);
  const codex = join(env.CODEX_HOME, 'sessions', '2026', '11', '28');
  await mkdir(codex, { recursive: true });
  const records = [
    { type: 'session_meta', payload: { id, cwd, source: 'cli' } },
    { type: 'event_msg', payload: { type: 'user_message', message: 'Restore my compressed conversation' } },
    { type: 'tool_log', payload: ' '.repeat(512 * 1024) },
  ];
  const bytes = Buffer.from(records.map(item => JSON.stringify(item)).join('\n') + '\n');
  await writeFile(join(codex, `rollout-2026-11-28T10-20-01-${id}.jsonl.zst`), zstdCompressSync(bytes));
  const found = await listNativeHistory({ cwd, env, agents: ['codex'] });
  assert.deepEqual(found.map(item => [item.nativeId, item.title]), [[id, 'Restore my compressed conversation']]);
});

test('uses Codex state to find project rollouts beyond the global scan window', async t => {
  const { listNativeHistory } = await import('../desktop/history.mjs');
  const { cwd, other, env, base } = await fixture(t);
  const sessions = join(env.CODEX_HOME, 'sessions');
  const old = join(sessions, '2026', '01', '01');
  const recent = join(sessions, '2026', '11', '28');
  const rollout = (sessionId, cwd) => [{ type: 'session_meta', payload: { id: sessionId, cwd, source: 'cli' } }];
  const kept = join(old, `rollout-2026-01-01T00-00-00-${id}.jsonl`);
  const stale = join(old, `rollout-2026-01-01T00-00-00-${otherId}.jsonl`);
  const outside = join(base, `rollout-2026-01-01T00-00-00-${legacyId}.jsonl`);
  await jsonl(kept, rollout(id, cwd));
  await jsonl(stale, rollout(otherId, other));
  await jsonl(outside, rollout(legacyId, cwd));
  await mkdir(recent, { recursive: true });
  const unrelated = JSON.stringify(rollout(otherId, other)[0]) + '\n';
  for (let start = 0; start < 400; start += 20) {
    await Promise.all(Array.from({ length: 20 }, (_, n) =>
      writeFile(join(recent, `rollout-unrelated-${start + n}.jsonl`), unrelated)));
  }
  const db = new DatabaseSync(join(env.CODEX_HOME, 'state_5.sqlite'));
  db.exec('CREATE TABLE threads (id TEXT, rollout_path TEXT, cwd TEXT, source TEXT, title TEXT, updated_at INTEGER, archived INTEGER)');
  const insert = db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?)');
  insert.run(id, kept, cwd, 'cli', 'Quiet project', 1795860000, 0);
  insert.run(otherId, stale, cwd, 'cli', 'Stale indexed workspace', 1795860100, 0);
  insert.run(legacyId, outside, cwd, 'cli', 'Outside Codex storage', 1795860100, 0);
  db.close();
  const found = await listNativeHistory({ cwd, env, agents: ['codex'] });
  assert.deepEqual(found.map(item => [item.nativeId, item.title]), [[id, 'Quiet project']]);
});

test('Claude reads configured and hashed project folders and verifies transcript cwd', async t => {
  const { listNativeHistory } = await import('../desktop/history.mjs');
  const { cwd, other, env } = await fixture(t);
  const long = join(cwd, 'a'.repeat(120), 'b'.repeat(120));
  await mkdir(long, { recursive: true });
  env.CLAUDE_CODE_PROJECT_DIR_NAME = 'custom_project';
  const root = join(env.CLAUDE_CONFIG_DIR, 'projects');
  const line = (sessionId, cwd, content) =>
    [{ type: 'user', cwd, sessionId, isSidechain: false, message: { role: 'user', content } }];
  await jsonl(join(root, 'custom_project', `${id}.jsonl`), line(id, long, 'Renamed project'));
  await jsonl(join(root, 'custom_project', `${otherId}.jsonl`), line(otherId, other, 'Different workspace'));
  const hashed = long.replace(/[^A-Za-z0-9]/g, '-').slice(0, 200);
  await jsonl(join(root, hashed + '-1abc9', `${legacyId}.jsonl`), line(legacyId, long, 'Hashed project'));
  const found = await listNativeHistory({ cwd: long, env, agents: ['claude'] });
  assert.deepEqual(found.map(item => item.title).sort(), ['Hashed project', 'Renamed project']);
});

test('Copilot finds local sessions without a current SQLite index', async t => {
  const { listNativeHistory } = await import('../desktop/history.mjs');
  const { base, cwd: other, env } = await fixture(t);
  const cwd = join(base, "It's a # project");
  await mkdir(cwd);
  const state = join(env.COPILOT_HOME, 'session-state');
  async function addSession(id, cwd, startCwd, prompt, name = '') {
    const dir = join(state, id);
    await jsonl(join(dir, 'events.jsonl'), [
      { type: 'session.start', data: { sessionId: id, context: { cwd: startCwd } } },
      { type: 'system.message', data: { content: 'This system message stays private' } },
      { type: 'user.message', data: { content: 'Off-thread prompt', parentAgentTaskId: 'worker' } },
      { type: 'user.message', data: { content: prompt } },
    ]);
    await writeFile(join(dir, 'workspace.yaml'),
      `id: ${id}\ncwd: '${cwd.replaceAll("'", "''")}'\n${name ? `name: "${name}"\n` : ''}updated_at: 2026-11-28T12:00:00Z\n`);
  }
  await addSession(id, cwd, cwd, 'Prompt from a saved Copilot session');
  await addSession(otherId, cwd, other, 'Conflicting startup workspace');
  await addSession(legacyId, other, other, 'A separate project');
  const found = await listNativeHistory({ cwd, env, agents: ['copilot'] });
  assert.deepEqual(found.map(item => [item.nativeId, item.title]), [[id, 'Prompt from a saved Copilot session']]);

  const db = new DatabaseSync(join(env.COPILOT_HOME, 'session-store.db'));
  db.exec('CREATE TABLE sessions (id TEXT, cwd TEXT, summary TEXT, updated_at TEXT); CREATE TABLE turns (session_id TEXT, turn_index INTEGER, user_message TEXT)');
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(otherId, cwd, 'Stale conflicting index', '2026-11-28T12:01:00Z');
  const indexedId = 'b720a0d1-1322-4480-8598-abc000000011';
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(indexedId, cwd, 'Indexed session', '2026-11-28T12:00:00Z');
  db.close();
  assert.deepEqual((await listNativeHistory({ cwd, env, agents: ['copilot'] })).map(item => item.title).sort(),
    ['Indexed session', 'Prompt from a saved Copilot session']);
});
