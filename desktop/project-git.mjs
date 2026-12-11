import { relative, sep } from 'node:path';
import { gitCommand } from './project-worktrees.mjs';
import { projectPath } from './workspace.mjs';

const pendingActions = new Set();

async function repository(cwd, env) {
  const git = gitCommand(cwd, { ...env, LC_ALL: 'C' }, 10_000);
  if (!git) return null;
  try {
    return projectPath(await git('rev-parse', '--show-toplevel'));
  } catch (error) {
    if (/not a git repository|must be run in a work tree/.test(error.stderr ?? '')) return null;
    throw error;
  }
}

async function statusAt(root, cwd, git) {
  const [status, remotes] = await Promise.all([
    git('--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--renames'),
    git('remote'),
  ]);
  const prefix = relative(root, cwd).split(sep).join('/');
  const state = { root, prefix: prefix ? prefix + '/' : '', branch: null, oid: null, upstream: null, ahead: 0, behind: 0,
    remotes: remotes ? remotes.split(/\r?\n/) : [], entries: [] };
  const records = status.split('\0');
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (record.startsWith('# branch.head ')) {
      const branch = record.slice(14);
      state.branch = branch === '(detached)' ? null : branch;
    } else if (record.startsWith('# branch.oid ')) {
      const oid = record.slice(13);
      state.oid = oid === '(initial)' ? null : oid;
    } else if (record.startsWith('# branch.upstream ')) {
      state.upstream = record.slice(18);
    } else if (record.startsWith('# branch.ab ')) {
      const [, ahead, behind] = / \+(\d+) -(\d+)$/.exec(record) ?? [];
      state.ahead = Number(ahead ?? 0);
      state.behind = Number(behind ?? 0);
    } else if (record.startsWith('? ')) {
      state.entries.push({ path: record.slice(2), index: '?', worktree: '?' });
    } else if (/^[12u] /.test(record)) {
      const type = record[0];
      const fields = type === '1' ? 8 : type === '2' ? 9 : 10;
      const path = record.slice(record.split(' ', fields).join(' ').length + 1);
      const originalPath = type === '2' ? records[++index] : undefined;
      state.entries.push({ path, originalPath, index: record[2], worktree: record[3], conflict: type === 'u' });
    }
  }
  return state;
}

export async function projectGitStatus(cwd, env) {
  const root = await repository(cwd, env);
  return root && statusAt(root, cwd, gitCommand(root, env, 15_000));
}

const isStaged = entry => !entry.conflict && entry.index !== '.' && entry.index !== '?';
const isUnstaged = entry => entry.conflict || entry.worktree !== '.';

function changedEntry(state, path, matches) {
  const entry = state.entries.find(entry => entry.path === path && matches(entry));
  if (!entry) throw new Error('Git 文件状态已变化，请刷新后重试。');
  return entry;
}

function entryPaths(entry) {
  return entry.originalPath ? [entry.path, entry.originalPath] : [entry.path];
}

async function diff(git, state, { path, staged }) {
  const entry = changedEntry(state, path, staged ? isStaged : isUnstaged);
  const flags = ['--no-ext-diff', '--no-textconv', '--no-color'];
  if (entry.index === '?') {
    try {
      return await git('diff', '--no-index', ...flags, '--', '/dev/null', './' + entry.path);
    } catch (error) {
      if (error.code === 1 && error.stdout) return error.stdout;
      throw error;
    }
  }
  return git('--literal-pathspecs', 'diff', ...flags, ...(staged ? ['--cached'] : []), '--', ...entryPaths(entry));
}

async function push(git, state, remote) {
  if (!state.branch || !state.oid) throw new Error('当前分支尚无可推送的提交。');
  if (state.upstream) {
    const upstream = await git('for-each-ref', '--format=%(upstream:remotename)%00%(upstream:remoteref)', 'refs/heads/' + state.branch);
    const [name, ref] = upstream.split('\0');
    if (!name || !ref?.startsWith('refs/heads/')) throw new Error('当前分支的上游不可用。');
    return git('push', '--', name, 'HEAD:' + ref);
  }
  if (!state.remotes.includes(remote)) throw new Error('请选择要推送到的远端。');
  return git('push', '--set-upstream', '--', remote, 'HEAD:refs/heads/' + state.branch);
}

export async function runProjectGitAction(cwd, env, input) {
  const root = await repository(cwd, env);
  if (!root || root !== input.root) throw new Error('Git 工作目录已变更，请刷新后重试。');
  const { type, path } = input;
  const readOnly = type === 'diff';
  if (!readOnly) {
    if (pendingActions.has(root)) throw new Error('此工作区已有 Git 操作正在进行。');
    pendingActions.add(root);
  }
  try {
    const git = gitCommand(root, { ...env, GIT_TERMINAL_PROMPT: '0' }, 120_000);
    const state = await statusAt(root, cwd, git);
    if (state.branch !== input.branch || (!state.branch && state.oid !== input.oid)) {
      throw new Error('Git 分支已变更，请刷新后重试。');
    }
    switch (type) {
      case 'diff':
        return await diff(git, state, input);
      case 'stage': {
        if (path === undefined) return await git('add', '-A', '--', '.');
        const entry = changedEntry(state, path, isUnstaged);
        const paths = /[RC]/.test(entry.worktree) ? entryPaths(entry) : [entry.path];
        return await git('--literal-pathspecs', 'add', '-A', '--', ...paths);
      }
      case 'unstage':
        return await git('--literal-pathspecs', 'reset', '-q', '--', ...(path === undefined ? ['.'] : entryPaths(changedEntry(state, path, isStaged))));
      case 'commit': {
        const message = typeof input.message === 'string' ? input.message.trim() : '';
        if (!message || message.length > 8000 || message.includes('\0')) throw new Error('请输入有效的 Git 提交说明。');
        if (!state.entries.some(isStaged)) throw new Error('没有已暂存的变更。');
        if (state.entries.some(entry => entry.conflict)) throw new Error('请先解决 Git 冲突并暂存相关文件。');
        return await git('commit', '-m', message);
      }
      case 'fetch':
        return await git('fetch', '--all');
      case 'pull':
        if (!state.upstream) throw new Error('当前分支尚未设置上游。');
        return await git('pull', '--ff-only', '--no-rebase', '--no-autostash');
      case 'push':
        return await push(git, state, input.remote);
      default:
        throw new Error('不支持此 Git 操作。');
    }
  } catch (error) {
    if (typeof error.stderr === 'string' && error.stderr.trim()) throw new Error(error.stderr.trim().slice(-4000));
    throw error;
  } finally {
    if (!readOnly) pendingActions.delete(root);
  }
}
