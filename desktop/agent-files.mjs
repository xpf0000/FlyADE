import { lstatSync, opendirSync, realpath as realpathCallback, realpathSync, watch } from 'node:fs';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, join, parse, posix, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const excluded = new Set(['.git', 'node_modules', '.venv', '__pycache__']);
const canonicalPath = process.platform === 'win32' ? promisify(realpathCallback.native) : realpath;
// The main process retains the original paths array for each in-memory delivery.
const deliveryRoots = new WeakMap();
function workspacePath(cwd, path) {
  if (!path || isAbsolute(path)) return null;
  const target = join(cwd, path);
  const rel = relative(cwd, target);
  return !rel || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`) ? null : target;
}

async function regularFile(target, modifiedSince = -Infinity) {
  try {
    const info = await lstat(target);
    return info.isFile() && info.mtimeMs >= modifiedSince && relative(target, await realpath(target)) === '';
  } catch { return false; }
}

export async function reportedAgentPath(path) {
  if (typeof path !== 'string' || !path || path.length > 8192 || path.includes('\0') ||
      !isAbsolute(path) || (process.platform === 'win32' && parse(path).root.length === 1)) return null;
  try {
    const target = await canonicalPath(path);
    return (await lstat(target)).isFile() ? target : null;
  } catch { return null; }
}

export function mergeAgentFiles(cwd, watched, reports) {
  const recorded = deliveryRoots.get(watched);
  const root = recorded?.root ?? cwd;
  const paths = new Set(watched);
  const reported = new Map();
  for (const file of reports) {
    const local = relative(root, file.path);
    const external = !workspacePath(root, local);
    const key = external ? file.path : local.split(sep).join('/');
    paths.add(key);
    reported.set(key, { ...file, external });
  }
  const merged = [...paths];
  if (recorded) deliveryRoots.set(merged, recorded);
  return { cwd, paths: merged, reported: Object.fromEntries(reported) };
}

function wallTime() {
  const precise = performance.timeOrigin + performance.now();
  const current = Date.now();
  // The system clock can be adjusted while the desktop application is open.
  return Math.abs(current - precise) < 2 ? precise : current;
}

// FSEvents can coalesce changes across turns. Capture exact turn boundaries for
// small trees and sample larger ones without walking a dependency or a large archive.
function macSnapshot(root) {
  const files = new Map();
  const directories = new Map([['.', false]]);
  const directoryTimes = new Map();
  const pending = ['.'];
  const deadline = performance.now() + 12;
  let entries = 0;
  for (let i = 0; i < pending.length && entries < 512 && performance.now() < deadline; i++) {
    const parent = pending[i];
    const absolute = join(root, parent);
    let directory;
    try {
      if (realpathSync.native(absolute) !== absolute) continue;
      directoryTimes.set(parent, lstatSync(absolute, { bigint: true }).mtimeNs);
      directory = opendirSync(absolute);
      for (let n = 0; n < 128 && entries < 512 && performance.now() < deadline; n++, entries++) {
        const entry = directory.readSync();
        if (!entry) { directories.set(parent, true); break; }
        if (excluded.has(entry.name.toLowerCase())) continue;
        const path = posix.join(parent, entry.name);
        if (entry.isDirectory()) {
          directories.set(path, false);
          pending.push(path);
        } else if (entry.isFile()) {
          const stat = lstatSync(join(root, path), { bigint: true, throwIfNoEntry: false });
          if (stat?.isFile()) files.set(path, `${stat.ino}/${stat.size}/${stat.mtimeNs}`);
        }
      }
    } catch { /* A file or directory can disappear while a process is writing. */ }
    finally { directory?.closeSync(); }
  }
  return { files, directories, directoryTimes, complete: ![...directories.values()].includes(false) };
}

function includedInSnapshot(snapshot, path) {
  if (snapshot.files.has(path)) return true;
  let parent = posix.dirname(path);
  while (!snapshot.directories.has(parent)) parent = posix.dirname(parent);
  return snapshot.directories.get(parent);
}

async function collectChangedDirectories(turn, after) {
  for (const [parent, timestamp] of after.directoryTimes) {
    if (after.directories.get(parent) || timestamp === turn.before.directoryTimes.get(parent)) continue;
    const absolute = join(turn.root, parent);
    try {
      if (await realpath(absolute) !== absolute) continue;
      // Only a directory whose entries changed and overflowed the sample needs
      // to be enumerated. Its unchanged siblings can contain millions of files.
      for await (const entry of await opendir(absolute)) {
        if (entry.isFile() && !excluded.has(entry.name.toLowerCase())) turn.paths.add(posix.join(parent, entry.name));
      }
    } catch { /* A directory can already have been moved away. */ }
  }
}

export function trackAgentFiles(cwd, onError = () => {}) {
  let active;
  let draining;
  return {
    start() {
      if (active) return;
      // macOS drains overlapping native events against each turn's time window.
      // Other backends stop the previous watcher before a new submission writes.
      if (!draining?.before) draining?.watcher.close();
      draining = undefined;
      const startedAt = Date.now();
      const paths = new Set();
      const renamed = new Set();
      try {
        const root = realpathSync(cwd);
        const identity = lstatSync(root, { bigint: true });
        const watcher = watch(root, { recursive: true, persistent: false }, (event, filename) => {
          const path = filename?.split(sep).join('/');
          if (!path || path.split('/').some(part => excluded.has(part.toLowerCase())) || !workspacePath(cwd, path)) return;
          if (event === 'rename') renamed.add(path);
          paths.delete(path);
          paths.add(path);
        });
        const before = process.platform === 'darwin' ? macSnapshot(root) : null;
        const turn = { watcher, paths, renamed, startedAt: before ? wallTime() : startedAt,
          root, identity, before };
        active = turn;
        watcher.on('error', error => {
          watcher.close();
          if (active === turn) active = undefined;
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
      const finishedAt = wallTime();
      const after = turn.before && macSnapshot(turn.root);
      // Filesystem notifications and the terminal's completion message arrive independently.
      draining = turn;
      if (!after) await delay(100);
      else if (!after.complete || !turn.before.complete) await Promise.all([delay(600), collectChangedDirectories(turn, after)]);
      turn.watcher.close();
      if (draining === turn) draining = undefined;
      if (after) {
        for (const [path, fingerprint] of after.files) {
          if (fingerprint !== turn.before.files.get(path)) turn.paths.add(path);
        }
      }
      const candidates = [...turn.paths].reverse();
      const files = [];
      for (let offset = 0; offset < candidates.length; offset += 32) {
        const batch = candidates.slice(offset, offset + 32);
        // Reads can trigger change events on Windows. A rename can preserve an old mtime.
        const changed = await Promise.all(batch.map(async path => {
          const target = workspacePath(turn.root, path);
          if (after && includedInSnapshot(turn.before, path) && includedInSnapshot(after, path)) {
            return after.files.has(path) && turn.before.files.get(path) !== after.files.get(path) && regularFile(target);
          }
          if (after) {
            // A late native rename may describe an item created before the turn.
            const stat = await lstat(target).catch(() => null);
            if (!stat) return false;
            const timestamp = turn.renamed.has(path) ? stat.ctimeMs : stat.mtimeMs;
            if (timestamp < turn.startedAt || timestamp > finishedAt) return false;
          }
          return regularFile(target, turn.renamed.has(path) ? undefined : turn.startedAt);
        }));
        files.push(...batch.filter((_path, index) => changed[index]));
      }
      if (files.length) deliveryRoots.set(files, { root: turn.root, identity: turn.identity });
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
  if (delivery.reported && Object.hasOwn(delivery.reported, path)) {
    const original = delivery.reported[path].path;
    const target = await reportedAgentPath(original);
    if (target && !relative(original, target)) return target;
    throw unavailable();
  }
  const { cwd } = delivery;
  const target = workspacePath(cwd, path);
  const root = await realpath(cwd).catch(() => null);
  if (target && root) {
    const recorded = deliveryRoots.get(delivery.paths);
    if (recorded) {
      const info = await lstat(root, { bigint: true }).catch(() => null);
      if (relative(root, recorded.root) || info?.dev !== recorded.identity.dev || info?.ino !== recorded.identity.ino ||
        info?.birthtimeNs !== recorded.identity.birthtimeNs) throw unavailable();
    }
    const canonicalTarget = workspacePath(root, path);
    if (await regularFile(canonicalTarget)) return recorded ? canonicalTarget : target;
  }
  throw unavailable();
}
