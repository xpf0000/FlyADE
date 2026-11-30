import { execFile, spawnSync } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const legacy = 'NSFilenamesPboardType';
const limit = 128;
const maxBytes = 1024 * 1024;
const absolutePaths = value => Array.isArray(value)
  ? [...new Set(value.filter(path => typeof path === 'string' && !path.includes('\0') && isAbsolute(path)))].slice(0, limit)
  : [];

const escapeXml = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function fileListPlist(paths) {
  const items = paths.map(path => `<string>${escapeXml(path)}</string>`).join('');
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><array>${items}</array></plist>`);
}

export function parseFileList(buffer) {
  if (!buffer?.length || buffer.length > maxBytes || process.platform !== 'darwin') return [];
  const result = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], {
    input: buffer, encoding: 'utf8', timeout: 1500, maxBuffer: maxBytes,
  });
  if (result.status !== 0) return [];
  try { return absolutePaths(JSON.parse(result.stdout)); } catch { return []; }
}

export function parseFileURL(buffer) {
  const value = buffer?.toString('utf8').replace(/\0+$/, '').trim();
  if (!value?.startsWith('file:') || value.length > 32768) return null;
  try {
    const url = new URL(value);
    if (url.hostname && url.hostname !== 'localhost') return null;
    return absolutePaths([fileURLToPath(url)])[0] ?? null;
  } catch { return null; }
}

const readAppKit = `
ObjC.import('AppKit');
function run() {
  const options = $.NSDictionary.dictionaryWithObjectForKey($.NSNumber.numberWithBool(true), $.NSPasteboardURLReadingFileURLsOnlyKey);
  const urls = $.NSPasteboard.generalPasteboard.readObjectsForClassesOptions($.NSArray.arrayWithObject($.NSURL), options);
  const paths = [];
  for (let i = 0; i < Math.min(urls.count || 0, 128); i++) {
    const path = ObjC.unwrap(urls.objectAtIndex(i).path);
    if (typeof path === 'string') paths.push(path);
  }
  return JSON.stringify(paths);
}`;
const writeAppKit = `
ObjC.import('AppKit');
function run(paths) {
  const urls = $.NSMutableArray.alloc.init;
  for (const path of paths) urls.addObject($.NSURL.fileURLWithPath(path));
  const board = $.NSPasteboard.generalPasteboard;
  board.clearContents;
  return board.writeObjects(urls) ? 'ok' : 'failed';
}`;

export async function clipboardFiles(clipboard) {
  const formats = clipboard.availableFormats();
  if (formats.includes(legacy)) {
    const paths = parseFileList(clipboard.readBuffer(legacy));
    if (paths.length) return paths;
  }
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', readAppKit], { timeout: 2000, maxBuffer: maxBytes });
      const paths = absolutePaths(JSON.parse(stdout));
      if (paths.length) return paths;
    } catch { /* Electron's file URL remains available on older pasteboards. */ }
  }
  if (formats.includes('text/uri-list')) {
    const value = clipboard.readBuffer('text/uri-list');
    if (value.length <= maxBytes) {
      const paths = value.toString('utf8').split(/\r?\n/).slice(0, limit).map(line => parseFileURL(Buffer.from(line)));
      if (paths.some(Boolean)) return absolutePaths(paths);
    }
  }
  if (formats.includes('public.file-url')) {
    const path = parseFileURL(clipboard.readBuffer('public.file-url'));
    if (path) return [path];
  }
  return [];
}

export async function copyFinderFiles(clipboard, paths) {
  const valid = absolutePaths(paths);
  if (!valid.length) throw new Error('没有可复制的文件。');
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', writeAppKit, '--', ...valid], {
        timeout: 2000, maxBuffer: 16384,
      });
      if (stdout.trim() === 'ok') return;
    } catch { /* Fall back to the native legacy file list format. */ }
    clipboard.writeBuffer(legacy, fileListPlist(valid));
    return;
  }
  clipboard.writeBuffer('text/uri-list', Buffer.from(valid.map(path => pathToFileURL(path).href).join('\r\n')));
}
