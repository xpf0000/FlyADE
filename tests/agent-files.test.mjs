import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveAgentFile, trackAgentFiles } from '../desktop/agent-files.mjs';

test('detects new and changed files per turn without counting existing files or dependency caches', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flyade-agent-files-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  await mkdir(join(root, 'node_modules'));
  await writeFile(join(root, 'existing.md'), 'already here');
  await writeFile(join(root, 'deleted.md'), 'remove this');
  const tracker = trackAgentFiles(root);
  t.after(() => tracker.cancel());
  tracker.start();
  await mkdir(join(root, 'output'));
  await writeFile(join(root, 'output', '交付报告.pdf'), 'report');
  await writeFile(join(root, 'existing.md'), 'updated');
  await writeFile(join(root, 'node_modules', 'new.js'), 'dependency');
  await rm(join(root, 'deleted.md'));
  assert.deepEqual(new Set(await tracker.finish()), new Set(['existing.md', 'output/交付报告.pdf']));
  await writeFile(join(root, 'idle.md'), 'outside a turn');
  assert.deepEqual(await tracker.finish(), []);
  tracker.start();
  await writeFile(join(root, 'output', '交付报告.pdf'), 'revised report');
  assert.deepEqual(await tracker.finish(), ['output/交付报告.pdf']);
});

test('ignores access-time changes while reporting edits and files renamed with an old modification time', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flyade-agent-file-access-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const tracker = trackAgentFiles(root);
  t.after(() => tracker.cancel());
  const docs = join(root, 'docs');
  await mkdir(docs);
  const reference = join(docs, 'reference.md');
  const edited = join(docs, 'edited.md');
  const original = join(root, 'original.md');
  const old = new Date('2020-01-01T00:00:00Z');
  for (const path of [reference, edited, original]) {
    await writeFile(path, 'existing content');
    await utimes(path, old, old);
  }
  tracker.start();
  await readFile(reference);
  // Make the access-time update deterministic on filesystems without automatic access timestamps.
  await utimes(reference, new Date(), old);
  await writeFile(edited, 'new content');
  await rename(original, join(root, 'renamed.md'));
  assert.deepEqual(new Set(await tracker.finish()), new Set(['docs/edited.md', 'renamed.md']));
});

test('reveals only recorded regular files inside the original workspace, including a worktree', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flyade-agent-reveal-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const cwd = join(root, 'worktree');
  const outside = join(root, 'outside');
  await mkdir(cwd);
  await mkdir(outside);
  await writeFile(join(cwd, 'report.txt'), 'output');
  await writeFile(join(outside, 'private.txt'), 'outside');
  await symlink(outside, join(cwd, 'link'), 'junction');
  const delivery = { cwd, paths: ['report.txt', '../outside/private.txt', 'link/private.txt'] };
  assert.equal(await resolveAgentFile(delivery, 'report.txt'), join(cwd, 'report.txt'));
  for (const path of ['../outside/private.txt', 'link/private.txt', 'unrecorded.txt']) {
    await assert.rejects(resolveAgentFile(delivery, path));
  }
  await rm(join(cwd, 'report.txt'));
  await assert.rejects(resolveAgentFile(delivery, 'report.txt'));
});

test('large and small sessions independently report changes, including ignored evidence files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flyade-agent-large-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const large = join(root, 'large');
  const small = join(root, 'small');
  const archive = join(large, '.ai', 'previous-runs');
  const evidence = join(large, '.ai', 'red-rows-evidence');
  await mkdir(archive, { recursive: true });
  await mkdir(evidence, { recursive: true });
  await mkdir(small);
  for (let index = 0; index < 12_000; index += 64) {
    await Promise.all(Array.from({ length: Math.min(64, 12_000 - index) },
      (_, offset) => writeFile(join(archive, `${index + offset}.txt`), '')));
  }
  const largeTracker = trackAgentFiles(large);
  const smallTracker = trackAgentFiles(small);
  t.after(() => { largeTracker.cancel(); smallTracker.cancel(); });
  largeTracker.start();
  smallTracker.start();
  await writeFile(join(evidence, '验收记录.md'), 'large project result');
  await writeFile(join(small, 'report.md'), 'small project result');
  assert.deepEqual(await Promise.all([largeTracker.finish(), smallTracker.finish()]), [
    ['.ai/red-rows-evidence/验收记录.md'], ['report.md'],
  ]);
});

test('retains every file reported during a turn with more than 50 changes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flyade-agent-many-files-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const tracker = trackAgentFiles(root);
  t.after(() => tracker.cancel());
  await mkdir(join(root, 'reports'));
  tracker.start();
  const paths = Array.from({ length: 64 }, (_, index) => `reports/report-${index}.md`);
  await Promise.all(paths.map(path => writeFile(join(root, path), 'delivery')));
  assert.deepEqual(new Set(await tracker.finish()), new Set(paths));
});

test('a new turn cuts off the previous watcher before the next turn writes files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flyade-agent-turn-boundary-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const tracker = trackAgentFiles(root);
  t.after(() => tracker.cancel());

  tracker.start();
  await writeFile(join(root, 'first.md'), 'first turn');
  await delay(80);
  const first = tracker.finish();
  tracker.start();
  await writeFile(join(root, 'second.md'), 'second turn');
  assert.deepEqual(await first, ['first.md']);
  assert.deepEqual(await tracker.finish(), ['second.md']);
});

test('cancelling a turn discards its changes and allows a clean restart', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flyade-agent-turn-cancel-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const tracker = trackAgentFiles(root);
  t.after(() => tracker.cancel());
  tracker.start();
  await writeFile(join(root, 'cancelled.md'), 'partial work');
  tracker.cancel();
  assert.deepEqual(await tracker.finish(), []);
  tracker.start();
  await writeFile(join(root, 'new.md'), 'second turn');
  assert.deepEqual(await tracker.finish(), ['new.md']);
});

test('a workspace alias permits its own deliveries and rejects links inside the workspace', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flyade-agent-alias-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, 'project');
  const cwd = join(root, 'alias');
  await mkdir(project);
  await symlink(project, cwd, 'junction');
  await writeFile(join(project, 'result.md'), 'review');
  await symlink(root, join(project, 'outside'), 'junction');
  await writeFile(join(root, 'private.md'), 'outside the workspace');
  const delivery = { cwd, paths: ['result.md', 'outside/private.md'] };
  assert.equal(await resolveAgentFile(delivery, 'result.md'), join(cwd, 'result.md'));
  await assert.rejects(resolveAgentFile(delivery, 'outside/private.md'));
});

test('macOS resolves writes in back-to-back turns without waiting for native events', { skip: process.platform !== 'darwin' }, async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'flyade-agent-immediate-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const tracker = trackAgentFiles(cwd);
  t.after(() => tracker.cancel());
  tracker.start();
  await writeFile(join(cwd, 'first.md'), 'first');
  const first = tracker.finish();
  tracker.start();
  await writeFile(join(cwd, 'second.md'), 'second');
  const second = tracker.finish();
  assert.deepEqual(await Promise.all([first, second]), [['first.md'], ['second.md']]);
});

test('refuses an earlier delivery after a workspace alias is redirected', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flyade-agent-replaced-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'selected');
  const project = join(root, 'project');
  const replacement = join(root, 'replacement');
  await mkdir(project);
  await mkdir(replacement);
  await symlink(project, cwd, 'junction');
  const tracker = trackAgentFiles(cwd);
  t.after(() => tracker.cancel());
  tracker.start();
  await writeFile(join(cwd, 'result.md'), 'original');
  const paths = await tracker.finish();
  assert.deepEqual(paths, ['result.md']);
  await rm(cwd);
  await symlink(replacement, cwd, 'junction');
  await writeFile(join(replacement, 'result.md'), 'different workspace');
  await assert.rejects(resolveAgentFile({ cwd, paths }, 'result.md'));
});

test('macOS tracks two immediate turns in a directory larger than the boundary sample', { skip: process.platform !== 'darwin' }, async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'flyade-agent-busy-directory-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (let start = 0; start < 512; start += 64) {
    await Promise.all(Array.from({ length: 64 }, (_, index) => writeFile(join(cwd, 'base-' + (start + index)), '')));
  }
  await writeFile(join(cwd, 'zz-existing.md'), 'before');
  const tracker = trackAgentFiles(cwd);
  t.after(() => tracker.cancel());
  tracker.start();
  await writeFile(join(cwd, 'zz-existing.md'), 'after');
  await writeFile(join(cwd, 'zz-first.md'), 'first');
  const first = tracker.finish();
  tracker.start();
  await writeFile(join(cwd, 'zz-second.md'), 'second');
  const second = tracker.finish();
  assert.deepEqual(new Set(await first), new Set(['zz-existing.md', 'zz-first.md']));
  assert.deepEqual(await second, ['zz-second.md']);
});
