import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFileList, parseFileURL, fileListPlist } from '../desktop/finder-clipboard.mjs';

test('Finder paste accepts multiple absolute files and decodes local file URLs', () => {
  const paths = ['/tmp/项目 & notes.md', "/tmp/user's screenshot.png"];
  assert.deepEqual(parseFileList(fileListPlist(paths)), paths);
  assert.equal(parseFileURL(Buffer.from('file:///tmp/%E9%A1%B9%E7%9B%AE%20test\0')), '/tmp/项目 test');
  assert.equal(parseFileURL(Buffer.from('https://example.com/a')), null);
  assert.equal(parseFileURL(Buffer.from('file://example.com/tmp/a')), null);
});

test('Finder file list ignores malformed, relative, and duplicate entries', () => {
  const plist = fileListPlist(['/first', 'relative', '/first', '/second']);
  assert.deepEqual(parseFileList(plist), ['/first', '/second']);
  assert.deepEqual(parseFileList(Buffer.from('not a plist')), []);
});
