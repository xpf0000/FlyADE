import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFileList, parseFileURL, fileListPlist } from '../desktop/finder-clipboard.mjs';

test('Finder paste accepts multiple absolute files', { skip: process.platform !== 'darwin' }, () => {
  const paths = ['/tmp/项目 & notes.md', "/tmp/user's screenshot.png"];
  assert.deepEqual(parseFileList(fileListPlist(paths)), paths);
});

test('clipboard file URLs decode local paths', () => {
  const path = join(homedir(), '项目 test');
  assert.equal(parseFileURL(Buffer.from(pathToFileURL(path).href + '\0')), path);
  assert.equal(parseFileURL(Buffer.from('https://example.com/a')), null);
  assert.equal(parseFileURL(Buffer.from('file://example.com/tmp/a')), null);
});

test('Finder file list ignores malformed, relative, and duplicate entries', { skip: process.platform !== 'darwin' }, () => {
  const plist = fileListPlist(['/first', 'relative', '/first', '/second']);
  assert.deepEqual(parseFileList(plist), ['/first', '/second']);
  assert.deepEqual(parseFileList(Buffer.from('not a plist')), []);
});
