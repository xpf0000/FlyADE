import { loadLocale, translator } from '../desktop/locales/index.mjs';

let current;
let translate = translator(null);

export async function setLanguage(language) {
  current = await loadLocale(language);
  translate = translator(current);
  document.documentElement.lang = current.tag;
}

export function localeTag() { return current?.tag ?? 'zh-CN'; }
export function t(message, ...values) { return translate(message, ...values); }
