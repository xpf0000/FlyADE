import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { clipboardFiles, copyClipboardFiles, parseFileURL } from '../desktop/finder-clipboard.mjs';

test('reads native file references through the asynchronous clipboard API', async () => {
  const paths = [join(homedir(), '交付 & report.pdf'), join(homedir(), 'Output Folder')];
  const [first, second] = paths.map(path => pathToFileURL(path).href);
  const clipboard = {
    read: async () => [{
      types: ['text/uri-list'],
      getType: async type => {
        assert.equal(type, 'text/uri-list');
        return new Blob([`# Copied files\r\n${first}\r\nhttps://example.com/report\r\n${second}\r\n${first}\r\n`]);
      },
    }],
  };
  assert.deepEqual(await clipboardFiles(clipboard), paths);
});

test('clipboard file URLs decode local paths', () => {
  const path = join(homedir(), '项目 test');
  assert.equal(parseFileURL(pathToFileURL(path).href + '\0'), path);
  assert.equal(parseFileURL('https://example.com/a'), null);
  assert.equal(parseFileURL('file://example.com/tmp/a'), null);
});

test('plain clipboard text is not treated as a file reference', async () => {
  const clipboard = { read: async () => [{ types: ['text/plain'] }] };
  assert.deepEqual(await clipboardFiles(clipboard), []);
});

test('writes absolute paths as a native file-reference item', async () => {
  const first = join(homedir(), '项目 & notes.md');
  const second = join(homedir(), "user's screenshot.png");
  const clipboard = {
    async write(items) {
      assert.equal(items.length, 1);
      assert.ok(items[0] instanceof ClipboardItem);
      assert.deepEqual(items[0].data, { 'text/uri-list': [first, second].map(path => pathToFileURL(path).href).join('\r\n') });
    },
  };
  class ClipboardItem {
    constructor(data) { this.data = data; }
  }
  await copyClipboardFiles(clipboard, ClipboardItem, [first, 'relative', first, second]);
});
