import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPreferences } from '../desktop/preferences.mjs';
import { loadLocale, translator } from '../desktop/locales/index.mjs';

test('first launch picks a supported system language and preserves explicit choices', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flycode-language-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const english = join(root, 'english.json');
  assert.equal(createPreferences(english, () => {}, ['en-GB']).get().language, 'en');
  assert.equal(createPreferences(english, () => {}, ['zh-Hant-TW']).get().language, 'en');
  const chinese = join(root, 'chinese.json');
  assert.equal(createPreferences(chinese, () => {}, ['fr-FR', 'zh-Hans-CN']).get().language, 'zh');
  const saved = createPreferences(chinese, () => {}, ['en-US']);
  saved.update({ language: 'en' });
  assert.equal(createPreferences(chinese, () => {}, ['zh-CN']).get().language, 'en');
});

test('settings persist across restarts and shortcut conflicts leave the previous setting intact', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flycode-settings-'));
  const path = join(root, 'preferences.json');
  const shortcuts = [];
  const applyShortcut = value => {
    if (value === 'Command+X') throw new Error('Unavailable');
    shortcuts.push(value);
  };
  try {
    await writeFile(path, JSON.stringify({ theme: 'invalid', language: 'en', hideOnShortcut: true }));
    const settings = createPreferences(path, applyShortcut);
    assert.deepEqual(settings.get(), { language: 'en', theme: 'light', terminalTheme: 'dark', shortcut: '', attentionSound: true });
    const saved = settings.update({ theme: 'system', terminalTheme: 'light', shortcut: 'Command+Shift+5', attentionSound: false });
    assert.deepEqual(createPreferences(path, applyShortcut).get(), saved);
    assert.throws(() => settings.update({ shortcut: 'Command+X', theme: 'dark' }), /Unavailable/);
    assert.throws(() => settings.update({ hideOnShortcut: false }), /设置/);
    assert.throws(() => settings.update({ attentionSound: 'false' }), /设置/);
    assert.deepEqual(settings.get(), saved);
    assert.deepEqual(shortcuts, ['Command+Shift+5']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('built-in locale packs interpolate without translating user-provided values', async () => {
  const en = translator(await loadLocale('en'));
  const zh = translator(await loadLocale('zh'));
  assert.equal(en('工作台'), 'Workspace');
  assert.equal(zh('工作台'), '工作台');
  assert.equal(en('项目 · {0}', '我的项目'), 'Project · 我的项目');
});
