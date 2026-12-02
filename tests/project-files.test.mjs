import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProjectFiles } from '../desktop/project-files.mjs';

async function fixture(t) {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'flycode-files-')));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, '项目 with spaces');
  const other = join(temp, 'other');
  const captures = join(temp, 'captures');
  await Promise.all([mkdir(root), mkdir(other), mkdir(captures)]);
  const trashed = [];
  const api = createProjectFiles({
    getProjectRoot: id => ({ project: root, other })[id],
    getCaptureRoot: () => captures,
    trashItem: async path => { trashed.push(path); await rename(path, join(temp, 'trash')); },
    revealItem: path => path,
  });
  const input = (path = '') => ({ projectId: 'project', path });
  return { root, other, captures, api, input, trashed };
}

test('lists project-relative children, directories first, with optional hidden entries', async t => {
  const { root, api, input } = await fixture(t);
  await mkdir(join(root, 'notes'));
  await writeFile(join(root, '.env'), 'SECRET=value');
  await writeFile(join(root, 'README.md'), '# Hello');
  await writeFile(join(root, 'notes', '任务.md'), '# 任务');
  assert.deepEqual(await api.list(input()), [
    { name: 'notes', path: 'notes', kind: 'directory' }, { name: 'README.md', path: 'README.md', kind: 'file' },
  ]);
  assert.ok((await api.list({ ...input(), showHidden: true })).some(item => item.path === '.env'));
  assert.equal((await api.list(input('notes')))[0].path, 'notes/任务.md');
});

test('capture files list newest first and remain manageable at their saved paths', async t => {
  const { root, captures, api, trashed } = await fixture(t);
  const scope = { projectId: '@captures' };
  const list = () => api.list({ ...scope, path: '' });
  const older = 'selection-AbC123/Screenshot.png';
  const newer = 'selection-XyZ789/Screenshot.png';
  const standalone = 'Copy.png';
  for (const [path, seconds] of [[older, 100], [newer, 300], [standalone, 200]]) {
    const file = join(captures, path);
    if (path.includes('/')) await mkdir(join(captures, path.split('/')[0]));
    await writeFile(file, Buffer.from([137, 80, 78, 71, 0]));
    await utimes(file, seconds, seconds);
  }
  await mkdir(join(captures, 'Folder'));
  assert.deepEqual((await list()).map(entry => entry.path), [newer, standalone, older, 'Folder']);
  assert.equal((await list())[0].modifiedAt, 300_000);
  await assert.rejects(api.resolve({ ...scope, path: '../other' }), /相对路径/);
  assert.equal((await api.read({ ...scope, path: newer })).kind, 'binary');
  const { path } = await api.rename({ ...scope, path: newer, name: 'New.png' });
  assert.equal((await list())[0].path, path);
  await api.transfer({ projectId: 'project', destination: '', operation: 'copy', sources: [{ ...scope, path }] });
  assert.deepEqual(await readFile(join(root, 'New.png')), await readFile(join(captures, path)));
  await api.trash({ ...scope, path, confirmed: true });
  assert.deepEqual(trashed, [join(captures, path)]);
  assert.ok(!(await list()).some(entry => entry.path === path));
});

test('edits UTF-8 text, preserves BOM and CRLF, and refuses stale saves', async t => {
  const { root, api, input } = await fixture(t);
  const file = join(root, '任务.md');
  await writeFile(file, '\uFEFF# 原文\r\n');
  const reference = input('任务.md');
  const opened = await api.read(reference);
  assert.equal(opened.kind, 'text');
  assert.equal(opened.text, '# 原文\r\n');
  const saved = await api.save({ ...reference, revision: opened.revision, text: '# 更新\r\n' });
  assert.equal(await readFile(file, 'utf8'), '\uFEFF# 更新\r\n');
  await writeFile(file, '外部修改');
  await assert.rejects(api.save({ ...reference, revision: saved.revision, text: '不能覆盖' }), /已在外部修改/);
  assert.equal(await readFile(file, 'utf8'), '外部修改');
});

test('distinguishes binary, skips large files and rejects tampered revisions', async t => {
  const { root, api, input } = await fixture(t);
  await writeFile(join(root, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
  await writeFile(join(root, 'readme.md'), 'a'.repeat(2 * 1024 * 1024 + 1));
  assert.equal((await api.read(input('image.png'))).kind, 'binary');
  assert.equal((await api.read(input('readme.md'))).reason, 'large');
  await assert.rejects(api.save({ ...input('image.png'), text: 'edited', revision: 'invalid' }), /编辑/);
  assert.deepEqual(await readFile(join(root, 'image.png')), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
});

test('image previews read only supported images from the selected file scope', async t => {
  const { root, other, captures, api, input } = await fixture(t);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=', 'base64');
  const shot = 'FlyCode-Screenshot-1800000000000.png';
  await Promise.all([
    writeFile(join(root, 'Example.PNG'), png),
    writeFile(join(root, 'large.png'), ''),
    writeFile(join(root, 'notes.txt'), 'notes'),
    writeFile(join(other, 'private.png'), png),
    writeFile(join(captures, shot), png),
  ]);
  await truncate(join(root, 'large.png'), 64 * 1024 * 1024 + 1);
  await symlink(other, join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const reference of [input('Example.PNG'), { projectId: '@captures', path: shot }]) {
    const image = await api.previewImage(reference);
    assert.equal(image.mime, 'image/png');
    assert.deepEqual(Buffer.from(image.bytes), png);
  }
  await assert.rejects(api.previewImage(input('notes.txt')), /图片/);
  await assert.rejects(api.previewImage(input('large.png')), /64 MiB/);
  await assert.rejects(api.previewImage(input('../other/private.png')), /相对路径/);
  await assert.rejects(api.previewImage(input('linked/private.png')), /符号链接/);
});

test('rejects traversal and linked path components even for authorized projects', async t => {
  const { root, other, api, input } = await fixture(t);
  await writeFile(join(other, 'private.md'), 'private');
  await symlink(other, join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await api.list(input()))[0].kind, 'symlink');
  for (const invalid of ['../other/private.md', join(other, 'private.md'), 'link/private.md']) {
    await assert.rejects(api.read(input(invalid)), /项目|符号链接/);
  }
  await assert.rejects(api.resolve(input('link')), /符号链接/);
  await assert.rejects(api.create({ projectId: 'project', parent: 'link', name: 'new.md', kind: 'file' }), /符号链接/);
  assert.deepEqual(await readdir(other), ['private.md']);
});

test('creates, renames and trashes a file with native trash confirmation', async t => {
  const { root, api, input, trashed } = await fixture(t);
  assert.deepEqual(await api.create({ projectId: 'project', parent: '', name: 'notes', kind: 'directory' }), { path: 'notes' });
  await api.create({ projectId: 'project', parent: 'notes', name: '计划.md', kind: 'file' });
  await assert.rejects(api.create({ projectId: 'project', parent: 'notes', name: '计划.md', kind: 'file' }), /已存在/);
  assert.deepEqual(await api.rename({ ...input('notes/计划.md'), name: '任务.md' }), { path: 'notes/任务.md' });
  assert.equal(await api.resolve(input('notes/任务.md')), await api.reveal(input('notes/任务.md')));
  await assert.rejects(api.trash(input('notes/任务.md')), /确认/);
  await api.trash({ ...input('notes/任务.md'), confirmed: true });
  assert.equal(trashed.length, 1);
  assert.equal(await stat(join(root, 'notes')).then(item => item.isDirectory()), true);
});

test('copies and moves project files without overwriting a same-name destination', async t => {
  const { root, api, input } = await fixture(t);
  await mkdir(join(root, 'notes'));
  await mkdir(join(root, 'backup'));
  await writeFile(join(root, 'notes', 'one.md'), 'one');
  await writeFile(join(root, 'notes', 'two.md'), 'two');
  const copy = { projectId: 'project', destination: 'backup', operation: 'copy', sources: [input('notes/one.md')] };
  assert.deepEqual(await api.transfer(copy), { paths: ['backup/one.md'] });
  await assert.rejects(api.transfer({ ...copy, sources: [input('notes/two.md'), input('notes/one.md')] }), /已存在/);
  assert.deepEqual(await readdir(join(root, 'backup')), ['one.md']);
  assert.deepEqual(await api.transfer({ ...copy, operation: 'move', sources: [input('notes/two.md')] }), { paths: ['backup/two.md'] });
  assert.equal(await readFile(join(root, 'backup', 'two.md'), 'utf8'), 'two');
  assert.deepEqual(await readdir(join(root, 'notes')), ['one.md']);
  await assert.rejects(api.transfer({ ...copy, destination: 'notes', sources: [input('notes')] }), /子目录|自身/);
});

test('imports trusted native files and rejects folder trees with symlinks', async t => {
  const { root, other, api } = await fixture(t);
  await mkdir(join(other, 'assets'));
  await writeFile(join(other, '图.png'), 'asset');
  if (process.platform === 'win32') await symlink(root, join(other, 'assets', 'alias'), 'junction');
  else await symlink(join(other, '图.png'), join(other, 'assets', 'alias.png'));
  const args = { projectId: 'project', destination: '' };
  await assert.rejects(api.importFiles({ ...args, paths: [join(other, '图.png'), join(other, 'assets')] }), /符号链接/);
  assert.deepEqual(await readdir(root), []);
  assert.deepEqual(await api.importFiles({ ...args, paths: [join(other, '图.png')] }), { paths: ['图.png'] });
  assert.equal(await readFile(join(root, '图.png'), 'utf8'), 'asset');
});

test('interactive copy can rename a file in place and resolves a batch before modifying the destination', async t => {
  const { root, other, api, input } = await fixture(t);
  for (const [base, files] of [[root, { 'one.md': 'old one', 'two.md': 'old two' }], [other, { 'one.md': 'new one', 'two.md': 'new two', 'three.md': 'new three' }]]) {
    for (const [name, contents] of Object.entries(files)) await writeFile(join(base, name), contents);
  }
  const destination = { projectId: 'project', destination: '', interactive: true };
  const { copy: single } = await api.transfer({ ...destination, operation: 'copy', sources: [input('one.md')] });
  assert.equal(single.name, 'one.md');
  const { conflicts: same } = await api.reviewCopy({ id: single.id, name: 'one.md' });
  assert.equal(same[0].canOverwrite, false);
  assert.deepEqual((await api.reviewCopy({ id: single.id, name: 'copy.md' })).conflicts, []);
  assert.deepEqual((await api.applyCopy({ id: single.id, choices: [] })).paths, ['copy.md']);
  assert.equal(await readFile(join(root, 'copy.md'), 'utf8'), 'old one');

  const { copy: batch } = await api.importFiles({ ...destination, paths: ['one.md', 'two.md', 'three.md'].map(name => join(other, name)) });
  const { conflicts } = await api.reviewCopy({ id: batch.id });
  assert.deepEqual(conflicts.map(item => item.path), ['one.md', 'two.md']);
  assert.deepEqual((await readdir(root)).sort(), ['copy.md', 'one.md', 'two.md']);
  const choices = ['overwrite', 'skip'];
  assert.deepEqual((await api.applyCopy({ id: batch.id, choices })).paths, ['one.md', 'three.md']);
  for (const [name, contents] of [['one.md', 'new one'], ['two.md', 'old two'], ['three.md', 'new three']]) {
    assert.equal(await readFile(join(root, name), 'utf8'), contents);
  }
});

test('interactive folder copy merges children and refuses to overwrite a changed destination', async t => {
  const { root, other, api } = await fixture(t);
  await Promise.all([mkdir(join(root, 'assets')), mkdir(join(other, 'assets'))]);
  await writeFile(join(root, 'assets', 'both.txt'), 'before');
  await writeFile(join(root, 'assets', 'keep.txt'), 'destination only');
  await writeFile(join(other, 'assets', 'both.txt'), 'replacement');
  await writeFile(join(other, 'assets', 'additional.txt'), 'source only');
  const { copy } = await api.importFiles({ projectId: 'project', destination: '', paths: [join(other, 'assets')], interactive: true });
  const review = () => api.reviewCopy({ id: copy.id, name: 'assets' });
  assert.deepEqual((await review()).conflicts.map(item => item.path), ['assets/both.txt']);
  await writeFile(join(root, 'assets', 'both.txt'), 'changed after review');
  const apply = () => api.applyCopy({ id: copy.id, choices: ['overwrite'] });
  await assert.rejects(apply(), /目标位置.*更改/);
  assert.deepEqual((await readdir(join(root, 'assets'))).sort(), ['both.txt', 'keep.txt']);
  await review();
  await apply();
  assert.equal(await readFile(join(root, 'assets', 'both.txt'), 'utf8'), 'replacement');
  assert.equal(await readFile(join(root, 'assets', 'keep.txt'), 'utf8'), 'destination only');
  assert.equal(await readFile(join(root, 'assets', 'additional.txt'), 'utf8'), 'source only');
});


test('an open revision remains valid after renaming its project file', async t => {
  const { root, api, input } = await fixture(t);
  await writeFile(join(root, 'initial.md'), 'original');
  const { revision } = await api.read(input('initial.md'));
  await api.rename({ ...input('initial.md'), name: 'renamed.md' });
  await api.save({ ...input('renamed.md'), revision, text: 'draft' });
  assert.equal(await readFile(join(root, 'renamed.md'), 'utf8'), 'draft');
});

test('moves and renames a folder without losing its open files', async t => {
  const { root, api, input } = await fixture(t);
  await mkdir(join(root, 'drafts'));
  await mkdir(join(root, 'archive'));
  await writeFile(join(root, 'drafts', 'one.md'), 'one');
  const { revision } = await api.read(input('drafts/one.md'));
  await api.rename({ ...input('drafts'), name: 'notes' });
  assert.deepEqual(await api.transfer({ projectId: 'project', destination: 'archive', operation: 'move', sources: [input('notes')] }),
    { paths: ['archive/notes'] });
  await api.save({ ...input('archive/notes/one.md'), revision, text: 'edited' });
  assert.equal(await readFile(join(root, 'archive', 'notes', 'one.md'), 'utf8'), 'edited');
  assert.deepEqual(await readdir(root), ['archive']);
});

test('keeps simultaneous edits from overwriting a newly saved revision', async t => {
  const { root, api, input } = await fixture(t);
  await writeFile(join(root, 'notes.md'), 'original');
  const file = input('notes.md');
  const { revision } = await api.read(file);
  const [first, second] = await Promise.allSettled([
    api.save({ ...file, revision, text: 'saved' }),
    api.save({ ...file, revision, text: 'stale' }),
  ]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.equal(await readFile(join(root, 'notes.md'), 'utf8'), 'saved');
});
