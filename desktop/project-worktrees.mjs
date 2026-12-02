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

export async function createProjectWorktree({ dataPath, projectId, project, source = project, env, t = text => text }) {
  const git = executable('git', process.platform === 'win32' ? { ...env, PATHEXT: '.EXE' } : env);
  if (!git) throw new Error(t('创建 Git worktree 需要安装 Git 并将其加入 PATH。'));
  const gitEnv = { ...env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE']) delete gitEnv[name];
  const run = async (...args) => (await exec(git, args, { cwd: source, env: gitEnv, windowsHide: true, maxBuffer: 2 * 1024 * 1024 })).stdout.replace(/\r?\n$/, '');
  const topLevel = await run('rev-parse', '--show-toplevel').catch(() => null);
  if (!topLevel) throw new Error(t('此文件夹需要是 Git 仓库才能创建 worktree。'));
  const head = await run('rev-parse', '--verify', 'HEAD^{commit}').catch(() => null);
  if (!head) throw new Error(t('Git 仓库至少需要一次提交才能创建 worktree。'));
  const repository = projectPath(topLevel);
  const subdirectory = relative(repository, source);
  if (subdirectory && (!within(repository, source) ||
    await run('cat-file', '-t', `${head}:${subdirectory.split(sep).join('/')}`).catch(() => null) !== 'tree')) {
    throw new Error(t('请先将项目子目录提交到 Git，再创建 worktree。'));
  }
  const parent = folder(dataPath, projectId);
  await mkdir(parent, { recursive: true });
  const id = randomUUID();
  const checkout = join(parent, id);
  const branch = `flycode/${id}`;
  const record = join(parent, `${id}.json`);
  await writeFile(record, JSON.stringify({ project, subdirectory }), { flag: 'wx' });
  try {
    await run(...(process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : []), 'worktree', 'add', '-b', branch, checkout, head);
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
      if (within(root, cwd)) result.push({ root, cwd, branch: `flycode/${id}` });
    } catch { /* A worktree may have been moved or removed outside FlyCode. */ }
  }
  return result;
}
