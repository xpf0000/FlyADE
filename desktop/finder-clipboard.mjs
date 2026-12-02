import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const filesType = 'text/uri-list';
const macFileURL = 'electron application/osclipboard;format="public.file-url"';
const limit = 128;
const maxBytes = 1024 * 1024;
const absolutePaths = value => Array.isArray(value)
  ? [...new Set(value.filter(path => typeof path === 'string' && !path.includes('\0') && isAbsolute(path)))].slice(0, limit)
  : [];

export function parseFileURL(line) {
  const value = line.replace(/\0+$/, '').trim();
  if (!value.startsWith('file:') || value.length > 32768) return null;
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
export async function clipboardFiles(clipboard) {
  const paths = new Set();
  const items = await clipboard.read();
  for (const item of items) {
    if (!item.types.includes(filesType)) continue;
    const payload = await item.getType(filesType);
    if (payload.size > maxBytes) continue;
    for (const line of (await payload.text()).split(/\r?\n/)) {
      const path = parseFileURL(line);
      if (path) paths.add(path);
      if (paths.size === limit) return [...paths];
    }
  }
  if (paths.size) return [...paths];
  if (process.platform === 'darwin' && items.some(item => item.types.includes(macFileURL))) {
    try {
      const { stdout } = await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', readAppKit], { timeout: 2000, maxBuffer: maxBytes });
      return absolutePaths(JSON.parse(stdout));
    } catch { /* The pasteboard may contain no file URLs. */ }
  }
  return [];
}

export async function copyClipboardFiles(clipboard, ClipboardItem, paths) {
  const valid = absolutePaths(paths);
  if (!valid.length) throw new Error('没有可复制的文件。');
  const payload = valid.map(path => pathToFileURL(path).href).join('\r\n');
  await clipboard.write([new ClipboardItem({ [filesType]: payload })]);
}
