import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { executable } from './agents.mjs';
import { projectPath, validNativeId } from './workspace.mjs';

const exec = promisify(execFile);
const folder = (dataPath, projectId) => join(dataPath, 'worktrees', projectId);

function within(root, path) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

export function gitCommand(cwd, env, timeout = 0) {
  const git = executable('git', process.platform === 'win32' ? { ...env, PATHEXT: '.EXE' } : env);
  if (!git) return null;
  const gitEnv = { ...env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE']) delete gitEnv[name];
  return async (...args) => (await exec(git, args, { cwd, env: gitEnv, timeout, windowsHide: true, maxBuffer: 2 * 1024 * 1024 })).stdout.replace(/\r?\n$/, '');
}

async function openProjectGit(source, env, t) {
  const run = gitCommand(source, env);
  if (!run) throw new Error(t('创建 Git worktree 需要安装 Git 并将其加入 PATH。'));
  const topLevel = await run('rev-parse', '--show-toplevel').catch(() => null);
  if (!topLevel) throw new Error(t('此文件夹需要是 Git 仓库才能创建 worktree。'));
  return { run, repository: projectPath(topLevel) };
}

export async function readGitHead(cwd, env) {
  const run = gitCommand(cwd, env, 2000);
  if (!run) return null;
  try {
    const ref = await run('symbolic-ref', '--quiet', 'HEAD');
    return { branch: ref.replace(/^refs\/heads\//, '') };
  } catch (error) {
    if (error.code !== 1) return null;
    const commit = await run('rev-parse', '--short', 'HEAD').catch(() => null);
    return commit ? { commit } : null;
  }
}

export async function listProjectBranches({ project, env, t = text => text }) {
  const { run } = await openProjectGit(project, env, t);
  const [refs, current] = await Promise.all([
    run('for-each-ref', '--format=%(refname)%09%(symref)', 'refs/heads/', 'refs/remotes/'),
    run('symbolic-ref', '--quiet', 'HEAD').catch(() => null),
  ]);
  const branches = refs.split(/\r?\n/).flatMap(line => {
    const [ref, symbolic] = line.split('\t');
    return ref && !symbolic ? [ref] : [];
  });
  return { branches, currentRef: branches.includes(current) ? current : null };
}

export async function createProjectWorktree({ dataPath, projectId, project, source = project, baseRef, env, t = text => text }) {
  const { run, repository } = await openProjectGit(source, env, t);
  let startPoint;
  if (baseRef == null) {
    startPoint = await run('rev-parse', '--verify', 'HEAD^{commit}').catch(() => null);
    if (!startPoint) throw new Error(t('Git 仓库至少需要一次提交才能创建 worktree。'));
  } else {
    if (typeof baseRef === 'string' && /^refs\/(heads|remotes)\//.test(baseRef)) {
      startPoint = await run('show-ref', '--verify', '--hash', '--', baseRef).catch(() => null);
    }
    if (!startPoint) throw new Error(t('所选基准分支不可用，请重新选择。'));
  }
  const subdirectory = relative(repository, source);
  if (subdirectory && (!within(repository, source) ||
    await run('cat-file', '-t', `${startPoint}:${subdirectory.split(sep).join('/')}`).catch(() => null) !== 'tree')) {
    throw new Error(t(baseRef == null ? '请先将项目子目录提交到 Git，再创建 worktree。' : '所选基准分支不包含项目子目录。'));
  }
  const parent = folder(dataPath, projectId);
  await mkdir(parent, { recursive: true });
  const id = randomUUID();
  const checkout = join(parent, id);
  const branch = `flyade/${id}`;
  const record = join(parent, `${id}.json`);
  await writeFile(record, JSON.stringify({ project, subdirectory }), { flag: 'wx' });
  try {
    await run(...(process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : []), 'worktree', 'add', '-b', branch, checkout, startPoint);
  } catch (error) {
    await rm(record, { force: true }).catch(() => {});
    const detail = error.stderr?.trim().slice(-3000) || error.message;
    throw new Error(`${t('无法创建 Git worktree。')}\n${detail}`);
  }
  const root = projectPath(checkout);
  const cwd = projectPath(join(root, subdirectory));
  if (!within(root, cwd)) throw new Error(t('项目目录超出了 Git worktree 的范围。'));
  return { root, cwd, branch };
}

export async function listProjectWorktrees({ dataPath, projectId, project, worktreeId }) {
  const parent = folder(dataPath, projectId);
  const entries = await readdir(parent, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const result = [];
  for (const entry of entries) {
    const id = entry.name.slice(0, -5);
    if (!entry.isFile() || !entry.name.endsWith('.json') || !validNativeId(id)) continue;
    if (worktreeId && id !== worktreeId) continue;
    try {
      const record = JSON.parse(await readFile(join(parent, entry.name), 'utf8'));
      if (record.project !== project || typeof record.subdirectory !== 'string') continue;
      const checkout = resolve(parent, id);
      const root = projectPath(checkout);
      if (!within(projectPath(parent), root)) continue;
      const cwd = projectPath(resolve(root, record.subdirectory));
      if (within(root, cwd)) result.push({ root, cwd, branch: `flyade/${id}` });
    } catch { /* A worktree may have been moved or removed outside FlyADE. */ }
  }
  return result;
}
