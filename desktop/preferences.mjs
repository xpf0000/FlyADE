import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { defaultPreferences } from './preference-defaults.mjs';

const themes = ['system', 'light', 'dark'];
const valid = {
  language: value => ['zh', 'en'].includes(value),
  theme: value => themes.includes(value),
  terminalTheme: value => themes.includes(value),
  shortcut: value => typeof value === 'string' && value.length <= 100,
  hideOnShortcut: value => typeof value === 'boolean',
};

export function createPreferences(path, applyShortcut) {
  let settings = { ...defaultPreferences };
  try {
    const persisted = JSON.parse(readFileSync(path, 'utf8'));
    for (const [key, validate] of Object.entries(valid)) if (validate(persisted?.[key])) settings[key] = persisted[key];
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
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
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: 0o600, flag: 'wx' });
        renameSync(temporary, path);
      } catch (error) {
        rmSync(temporary, { force: true });
        if (shortcutChanged) applyShortcut(settings.shortcut);
        throw error;
      }
      settings = next;
      return { ...settings };
    },
  };
}
