import { useEffect, useRef } from 'react';
import { editor, json, languages, Uri, KeyCode, KeyMod } from 'monaco-editor';
import { t } from './i18n.mjs';
import MarkdownPreview from './markdown-preview.jsx';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import CssWorker from 'monaco-editor/language/css/css.worker.js?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker.js?worker';
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';

const workers = {
  json: JsonWorker,
  css: CssWorker, less: CssWorker, scss: CssWorker,
  html: HtmlWorker, handlebars: HtmlWorker, razor: HtmlWorker,
  typescript: TypeScriptWorker, javascript: TypeScriptWorker,
};

self.MonacoEnvironment = {
  getWorker(_id, label) {
    const Worker = workers[label] ?? EditorWorker;
    return new Worker();
  },
};

// Language services stay offline, including when editing package.json or tsconfig.json.
json.jsonDefaults.setDiagnosticsOptions({ validate: true, enableSchemaRequest: false });

editor.defineTheme('flyade-files', {
  base: 'vs', inherit: true, rules: [],
  colors: {
    'editor.background': '#fffefa',
    'editor.lineHighlightBackground': '#f5f4ee',
    'editorLineNumber.foreground': '#777970',
    'editorLineNumber.activeForeground': '#3c473e',
    'editor.selectionBackground': '#e3e9dd',
    'editorCursor.foreground': '#9d3c22',
  },
});
editor.defineTheme('flyade-files-dark', {
  base: 'vs-dark', inherit: true, rules: [],
  colors: {
    'editor.background': '#20231e', 'editor.lineHighlightBackground': '#292c25',
    'editorLineNumber.foreground': '#a3aa9c', 'editorLineNumber.activeForeground': '#eeede5',
    'editor.selectionBackground': '#435144', 'editorCursor.foreground': '#f1a589',
  },
});

function languageFor(path) {
  const name = path.split('/').at(-1).toLowerCase();
  if (name.startsWith('.env.') || name === '.env') return 'ini';
  const registered = languages.getLanguages();
  const exact = registered.find(language => language.filenames?.some(filename => filename.toLowerCase() === name));
  if (exact) return exact.id;
  return registered.find(language => language.extensions?.some(extension => name.endsWith(extension)))?.id ?? 'plaintext';
}

export default function FileEditor({ projectId, path, text, onChange, onSave, theme, mode = 'source', onModeChange, previewImage, renderMarkdown }) {
  const mount = useRef(null);
  const callbacks = useRef({ onChange, onSave });
  callbacks.current = { onChange, onSave };
  const initialText = useRef(text);

  useEffect(() => {
    const uri = Uri.from({ scheme: 'flyade-file', authority: projectId, path: `/${path}` });
    const language = languageFor(path);
    const model = editor.createModel(initialText.current, language, uri);
    const instance = editor.create(mount.current, {
      model, automaticLayout: true,
      fontFamily: '"SFMono-Regular", Menlo, Monaco, monospace', fontSize: 13, lineHeight: 22,
      minimap: { enabled: false }, scrollBeyondLastLine: false, padding: { top: 10 },
      wordWrap: language === 'markdown' ? 'on' : 'off',
      ariaLabel: path,
    });
    instance.addCommand(KeyMod.CtrlCmd | KeyCode.KeyS, () => callbacks.current.onSave());
    const changed = model.onDidChangeContent(() => callbacks.current.onChange(model.getValue()));
    return () => { changed.dispose(); instance.dispose(); model.dispose(); };
  }, [projectId, path]);

  useEffect(() => editor.setTheme(theme === 'dark' ? 'flyade-files-dark' : 'flyade-files'), [theme]);

  const isMarkdown = /\.md$/i.test(path);
  return <div className={`files-editor-workspace${isMarkdown ? ` files-markdown-mode-${mode}` : ''}`}>
    <div className="files-monaco" ref={mount} />
    {isMarkdown && mode !== 'source' && <MarkdownPreview text={text} path={path} projectId={projectId}
      previewImage={previewImage} renderMarkdown={renderMarkdown} />}
    {isMarkdown && <div className="files-markdown-modes" role="group" aria-label={t('Markdown 查看模式')}>
      {[['source', '源码'], ['split', '分栏'], ['preview', '预览']].map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value}
        onClick={() => onModeChange(value)}>{t(label)}</button>)}
    </div>}
  </div>;
}
