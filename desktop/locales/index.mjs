const loaders = {
  en: () => import('./en.mjs'),
  zh: () => import('./zh.mjs'),
};

export async function loadLocale(language) {
  const load = Object.hasOwn(loaders, language) ? loaders[language] : loaders.zh;
  return (await load()).default;
}

export function translator(locale) {
  const messages = locale?.messages ?? {};
  return (message, ...values) => {
    const text = Object.hasOwn(messages, message) ? messages[message] : message;
    return text.replace(/\{(\d+)\}/g, (token, index) => Number(index) < values.length ? String(values[index]) : token);
  };
}
