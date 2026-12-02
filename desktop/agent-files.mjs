import { watch } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const excluded = new Set(['.git', 'node_modules', '.venv', '__pycache__']);
function workspacePath(cwd, path) {
  if (!path || isAbsolute(path)) return null;
  const target = join(cwd, path);
  const rel = relative(cwd, target);
  return !rel || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`) ? null : target;
}

async function regularFile(target) {
  try {
    const info = await lstat(target);
    return info.isFile() && relative(target, await realpath(target)) === '';
  } catch { return false; }
}

export function trackAgentFiles(cwd, onError = () => {}) {
  let active;
  return {
    start() {
      if (active) return;
      const paths = new Set();
      try {
        const watcher = watch(cwd, { recursive: true, persistent: false }, (_event, filename) => {
          const path = filename?.split(sep).join('/');
          if (!path || path.split('/').some(part => excluded.has(part.toLowerCase())) || !workspacePath(cwd, path)) return;
          paths.delete(path);
          paths.add(path);
        });
        const turn = { watcher, paths };
        active = turn;
        watcher.on('error', error => {
          watcher.close();
          onError(error);
        });
      } catch (error) {
        onError(error);
      }
    },
    async finish() {
      const turn = active;
      active = undefined;
      if (!turn) return [];
      // Filesystem notifications and the terminal's completion message arrive independently.
      await delay(100);
      turn.watcher.close();
      const candidates = [...turn.paths].reverse();
      const files = [];
      for (let offset = 0; offset < candidates.length; offset += 32) {
        const batch = candidates.slice(offset, offset + 32);
        const exists = await Promise.all(batch.map(path => regularFile(workspacePath(cwd, path))));
        files.push(...batch.filter((_path, index) => exists[index]));
      }
      return files;
    },
    cancel() {
      active?.watcher.close();
      active = undefined;
    },
  };
}

export async function resolveAgentFile(delivery, path) {
  const unavailable = () => new Error('文件已移动、删除或无法访问。');
  if (!delivery?.paths.includes(path)) throw unavailable();
  const { cwd } = delivery;
  const target = workspacePath(cwd, path);
  if (target && await regularFile(target)) return target;
  throw unavailable();
}
