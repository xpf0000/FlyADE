import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { defaultPreferences } from './preference-defaults.mjs';

const themes = ['system', 'light', 'dark'];
const valid = {
  language: value => ['zh', 'en'].includes(value),
  theme: value => themes.includes(value),
  terminalTheme: value => themes.includes(value),
  shortcut: value => typeof value === 'string' && value.length <= 100,
  attentionSound: value => typeof value === 'boolean',
};

export function systemLanguage(locales) {
  for (const locale of locales) {
    const language = /^(zh|en)(?:[-_.]|$)/i.exec(locale)?.[1].toLowerCase();
    if (language) return language;
  }
  return 'en';
}

export function createPreferences(path, applyShortcut, locales = []) {
  let settings = { ...defaultPreferences, language: systemLanguage(locales) };
  let hasLanguage = false;
  try {
    const persisted = JSON.parse(readFileSync(path, 'utf8'));
    for (const [key, validate] of Object.entries(valid)) if (validate(persisted?.[key])) settings[key] = persisted[key];
    hasLanguage = valid.language(persisted?.language);
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }

  function persist(next) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: 0o600, flag: 'wx' });
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  if (!hasLanguage) {
    try { persist(settings); }
    catch (error) { console.warn('Unable to save initial FlyCode preferences:', error.message); }
  }

  return {
    get: () => ({ ...settings }),
    update(changes) {
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('设置值无效。');
      const next = { ...settings };
      for (const [key, value] of Object.entries(changes)) {
        if (!Object.hasOwn(valid, key) || !valid[key](value)) throw new Error('设置值无效。');
        next[key] = value;
      }
      const shortcutChanged = next.shortcut !== settings.shortcut;
      if (shortcutChanged) applyShortcut(next.shortcut);
      try { persist(next); }
      catch (error) {
        if (shortcutChanged) applyShortcut(settings.shortcut);
        throw error;
      }
      settings = next;
      return { ...settings };
    },
  };
}
