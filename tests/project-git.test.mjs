import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectGitStatus, runProjectGitAction } from '../desktop/project-git.mjs';

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'flyade-git-'));
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const repo = join(base, 'repo');
  await mkdir(join(repo, 'nested'), { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim();
  git(repo, 'init', '-qb', 'main');
  git(repo, 'config', 'user.name', 'FlyADE');
  git(repo, 'config', 'user.email', 'test@example.invalid');
  git(repo, 'config', 'core.autocrlf', 'false');
  await writeFile(join(repo, 'nested', 'tracked.txt'), 'initial\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'Initial');
  const status = cwd => projectGitStatus(cwd, process.env);
  const action = async (cwd, type, input) => {
    const { root, branch } = await status(cwd);
    return runProjectGitAction(cwd, process.env, { root, branch, type, ...input });
  };
  return { base, repo, git, status, action };
}

test('status, diff, staging and commit use the active worktree and its index', async t => {
  const { base, repo, git, status, action } = await fixture(t);
  const worktree = join(base, 'worktree');
  git(repo, 'worktree', 'add', '-qb', 'isolated', worktree);
  const cwd = join(worktree, 'nested');
  const sharedLines = 'same content in both versions\nstill the same\n';
  const unstagedText = 'unstaged\n' + sharedLines;
  await writeFile(join(repo, 'main-only.txt'), 'main\n');
  await writeFile(join(cwd, 'tracked.txt'), 'staged\n' + sharedLines);
  await writeFile(join(cwd, '文件 [1].txt'), 'new\n');
  await action(cwd, 'stage', { path: 'nested/tracked.txt' });
  await writeFile(join(cwd, 'tracked.txt'), unstagedText);
  const snapshot = await status(cwd);
  assert.equal(snapshot.prefix, 'nested/');
  assert.equal(snapshot.branch, 'isolated');
  assert.deepEqual(snapshot.entries.map(({ path, index, worktree }) => [path, index, worktree]), [
    ['nested/tracked.txt', 'M', 'M'], ['nested/文件 [1].txt', '?', '?'],
  ]);
  assert.match(await action(cwd, 'diff', { path: 'nested/tracked.txt', staged: true }), /\+staged/);
  assert.match(await action(cwd, 'diff', { path: 'nested/文件 [1].txt' }), /\+new/);
  await action(cwd, 'commit', { message: 'Only staged changes' });
  assert.equal(git(worktree, 'show', 'HEAD:nested/tracked.txt'), ('staged\n' + sharedLines).trimEnd());
  assert.equal(await readFile(join(cwd, 'tracked.txt'), 'utf8'), unstagedText);
  assert.equal(git(repo, 'status', '--porcelain'), '?? main-only.txt');
  await action(cwd, 'stage', { path: 'nested/文件 [1].txt' });
  await action(cwd, 'unstage', { path: 'nested/文件 [1].txt' });
  assert.equal(git(worktree, 'diff', '--cached', '--name-only'), '');
  await assert.rejects(action(cwd, 'stage', { path: '../main-only.txt' }));
  await assert.rejects(runProjectGitAction(cwd, process.env, { root: repo, branch: 'main', type: 'commit', message: 'Wrong worktree' }));
  git(worktree, 'mv', 'nested/tracked.txt', 'nested/renamed.txt');
  const { entries } = await status(cwd);
  const rename = entries.find(entry => entry.path === 'nested/renamed.txt');
  assert.equal(rename.originalPath, 'nested/tracked.txt');
  await action(cwd, 'stage', { path: rename.path });
  await action(cwd, 'unstage', { path: rename.path });
  assert.equal(git(worktree, 'diff', '--cached', '--name-only'), '');
});

test('fetch, fast-forward pull and push use the current branch and its remote', async t => {
  const { base, repo, git, status, action } = await fixture(t);
  const remote = join(base, 'remote.git');
  const peer = join(base, 'peer');
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  git(repo, 'remote', 'add', 'origin', remote);
  await action(repo, 'push', { remote: 'origin' });
  git(base, 'clone', '-q', remote, peer);
  await writeFile(join(peer, 'incoming.txt'), 'incoming\n');
  git(peer, 'add', '.');
  git(peer, '-c', 'user.name=Peer', '-c', 'user.email=peer@example.invalid', 'commit', '-qm', 'Incoming');
  git(peer, 'push', '-q');
  await action(repo, 'fetch');
  assert.equal((await status(repo)).behind, 1);
  await action(repo, 'pull');
  assert.equal(await readFile(join(repo, 'incoming.txt'), 'utf8'), 'incoming\n');
  git(repo, 'commit', '-qm', 'Outgoing', '--allow-empty');
  assert.equal((await status(repo)).ahead, 1);
  await action(repo, 'push');
  assert.equal(git(remote, 'rev-parse', 'main'), git(repo, 'rev-parse', 'HEAD'));
  git(peer, 'pull', '--ff-only');
  git(peer, '-c', 'user.name=Peer', '-c', 'user.email=peer@example.invalid', 'commit', '-qm', 'Remote diverges', '--allow-empty');
  git(peer, 'push', '-q');
  git(repo, 'commit', '-qm', 'Local diverges', '--allow-empty');
  const before = git(repo, 'rev-parse', 'HEAD');
  await assert.rejects(action(repo, 'pull'), /fast-forward/);
  assert.equal(git(repo, 'rev-parse', 'HEAD'), before);
});

test('new repositories support unstage and the first commit', async t => {
  const { base, git, status, action } = await fixture(t);
  const empty = join(base, 'empty');
  await mkdir(empty);
  assert.equal(await status(empty), null);
  git(empty, 'init', '-qb', 'main');
  git(empty, 'config', 'user.name', 'FlyADE');
  git(empty, 'config', 'user.email', 'test@example.invalid');
  await writeFile(join(empty, '-'), 'first\n');
  assert.match(await action(empty, 'diff', { path: '-' }), /\+first/);
  await action(empty, 'stage');
  await action(empty, 'unstage');
  assert.equal(git(empty, 'status', '--porcelain'), '?? -');
  await action(empty, 'stage', { path: '-' });
  await action(empty, 'commit', { message: 'First commit' });
  assert.equal(git(empty, 'log', '-1', '--format=%s'), 'First commit');
});
