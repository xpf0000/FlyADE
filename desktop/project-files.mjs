import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, mkdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { access, cp, lstat, mkdir, mkdtemp, open, readdir, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { captureFilesId, isCaptureDirectory } from './capture-paths.mjs';
import { imageMimeType } from './image-formats.mjs';

const maxTextBytes = 2 * 1024 * 1024;
const maxImageBytes = 64 * 1024 * 1024;
const maxBatchEntries = 128;
const bom = Buffer.from([0xef, 0xbb, 0xbf]);
const utf8 = new TextDecoder('utf-8', { fatal: true });
const collator = new Intl.Collator(undefined, { numeric: true });

function validName(name) {
  if (process.platform === 'win32' && typeof name === 'string'
    && (/[\\:<>"|?*]|[ .]$/.test(name) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name))) return false;
  return typeof name === 'string' && name.length > 0 && name !== '.' && name !== '..'
    && !name.includes('/') && !name.includes('\0');
}

function segments(path, allowRoot) {
  if (allowRoot && path === '') return [];
  if (typeof path !== 'string' || !path.split('/').every(validName)) throw new Error('请选择项目内的相对路径。');
  return path.split('/');
}

function joined(parent, name) {
  if (!validName(name)) throw new Error('请输入有效的文件或文件夹名称。');
  return parent ? `${parent}/${name}` : name;
}

function type(stat) {
  if (stat.isDirectory()) return 'directory';
  if (stat.isFile()) return 'file';
  return stat.isSymbolicLink() ? 'symlink' : 'other';
}

function within(path, folder) {
  const ref = relative(folder, path);
  return ref === '' || !(ref === '..' || ref.startsWith(`..${sep}`) || isAbsolute(ref));
}

function fingerprint(stat) {
  return `${stat.dev}/${stat.ino}/${stat.size}/${stat.mtimeNs}/${stat.ctimeNs}`;
}

function revisionFor(info, data) {
  const version = `${info.dev}/${info.ino}/${info.size}/${info.mtimeNs}`;
  return createHash('sha256').update(version).update(data).digest('hex');
}

function errorFor(error) {
  if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return new Error('找不到此文件或文件夹，请刷新文件树。');
  if (error.code === 'EEXIST' || error.code === 'ENOTEMPTY') return new Error('目标位置已存在同名文件或文件夹。');
  if (error.code === 'EACCES' || error.code === 'EPERM') return new Error('没有权限访问或修改此文件。');
  if (error.code === 'ELOOP') return new Error('项目文件操作无法跟随符号链接。');
  if (error.code === 'EXDEV') return new Error('文件位于不同磁盘，可先复制，再处理原文件。');
  return error;
}

async function metadata(path) {
  const info = await lstat(path, { bigint: true });
  return { path, info, kind: type(info) };
}

async function existingItem(path) {
  try { return await metadata(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function sameItem(left, right) {
  return left.kind === right.kind && left.info.dev === right.info.dev && left.info.ino === right.info.ino;
}

function versionAfterRename(info) {
  return `${info.dev}/${info.ino}/${info.size}/${info.mtimeNs}`;
}

async function stageCopy(item, target) {
  await cp(item.path, target, {
    recursive: true, force: false, errorOnExist: true, mode: constants.COPYFILE_EXCL,
    filter: async source => Boolean(assertUsable(await metadata(source))),
  });
}

function assertUsable(item) {
  if (item.kind === 'symlink') throw new Error('项目文件操作无法跟随符号链接。');
  if (item.kind === 'other') throw new Error('无法访问此类型的文件。');
  return item;
}

async function readContent(item, limit) {
  if (item.kind !== 'file') throw new Error('请选择一个文件。');
  const fd = await open(item.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await fd.stat({ bigint: true });
    if (!info.isFile()) throw new Error('请选择一个文件。');
    if (info.dev !== item.info.dev || info.ino !== item.info.ino) throw new Error('文件正在被修改，请重新打开。');
    if (info.size > BigInt(limit)) return null;
    const chunks = [];
    let remaining = limit + 1;
    while (remaining > 0) {
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, remaining));
      const { bytesRead } = await fd.read(chunk, 0, chunk.length);
      if (!bytesRead) break;
      chunks.push(chunk.subarray(0, bytesRead));
      remaining -= bytesRead;
    }
    if (!remaining) return null;
    const data = Buffer.concat(chunks);
    const stat = fingerprint(info);
    if (stat !== fingerprint(await fd.stat({ bigint: true }))) throw new Error('文件正在被修改，请重新打开。');
    return { data, info, stat };
  } finally {
    await fd.close();
  }
}

async function readText(item) {
  const content = await readContent(item, maxTextBytes);
  if (!content) return { kind: 'binary', reason: 'large' };
  const { data, info, stat } = content;
  if (data.includes(0)) return { kind: 'binary', reason: 'encoding' };
  try {
    const text = utf8.decode(data);
    const revision = revisionFor(info, data);
    return { kind: 'text', text, revision, stat, mode: Number(info.mode) & 0o777, hasBom: data.subarray(0, 3).equals(bom) };
  } catch {
    return { kind: 'binary', reason: 'encoding' };
  }
}

function available(path) {
  try { lstatSync(path); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  throw new Error('目标位置已存在同名文件或文件夹。');
}

// Reserve the destination before rename so a concurrent create never becomes an overwrite.
function moveNew(item, target) {
  // Windows can rename a directory only to a vacant destination.
  if (item.kind === 'directory' && process.platform === 'win32') {
    available(target);
    renameSync(item.path, target);
    return;
  }
  if (item.kind === 'directory') mkdirSync(target);
  else writeFileSync(target, '', { flag: 'wx' });
  try { renameSync(item.path, target); }
  catch (error) {
    if (item.kind === 'directory') rmdirSync(target);
    else rmSync(target);
    throw error;
  }
}

async function captureEntry(folder, entry, atRoot) {
  const absolute = join(folder, entry.name);
  try {
    const { info, kind } = await metadata(absolute);
    if (atRoot && kind === 'directory' && isCaptureDirectory(entry.name)) {
      // Show the saved PNG directly while retaining its real path for file operations.
      const children = await readdir(absolute, { withFileTypes: true });
      const [file] = children;
      if (children.length === 1 && file.isFile() && validName(file.name) && !file.name.startsWith('.') && /\.png$/i.test(file.name)) {
        const image = await metadata(join(absolute, file.name));
        if (image.kind === 'file') {
          return { name: file.name, path: joined(entry.path, file.name), kind: 'file', modifiedAt: Number(image.info.mtimeMs) };
        }
      }
    }
    return { ...entry, kind, modifiedAt: Number(info.mtimeMs) };
  } catch (error) {
    if (error.code === 'EACCES' || error.code === 'EPERM') return entry;
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  }
}

export function createProjectFiles({ getProjectRoot, getCaptureRoot, trashItem, revealItem }) {
  let pendingMutation = Promise.resolve();
  let pendingCopy;
  const action = fn => async input => {
    try { return await fn(input); } catch (error) { throw errorFor(error); }
  };
  const mutate = fn => action(input => {
    const result = pendingMutation.then(() => fn(input));
    pendingMutation = result.catch(() => {});
    return result;
  });

  async function locate(projectId, path, { allowRoot = false, allowSpecial = false } = {}) {
    const names = segments(path, allowRoot);
    if (typeof projectId !== 'string' || !projectId) throw new Error('找不到此项目。');
    const root = await (projectId === captureFilesId ? getCaptureRoot?.() : getProjectRoot(projectId));
    if (!root || !isAbsolute(root)) throw new Error('找不到此项目。');
    if (relative(root, await realpath(root)) !== '') throw new Error('项目位置已更改，请在项目设置中重新选择。');
    let current = assertUsable(await metadata(root));
    if (current.kind !== 'directory') throw new Error('项目文件夹不可用。');
    for (const [index, name] of names.entries()) {
      if (current.kind !== 'directory') throw new Error('请选择项目内的文件夹。');
      current = await metadata(join(current.path, name));
      if (!allowSpecial || index < names.length - 1) assertUsable(current);
    }
    return current;
  }

  async function directory(projectId, path) {
    const item = await locate(projectId, path, { allowRoot: true });
    if (item.kind !== 'directory') throw new Error('请选择一个目标文件夹。');
    return item;
  }

  function startCopy(projectId, destination, items, load) {
    if (!items.length) return { paths: [] };
    const first = assertUsable(items[0]);
    const id = randomUUID();
    pendingCopy = { id, projectId, destination, load };
    return { copy: { id, count: items.length, name: basename(first.path), kind: first.kind } };
  }

  function stagedCopy(id) {
    if (pendingCopy?.id !== id) throw new Error('复制请求已失效，请重试。');
    return pendingCopy;
  }

  async function planCopy(copy, name) {
    const { projectId, destination, load } = copy;
    const folder = await directory(projectId, destination);
    const sources = await load();
    if (name !== undefined && (sources.length !== 1 || !validName(name))) {
      throw new Error('请输入有效的文件或文件夹名称。');
    }
    const conflicts = [];
    const entries = [];
    const planned = new Map();
    const parents = new Map([[folder.path, folder]]);
    const add = async (item, path, target) => {
      assertUsable(item);
      const key = process.platform === 'win32' ? target.toLowerCase() : target;
      const existing = await existingItem(target);
      const earlier = planned.get(key);
      if (!earlier && existing?.kind === 'directory' && item.kind === 'directory' && !sameItem(item, existing)) {
        parents.set(target, existing);
        for (const child of await readdir(item.path)) {
          await add(await metadata(join(item.path, child)), joined(path, child), join(target, child));
        }
        return;
      }
      const entry = { item, path, target, key, existing };
      if (existing || earlier) {
        entry.conflict = conflicts.length;
        const canOverwrite = item.kind === 'file'
          && (!existing || (existing.kind === 'file' && !sameItem(item, existing)))
          && (!earlier || earlier.item.kind === 'file');
        conflicts.push({ path, canOverwrite });
        if (canOverwrite) planned.set(key, entry);
      } else {
        planned.set(key, entry);
      }
      entries.push(entry);
    };
    for (const item of sources) {
      if (within(folder.path, item.path)) throw new Error('文件夹无法复制或移动到自身或其子目录。');
      const targetName = name ?? basename(item.path);
      await add(item, joined(destination, targetName), join(folder.path, targetName));
    }
    return { folder, sources, parents, entries, conflicts };
  }

  async function commitCopy(copy, choices) {
    const plan = copy.plan;
    if (!plan || !Array.isArray(choices) || choices.length !== plan.conflicts.length
      || plan.conflicts.some(({ canOverwrite }, index) => choices[index] !== 'skip' && (choices[index] !== 'overwrite' || !canOverwrite))) {
      throw new Error('请选择如何处理同名文件。');
    }
    const winners = new Map();
    for (const entry of plan.entries) {
      if (entry.conflict === undefined || choices[entry.conflict] === 'overwrite') winners.set(entry.key, entry);
    }
    const entries = [...winners.values()];
    if (!entries.length) return { paths: [], overwritten: [] };

    const changed = () => new Error('目标位置或源文件已更改，请重新复制。');
    const currentFolder = await directory(copy.projectId, copy.destination);
    if (relative(currentFolder.path, plan.folder.path) || !sameItem(currentFolder, plan.folder)) throw changed();
    const sources = await copy.load();
    if (sources.length !== plan.sources.length || sources.some((source, index) => {
      const before = plan.sources[index];
      return relative(before.path, source.path) || !sameItem(before, source);
    })) throw changed();
    const stage = await mkdtemp(join(currentFolder.path, '.flycode-copy-'));
    const applied = [];
    let preserveStage = false;
    try {
      for (const [index, entry] of entries.entries()) {
        entry.staged = join(stage, `new-${index}`);
        await stageCopy(entry.item, entry.staged);
      }
      const verified = await directory(copy.projectId, copy.destination);
      if (copy !== pendingCopy || relative(verified.path, currentFolder.path) || !sameItem(verified, currentFolder)) throw changed();
      for (const [path, parent] of plan.parents) {
        const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
        if (!info?.isDirectory() || !sameItem(parent, { kind: 'directory', info })) throw changed();
      }
      for (const [index, entry] of entries.entries()) {
        const current = lstatSync(entry.target, { bigint: true, throwIfNoEntry: false });
        if ((current && fingerprint(current)) !== (entry.existing && fingerprint(entry.existing.info))) throw changed();
        const backup = entry.existing ? join(stage, `original-${index}`) : null;
        if (backup) renameSync(entry.target, backup);
        const step = { entry, backup, installed: null };
        applied.push(step);
        if (backup && versionAfterRename(lstatSync(backup, { bigint: true })) !== versionAfterRename(current)) throw changed();
        const stagedVersion = versionAfterRename(lstatSync(entry.staged, { bigint: true }));
        moveNew({ ...entry.item, path: entry.staged }, entry.target);
        step.installed = stagedVersion;
      }
      return { paths: entries.map(entry => entry.path), overwritten: entries.filter(entry => entry.existing).map(entry => entry.path) };
    } catch (error) {
      for (const { entry, backup, installed } of applied.reverse()) {
        try {
          if (installed) {
            const info = lstatSync(entry.target, { bigint: true, throwIfNoEntry: false });
            if (info && versionAfterRename(info) !== installed) throw changed();
            if (info) renameSync(entry.target, entry.staged);
          }
          if (backup) moveNew({ kind: 'file', path: backup }, entry.target);
        } catch {
          preserveStage = true;
        }
      }
      if (preserveStage) throw new Error(`复制未能完整回滚，原文件备份位于：${stage}`);
      throw error;
    } finally {
      if (!preserveStage) await rm(stage, { recursive: true, force: true });
    }
  }

  async function transferItems(projectId, destination, sources, move) {
    const folder = await directory(projectId, destination);
    const entries = sources.map(item => {
      const name = basename(item.path);
      const path = joined(destination, name);
      if (within(folder.path, item.path)) throw new Error('文件夹无法复制或移动到自身或其子目录。');
      return { item: assertUsable(item), name, path, target: join(folder.path, name) };
    });
    const targets = new Set();
    for (const { target } of entries) {
      if (targets.has(target)) throw new Error('目标位置已存在同名文件或文件夹。');
      targets.add(target);
      available(target);
    }
    if (!entries.length) return { paths: [] };

    const stage = move ? null : await mkdtemp(join(folder.path, '.flycode-copy-'));
    const completed = [];
    try {
      if (stage) {
        for (const { item, name } of entries) {
          await stageCopy(item, join(stage, name));
        }
      }
      for (const { item, name, target } of entries) {
        moveNew(stage ? { ...item, path: join(stage, name) } : item, target);
        completed.push({ item, target });
      }
    } catch (error) {
      for (const { item, target } of completed.reverse()) {
        if (stage) rmSync(target, { recursive: true, force: true });
        else moveNew({ ...item, path: target }, item.path);
      }
      throw error;
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true });
    }
    return { paths: entries.map(entry => entry.path) };
  }

  return {
    list: action(async ({ projectId, path, showHidden }) => {
      const folder = await directory(projectId, path);
      const entries = (await readdir(folder.path, { withFileTypes: true }))
        .filter(entry => validName(entry.name) && (showHidden === true || !entry.name.startsWith('.')))
        .map(entry => ({ name: entry.name, path: joined(path, entry.name), kind: type(entry) }));
      if (projectId === captureFilesId) {
        const captures = await Promise.all(entries.map(entry => captureEntry(folder.path, entry, path === '')));
        return captures.filter(Boolean).sort((left, right) => Number(right.kind === 'file') - Number(left.kind === 'file')
          || (right.modifiedAt ?? 0) - (left.modifiedAt ?? 0) || collator.compare(left.path, right.path));
      }
      return entries.sort((left, right) => Number(right.kind === 'directory') - Number(left.kind === 'directory')
        || collator.compare(left.name, right.name));
    }),
    read: action(async ({ projectId, path }) => {
      const result = await readText(await locate(projectId, path));
      if (result.kind !== 'text') return result;
      return { kind: result.kind, text: result.text, revision: result.revision };
    }),
    previewImage: action(async ({ projectId, path }) => {
      const item = await locate(projectId, path);
      const mime = imageMimeType(path);
      if (!mime) throw new Error('此图片格式不支持预览。');
      const content = await readContent(item, maxImageBytes);
      if (!content) throw new Error('图片超过 64 MiB，请用默认应用打开。');
      return { mime, bytes: content.data };
    }),
    save: mutate(async ({ projectId, path, text, revision }) => {
      if (typeof text !== 'string' || text.includes('\0') || Buffer.byteLength(text) > maxTextBytes) {
        throw new Error('只能保存不超过 2 MiB 的 UTF-8 文本。');
      }
      const item = await locate(projectId, path);
      const current = await readText(item);
      if (current.kind !== 'text') throw new Error('此文件无法在编辑器中修改。');
      if (current.revision !== revision) throw new Error('此文件已在外部修改。请先备份未保存的内容，再重新读取。');
      if (current.text === text) return { revision };
      const data = current.hasBom ? Buffer.concat([bom, Buffer.from(text)]) : Buffer.from(text);
      if (data.length > maxTextBytes) throw new Error('只能保存不超过 2 MiB 的 UTF-8 文本。');
      await access(item.path, constants.W_OK);
      const stage = await mkdtemp(join(dirname(item.path), '.flycode-save-'));
      try {
        const temporary = join(stage, 'content');
        const fd = await open(temporary, 'wx', current.mode);
        try { await fd.writeFile(data); await fd.chmod(current.mode); await fd.sync(); }
        finally { await fd.close(); }
        await locate(projectId, path);
        if (fingerprint(lstatSync(item.path, { bigint: true })) !== current.stat) {
          throw new Error('此文件已在外部修改。请先备份未保存的内容，再重新读取。');
        }
        renameSync(temporary, item.path);
        return { revision: revisionFor(lstatSync(item.path, { bigint: true }), data) };
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
    }),
    create: mutate(async ({ projectId, parent, name, kind }) => {
      const path = joined(parent, name);
      const folder = await directory(projectId, parent);
      const target = join(folder.path, name);
      if (kind === 'directory') await mkdir(target);
      else if (kind === 'file') await writeFile(target, '', { flag: 'wx' });
      else throw new Error('请选择文件或文件夹。');
      return { path };
    }),
    rename: mutate(async ({ projectId, path, name }) => {
      const item = await locate(projectId, path, { allowSpecial: true });
      const newPath = joined(path.split('/').slice(0, -1).join('/'), name);
      if (newPath === path) return { path };
      const folder = dirname(item.path);
      const target = join(folder, name);
      const actualNames = await readdir(folder);
      const existing = await lstat(target, { bigint: true }).catch(error => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (existing && existing.ino === item.info.ino && existing.dev === item.info.dev && !actualNames.includes(name)) {
        // Case-only and normalization-only renames on a case-insensitive volume.
        const stage = await mkdtemp(join(folder, '.flycode-rename-'));
        const temporary = join(stage, 'entry');
        try {
          renameSync(item.path, temporary);
          try { moveNew({ ...item, path: temporary }, target); }
          catch (error) { moveNew({ ...item, path: temporary }, item.path); throw error; }
        }
        finally { await rmdir(stage); }
      } else {
        moveNew(item, target);
      }
      return { path: newPath };
    }),
    transfer: mutate(async ({ projectId, destination, operation, sources, interactive }) => {
      if (!['copy', 'move'].includes(operation) || !Array.isArray(sources) || !sources.length || sources.length > maxBatchEntries) {
        throw new Error('请选择要复制或移动的文件。');
      }
      if (operation === 'move' && sources.some(source => source.projectId !== projectId)) {
        throw new Error('跨项目操作可使用复制。');
      }
      const load = () => Promise.all(sources.map(source => locate(source.projectId, source.path)));
      const items = await load();
      if (operation === 'move' && items.some((item, index) => items.some((other, i) => i !== index && within(item.path, other.path)))) {
        throw new Error('请单独选择要移动的文件夹。');
      }
      if (operation === 'copy' && interactive === true) return startCopy(projectId, destination, items, load);
      return transferItems(projectId, destination, items, operation === 'move');
    }),
    importFiles: mutate(async ({ projectId, destination, paths, interactive }) => {
      if (!Array.isArray(paths) || paths.length > maxBatchEntries || paths.some(path => typeof path !== 'string' || !isAbsolute(path))) {
        throw new Error('请选择要导入的本机文件。');
      }
      const load = () => Promise.all([...new Set(paths)].map(async path => {
        return metadata(join(await realpath(dirname(path)), basename(path)));
      }));
      const items = await load();
      if (interactive === true) return startCopy(projectId, destination, items, load);
      return transferItems(projectId, destination, items, false);
    }),
    reviewCopy: mutate(async ({ id, name }) => {
      const copy = stagedCopy(id);
      copy.plan = await planCopy(copy, name);
      return { conflicts: copy.plan.conflicts };
    }),
    applyCopy: mutate(async ({ id, choices }) => {
      const copy = stagedCopy(id);
      const result = await commitCopy(copy, choices);
      if (pendingCopy === copy) pendingCopy = null;
      return result;
    }),
    cancelCopy: ({ id }) => { if (pendingCopy?.id === id) pendingCopy = null; },
    trash: mutate(async ({ projectId, path, confirmed }) => {
      if (confirmed !== true) throw new Error('请确认是否移到废纸篓。');
      const item = await locate(projectId, path, { allowSpecial: true });
      await trashItem(item.path);
    }),
    reveal: action(async ({ projectId, path }) => {
      const item = await locate(projectId, path, { allowRoot: true });
      return revealItem(item.path);
    }),
    resolve: action(async ({ projectId, path }) => (await locate(projectId, path, { allowRoot: true })).path),
  };
}
