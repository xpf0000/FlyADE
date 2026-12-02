import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { createProjectWorktree, listProjectWorktrees } from '../desktop/project-worktrees.mjs';
import { projectPath } from '../desktop/workspace.mjs';

test('worktrees use separate branches and preserve the project subdirectory', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'flycode-worktrees-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const repo = join(dir, 'repository');
  const working = join(repo, 'nested project');
  await mkdir(working, { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  await writeFile(join(working, 'data.txt'), 'committed');
  git('add', '.');
  git('-c', 'user.name=FlyCode', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Initial commit');
  await writeFile(join(working, 'data.txt'), 'local changes');

  const options = { dataPath: dir, projectId: 'p', project: projectPath(working), env: process.env };
  const [first, second] = await Promise.all([createProjectWorktree(options), createProjectWorktree(options)]);
  assert.notEqual(first.cwd, second.cwd);
  assert.notEqual(first.branch, second.branch);
  assert.ok(first.branch.startsWith('flyade/'));
  assert.ok(second.branch.startsWith('flyade/'));
  assert.equal(relative(first.root, first.cwd), 'nested project');
  assert.equal(await readFile(join(first.cwd, 'data.txt'), 'utf8'), 'committed');
  assert.equal(await readFile(join(working, 'data.txt'), 'utf8'), 'local changes');
  assert.deepEqual(new Set((await listProjectWorktrees(options)).map(item => item.cwd)), new Set([first.cwd, second.cwd]));
  assert.deepEqual(await listProjectWorktrees({ ...options, project: repo }), []);
});

test('worktree creation gives a clear error for non-Git folders and uncommitted repositories', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'flycode-no-git-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const options = { dataPath: dir, projectId: 'p', project: projectPath(dir), env: process.env };
  await assert.rejects(createProjectWorktree(options), /Git 仓库/);
  execFileSync('git', ['-C', dir, 'init', '-q']);
  await assert.rejects(createProjectWorktree(options), /至少需要一次提交/);
});
