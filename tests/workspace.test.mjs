import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { zstdCompressSync } from 'node:zlib';
import { Workspace } from '../desktop/workspace.mjs';
import { agentCommand } from '../desktop/agents.mjs';
import { findCodexSession } from '../desktop/history.mjs';

test('removing a project hides its sessions and re-adding restores its workspace data', t => {
  const dir = mkdtempSync(join(tmpdir(), 'flyade-remove-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = new Workspace(':memory:');
  t.after(() => db.close());
  const project = db.saveProject({ path: dir, name: 'Custom name', description: 'Original notes' });
  const session = db.createSession(project.id, 'codex', 'Indexed session');
  const note = db.saveNote({ scope: 'project', projectId: project.id, title: 'Saved note', body: 'body' });
  db.removeProject(project.id);
  assert.deepEqual(db.projects(), []);
  assert.deepEqual(db.sessions(), []);
  assert.throws(() => db.project(project.id), /找不到/);
  assert.throws(() => db.session(session.id), /找不到/);
  assert.equal(db.saveProject({ path: dir }).id, project.id);
  assert.equal(db.project(project.id).name, 'Custom name');
  assert.equal(db.project(project.id).description, 'Original notes');
  assert.equal(db.sessions()[0].id, session.id);
  assert.equal(db.notes(project.id)[0].id, note.id);
});

test('projects, notes and native session metadata survive reopening', () => {
  const dir = mkdtempSync(join(tmpdir(), 'flyade-test-'));
  let db;
  try {
    const root = mkdirSync(join(dir, '项目 with spaces'), { recursive: true });
    const other = mkdirSync(join(dir, 'other'), { recursive: true });
    symlinkSync(root, join(dir, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
    const file = join(dir, 'workspace.sqlite');
    db = new Workspace(file);
    const project = db.saveProject({ path: root, name: '项目', version: 'V2', description: '入口是 app' });
    const second = db.saveProject({ path: other, name: 'Other', description: '详细的其他项目说明' });
    assert.throws(() => db.saveProject({ path: join(dir, 'alias') }), /已经添加/);
    db.saveNote({ scope: 'project', projectId: project.id, title: '约定', body: '项目内部' });
    db.saveNote({ scope: 'project', projectId: second.id, title: '隔离', body: '其他项目隐私' });
    db.saveNote({ scope: 'global', title: '偏好', body: '全局约定' });
    const session = db.createSession(project.id, 'codex', '我的任务');
    db.updateSession(session.id, { nativeId: '12345678-1234-4234-8234-123456789abc', attention: 1, userStopped: true });
    const delivery = { cwd: project.path, completedAt: Date.now(), paths: ['docs/report.md'] };
    db.db.prepare('UPDATE sessions SET delivery = ? WHERE id = ?').run(JSON.stringify(delivery), session.id);
    db.close();

    db = new Workspace(file);
    const context = db.context(project.id).text;
    assert.match(context, /入口是 app/);
    assert.doesNotMatch(context, /项目内部|全局约定|Other|其他项目隐私/);
    const selected = db.context(project.id, {
      relatedProjectIds: [project.id, second.id],
      memoryNotes: db.notes(project.id),
    }).text;
    assert.match(selected, /### Other/);
    assert.ok(selected.includes(second.path));
    assert.match(selected, /详细的其他项目说明/);
    assert.match(selected, /项目内部/);
    assert.doesNotMatch(selected, /全局约定|其他项目隐私/);
    assert.equal(db.notes()[0].body, '全局约定');
    assert.equal(db.session(session.id).attention, true);
    assert.equal(db.session(session.id).userStopped, true);
    assert.equal(db.session(session.id).nativeId, '12345678-1234-4234-8234-123456789abc');
    assert.equal(db.session(session.id).delivery, undefined, 'Legacy deliveries must not be restored');
  } finally {
    db?.close();
    rmSync(dir, { force: true, recursive: true, maxRetries: 3 });
  }
});

test('agent launch and resume use explicit arguments and preserve prompt text', () => {
  const id = '12345678-1234-4234-8234-123456789abc';
  const prompt = '-text; $(example)\n中文';
  assert.deepEqual(agentCommand('codex', { prompt }).args, ['--no-alt-screen', '--', prompt]);
  assert.deepEqual(agentCommand('codex', { nativeId: id }).args, ['resume', '--no-alt-screen', id]);
  assert.deepEqual(agentCommand('claude', { newId: id, prompt }).args, ['--session-id', id, '--', prompt]);
  assert.deepEqual(agentCommand('claude', { nativeId: id }).args, ['--resume', id]);
  assert.deepEqual(agentCommand('claude', { nativeId: id, fork: true, newId: id }).args, ['--resume', id, '--fork-session', '--session-id', id]);
  assert.deepEqual(agentCommand('codex', { nativeId: id, resumeCwd: tmpdir() }).args, ['resume', '--no-alt-screen', '--cd', tmpdir(), id]);
  assert.throws(() => agentCommand('codex', { nativeId: '--last' }), /会话 ID/);
});

test('Codex records can only be associated with the launching project and time', async () => {
  const home = mkdtempSync(join(tmpdir(), 'flyade-codex-'));
  try {
    const date = new Date();
    const folder = join(home, 'sessions', String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'));
    mkdirSync(folder, { recursive: true });
    const expected = '12345678-1234-4234-8234-123456789abc';
    const firstLaunch = '11111111-1111-4111-8111-111111111111';
    const secondLaunch = '22222222-2222-4222-8222-222222222222';
    const parallel = [firstLaunch, secondLaunch].map((launchId, index) => ({
      id: `${index + 4}d345678-1234-4234-8234-123456789abc`, cwd: '/project', timestamp: date.toISOString(),
      originator: agentCommand('codex', { launchId }).env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE,
    }));
    const records = [
      { id: expected, cwd: '/project', originator: 'FlyADE', timestamp: date.toISOString() },
      { id: 'aa345678-1234-4234-8234-123456789abc', cwd: '/project', originator: 'codex-tui', timestamp: date.toISOString() },
      { id: 'bb345678-1234-4234-8234-123456789abc', cwd: '/other', originator: 'FlyADE', timestamp: date.toISOString() },
      { id: 'cc345678-1234-4234-8234-123456789abc', cwd: '/project', originator: 'FlyADE', timestamp: new Date(+date - 2_000).toISOString() },
      ...parallel,
      { ...parallel[0], id: 'ab345678-1234-4234-8234-123456789abc', parent_thread_id: parallel[0].id },
    ];
    for (const payload of records) {
      writeFileSync(join(folder, `rollout-${payload.id}.jsonl`), JSON.stringify({ type: 'session_meta', payload }) + '\n');
    }
    assert.equal(await findCodexSession(home, '/project', +date), expected);
    assert.equal(await findCodexSession(home, '/missing', +date), null);
    assert.equal(await findCodexSession(home, '/project', +date, undefined, { launchId: firstLaunch }), parallel[0].id);
    assert.equal(await findCodexSession(home, '/project', +date, undefined, { launchId: secondLaunch }), parallel[1].id);
    assert.equal(await findCodexSession(home, '/project', +date, undefined, {
      launchId: 'another-launch',
    }), null);
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
});

test('Codex finds a worktree rollout written with an equivalent path', async t => {
  const home = mkdtempSync(join(tmpdir(), 'flyade-worktree-codex-'));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const project = join(home, 'project');
  const worktree = join(home, 'worktree');
  const alias = join(home, 'worktree-alias');
  mkdirSync(project);
  mkdirSync(worktree);
  symlinkSync(worktree, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const date = new Date();
  const folder = join(home, 'sessions', String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'));
  mkdirSync(folder, { recursive: true });

  const launchId = '11111111-1111-4111-8111-111111111111';
  const id = '12345678-1234-4234-8234-123456789abc';
  const payload = { id, cwd: alias, originator: `FlyADE-${launchId}`, timestamp: date.toISOString() };
  writeFileSync(join(folder, `rollout-${id}.jsonl.zst`), zstdCompressSync(JSON.stringify({ type: 'session_meta', payload }) + '\n'));

  assert.equal(await findCodexSession(home, worktree, +date, undefined, { launchId }), id);
  assert.equal(await findCodexSession(home, project, +date, undefined, { launchId }), null);
});
