import { localeTag, t } from './i18n.mjs';
import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ClipboardCopy, ClipboardPaste, Copy, Eye, EyeOff, ExternalLink, File, FileCode2,
  FilePlus2, FileSymlink, Files, Folder, FolderOpen, FolderPlus, GitBranch, Image, MoreHorizontal, Pencil, RefreshCw, Save,
  Scissors, Terminal, Trash2, X } from 'lucide-react';
import { Modal } from './dialogs.jsx';
import { captureFilesId } from '../desktop/capture-paths.mjs';
import { fileLocations, worktreeFileLocation } from '../desktop/file-locations.mjs';
import { GitFileBadge, GitFiles, useProjectGit } from './git-files.jsx';
import { imageMimeType } from '../desktop/image-formats.mjs';
import './files.css';

const FileEditor = lazy(() => import('./file-editor.jsx'));
const dragType = 'application/x-flyade-file';
const emptyDocs = new Map();
const initialTreeState = { expanded: new Set(['']), showHidden: false, selected: '', marked: null, rangeAnchor: null };
const rootEntry = { name: '', path: '', kind: 'directory' };
const parentOf = path => path.split('/').slice(0, -1).join('/');
const nameOf = path => path.split('/').at(-1);
const childOf = (folder, name) => folder ? `${folder}/${name}` : name;
const inPath = (path, ancestor) => path === ancestor || path.startsWith(`${ancestor}/`);
const isDirty = doc => doc?.kind === 'text' && doc.text !== doc.original;
const transferable = entry => ['file', 'directory'].includes(entry?.kind);
const fromFinder = event => Array.from(event.dataTransfer.types).includes('Files');
const fromProject = event => Array.from(event.dataTransfer.types).includes(dragType);
const revealLabel = navigator.platform.startsWith('Mac') ? '在 Finder 中显示'
  : navigator.platform.startsWith('Win') ? '在资源管理器中显示' : '在文件管理器中显示';

function Tool({ label, children, ...attrs }) {
  return <button type="button" className="files-tool" title={label} aria-label={label} {...attrs}>{children}</button>;
}

function EntryIcon({ entry, expanded }) {
  if (entry.kind === 'directory') return expanded ? <FolderOpen size={15} /> : <Folder size={15} />;
  if (entry.kind === 'symlink') return <FileSymlink size={15} />;
  if (/\.png$/i.test(entry.name)) return <Image size={15} />;
  return /\.(?:[cm]?[jt]sx?|rs|vue|py|go|rb|php|json|html|s?css|sh|ya?ml)$/i.test(entry.name)
    ? <FileCode2 size={15} /> : <File size={15} />;
}

function ImagePreview({ api, projectId, path, mime, source, openExternal }) {
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    let mounted = true;
    let url;
    async function load() {
      try {
        const content = source === undefined ? await api.previewImage({ projectId, path }) : { bytes: source, mime };
        if (!mounted) return;
        url = URL.createObjectURL(new Blob([content.bytes], { type: content.mime }));
        setPreview({ url });
      } catch (error) {
        if (mounted) setPreview({ error: error.message });
      }
    }
    void load();
    return () => { mounted = false; if (url) URL.revokeObjectURL(url); };
  }, [api, projectId, path, mime, source]);

  if (!preview) return <div className="files-editor-empty" role="status">{t('正在读取图片…')}</div>;
  if (preview.error) return <div className="files-editor-empty">
    <p role="alert">{preview.error}</p>
    {openExternal && <button type="button" className="button secondary" onClick={openExternal}><ExternalLink size={15} />{t('用默认应用打开')}</button>}
  </div>;
  return <div className="files-image-preview">
    <img src={preview.url} alt={nameOf(path)} draggable={false} onError={() => setPreview({ error: t('无法预览此图片。') })} />
  </div>;
}

function FileActionDialog({ dialog, rootLabel, dirtyCount, close, submit }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = dialog.kind === 'create';
  const rename = dialog.kind === 'rename';
  const trash = dialog.kind === 'trash';
  const reload = dialog.kind === 'reload';
  const needsName = create || rename;
  const title = create ? (dialog.type === 'directory' ? t("新建文件夹") : t("新建文件"))
    : rename ? t("重命名") : trash ? t("移到废纸篓") : reload ? t("重新读取文件") : t("关闭文件");
  const note = create ? t("位置：{0}", dialog.parent || rootLabel)
    : trash && dialog.paths.length > 1 ? t('选中的 {0} 项将移到系统废纸篓。', dialog.paths.length)
    : trash ? t("「{0}」将移到系统废纸篓。", nameOf(dialog.paths[0])) : t("文件：{0}", dialog.path);
  const confirm = trash ? t("移到废纸篓") : needsName ? (create ? t("创建") : t("重命名")) : t("放弃修改");
  return <Modal title={title} subtitle={note} close={() => { if (!busy) close(); }}>
    <form className="modal-form" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const name = new FormData(event.currentTarget).get('name');
      setError('');
      setBusy(true);
      try { await submit(name); }
      catch (reason) { setError(reason.message); setBusy(false); }
    }}>
      {needsName && <label>{t("名称")}<input name="name" autoFocus required spellCheck={false}
        aria-label={t("名称")} placeholder={create && dialog.type === 'file' ? t("例如 task.md") : undefined}
        defaultValue={rename ? nameOf(dialog.path) : ''}
        onFocus={event => {
          const value = event.target.value;
          const extension = value.lastIndexOf('.');
          event.target.setSelectionRange(0, rename && dialog.type === 'file' && extension > 0 ? extension : value.length);
        }} /></label>}
      {trash && dirtyCount > 0 && <p className="files-dialog-warning">{t("其中有")} {dirtyCount} {t("个文件包含未保存的修改，继续将放弃这些修改。")}</p>}
      {!trash && !needsName && <p className="files-dialog-warning">{t("继续将放弃这个文件中未保存的修改。")}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button type="button" className="button quiet" autoFocus={!needsName} onClick={close} disabled={busy}>{t("取消")}</button>
        <button type="submit" className={`button ${needsName ? 'primary' : 'danger'}`} disabled={busy}>{busy ? t("处理中…") : confirm}</button>
      </div>
    </form>
  </Modal>;
}

function CopyPrompt({ prompt }) {
  const { answer } = prompt;
  const close = () => answer(null);
  const nameField = useRef(null);
  useLayoutEffect(() => {
    // The child Modal has now called showModal() and set native dialog focus.
    const input = nameField.current;
    if (!input) return;
    const name = input.value;
    const dot = name.lastIndexOf('.');
    const hasExtension = prompt.type === 'file' && dot > 0 && dot < name.length - 1;
    input.focus();
    input.setSelectionRange(0, hasExtension ? dot : name.length);
  }, [prompt]);
  if (prompt.kind === 'name') {
    return <Modal title={t('复制到文件夹')} subtitle={t('位置：{0}', prompt.destination)} close={close}>
      <form className="modal-form" onSubmit={event => {
        event.preventDefault();
        answer(new FormData(event.currentTarget).get('name'));
      }}>
        <label>{t('名称')}<input ref={nameField} name="name" defaultValue={prompt.name} required spellCheck={false} /></label>
        {prompt.error && <p className="form-error" role="alert">{prompt.error}</p>}
        <div className="modal-actions">
          <button type="button" className="button quiet" onClick={close}>{t('取消')}</button>
          <button type="submit" className="button primary">{t('复制')}</button>
        </div>
      </form>
    </Modal>;
  }
  const action = (label, value, className = 'secondary', disabled = false) =>
    <button type="button" className={`button ${className}`} disabled={disabled} onClick={() => answer(value)}>{t(label)}</button>;
  return <Modal title={t('复制冲突')} subtitle={t('目标位置已存在同名文件或文件夹。')} close={close}>
    <div className="modal-form">
      <p className="files-conflict-path">{prompt.path}</p>
      {prompt.warning && <p className="files-dialog-warning">{prompt.warning}</p>}
      <div className="modal-actions files-conflict-actions">
        {action('取消', null, 'quiet')}
        {prompt.canRename && action('改名', 'rename')}
        {action('跳过', 'skip')}
        {prompt.multiple && action('全部跳过', 'skip-all')}
        {action('覆盖', 'overwrite', 'danger', !prompt.canOverwrite)}
        {prompt.multiple && action('全部覆盖', 'overwrite-all', 'danger', !prompt.canOverwrite)}
      </div>
    </div>
  </Modal>;
}

function FileMenu({ actions, x, y, close, restoreFocus }) {
  const menu = useRef(null);
  const [position, setPosition] = useState({ left: x, top: y });
  useEffect(() => {
    const { width, height } = menu.current.getBoundingClientRect();
    setPosition({ left: Math.max(4, Math.min(x, window.innerWidth - width - 5)), top: Math.max(4, Math.min(y, window.innerHeight - height - 5)) });
    menu.current.querySelector('button')?.focus();
    function outside(event) { if (!menu.current?.contains(event.target)) close(); }
    function resize() { close(); }
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', resize);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', resize); };
  }, [x, y, close]);
  return <div className="files-menu" role="menu" aria-label={t("文件操作")} style={position} ref={menu}
    onKeyDown={event => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault(); close(); restoreFocus();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const buttons = [...menu.current.querySelectorAll('button:not(:disabled)')];
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        const index = buttons.indexOf(document.activeElement);
        buttons[(index + direction + buttons.length) % buttons.length]?.focus();
      }
    }}>
    {actions.map(({ label, icon: Icon, run, disabled, danger }) => <button key={label} type="button" role="menuitem"
      className={danger ? 'files-menu-danger' : undefined} disabled={disabled} onClick={() => { close(); run(); }}>
      <Icon size={14} /><span>{label}</span>
    </button>)}
  </div>;
}

function ProjectFiles({ project, open, onClose, terminalActive, workspaceKey, theme, clipboard, setClipboard, docs, changeDocs, reveal, treeState, changeTree }) {
  const api = window.flyade?.files;
  const projectId = project?.id;
  const captures = projectId === captureFilesId;
  const location = fileLocations.get(projectId);
  const rootLabel = t(location?.rootLabel ?? location?.label ?? '项目根目录');
  const sidebarLabel = t(location?.label ?? '项目文件');
  const dates = captures ? new Intl.DateTimeFormat(localeTag(), { dateStyle: 'short', timeStyle: 'short' }) : null;
  const available = Boolean(projectId && api && project.available !== false);
  const tree = useRef(null);
  const pendingReveal = useRef(null);
  const activeTab = useRef(null);
  const treeId = useId();
  const request = useRef(0);
  const saving = useRef(new Set());
  const reads = useRef(new Map());
  const copyRun = useRef(null);
  const currentDocs = useRef(docs);
  currentDocs.current = docs;
  const [branches, setBranches] = useState(new Map());
  const { expanded, showHidden, selected, marked, rangeAnchor } = treeState;
  const [showGit, setShowGit] = useState(false);
  const [activePath, setActivePath] = useState(null);
  const [markdownMode, setMarkdownMode] = useState('source');
  const [sourcePath, setSourcePath] = useState(null);
  const [editorShown, setEditorShown] = useState(false);
  const [status, setStatus] = useState(null);
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [copyPrompt, setCopyPrompt] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const [savingPath, setSavingPath] = useState(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openEditor = open && editorShown;
  const activeDoc = docs.get(activePath);
  const imageMime = activePath && imageMimeType(activePath);
  const svgSource = imageMime === 'image/svg+xml' && activeDoc?.kind === 'text';
  const showImage = imageMime && (activeDoc?.kind === 'binary' || (svgSource && sourcePath !== activePath));
  const entryId = path => `${treeId}-${encodeURIComponent(path)}`;
  const input = path => ({ projectId, path });
  const report = (message, error = false) => setStatus({ message, error });
  const git = useProjectGit(api, projectId, open && available && !location);
  const gitVisible = showGit && available && Boolean(git.state || git.error);
  const gitByPath = useMemo(() => {
    const state = git.state;
    if (!state) return new Map();
    const entries = state.entries.filter(entry => entry.path.startsWith(state.prefix));
    return new Map(entries.map(entry => [entry.path.slice(state.prefix.length), entry]));
  }, [git.state]);

  const refresh = useCallback(async folders => {
    if (!available) return;
    const token = ++request.current;
    const results = await Promise.all([...folders].map(async path => {
      try { return [path, { entries: await api.list({ projectId, path, showHidden }) }]; }
      catch (reason) { return [path, { entries: [], error: reason.message }]; }
    }));
    if (token === request.current) setBranches(new Map(results));
  }, [api, projectId, available, showHidden]);

  useEffect(() => {
    if (!open || !available) return;
    void refresh(expanded);
    const refreshOnFocus = () => void refresh(expanded);
    window.addEventListener('focus', refreshOnFocus);
    const unsubscribe = captures ? api.onCapturesChanged(refreshOnFocus) : undefined;
    return () => { window.removeEventListener('focus', refreshOnFocus); unsubscribe?.(); };
  }, [api, captures, open, available, expanded, refresh]);

  useEffect(() => { setEditorShown(false); }, [workspaceKey]);
  useEffect(() => {
    if (!open || !available || !reveal) return;
    if ((reveal.worktreeFiles?.id ?? reveal.projectId) !== projectId) return;
    setShowGit(false);
    const { path } = reveal;
    pendingReveal.current = path;
    expandPath(parentOf(path));
    if (nameOf(path).startsWith('.')) setShowHidden(true);
    selectOne(path);
  }, [open, available, projectId, reveal]);
  useEffect(() => {
    if (!open || !pendingReveal.current) return;
    const row = document.getElementById(entryId(pendingReveal.current));
    if (!row) return;
    pendingReveal.current = null;
    row.scrollIntoView({ block: 'nearest' });
    tree.current?.focus({ preventScroll: true });
  }, [open, branches, selected]);
  useEffect(() => {
    if (!open || !available) return;
    return () => {
      const task = copyRun.current;
      if (task) {
        task.cancelled = true;
        task.answer?.(null);
      }
    };
  }, [open, available]);
  useEffect(() => {
    if (openEditor) activeTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [openEditor, activePath]);

  const visible = [];
  function collect(folder, level) {
    if (!expanded.has(folder)) return;
    for (const entry of branches.get(folder)?.entries ?? []) {
      visible.push({ ...entry, level });
      if (entry.kind === 'directory') collect(entry.path, level + 1);
    }
  }
  collect('', 1);
  const selection = visible.find(entry => entry.path === selected) ?? rootEntry;
  const destinationOf = entry => entry.kind === 'directory' ? entry.path : parentOf(entry.path);
  function selectOne(path) {
    changeTree(previous => ({ ...previous, selected: path, marked: null, rangeAnchor: path }));
  }

  function setShowHidden(showHidden) {
    changeTree(previous => ({ ...previous, showHidden }));
  }

  function selectRange(entry) {
    const index = visible.findIndex(item => item.path === entry.path);
    if (index < 0) return;
    const anchor = visible.findIndex(item => item.path === rangeAnchor);
    if (anchor < 0) {
      selectOne(entry.path);
      return;
    }
    const range = visible.slice(Math.min(index, anchor), Math.max(index, anchor) + 1);
    changeTree(previous => ({ ...previous, selected: entry.path, marked: new Set(range.map(item => item.path)) }));
  }

  function selectedPaths(entry, eligible = transferable) {
    const paths = marked?.has(entry.path) ? visible.filter(item => marked.has(item.path) && eligible(item)).map(item => item.path) : [entry.path];
    return paths.filter(path => !paths.some(other => other !== path && inPath(path, other)));
  }

  function confirmTrash(entry) {
    setDialog({ kind: 'trash', path: entry.path, paths: selectedPaths(entry, item => Boolean(item.path)) });
  }

  function selectRow(event, entry) {
    tree.current?.focus();
    if (event.shiftKey) {
      selectRange(entry);
      return;
    }
    if (!event.ctrlKey && !event.metaKey) {
      activate(entry);
      return;
    }
    const next = new Set(visible.filter(item => marked ? marked.has(item.path) : item.path === selection.path).map(item => item.path));
    if (!next.delete(entry.path)) next.add(entry.path);
    const focused = next.has(entry.path) ? entry.path : [...next].at(-1) ?? '';
    changeTree(previous => ({ ...previous, selected: focused, marked: next.size ? next : null, rangeAnchor: focused }));
  }

  function expandPath(path) {
    changeTree(previous => {
      const expanded = new Set(previous.expanded);
      for (let current = path; current; current = parentOf(current)) expanded.add(current);
      return { ...previous, expanded, showHidden: previous.showHidden || path.split('/').some(part => part.startsWith('.')) };
    });
  }

  function toggleFolder(path) {
    changeTree(previous => {
      const expanded = new Set(previous.expanded);
      if (!expanded.delete(path)) expanded.add(path);
      return { ...previous, expanded };
    });
  }

  function setDoc(path, update) {
    changeDocs(previous => {
      const value = update(previous.get(path));
      if (value === previous.get(path)) return previous;
      const next = new Map(previous);
      if (value) next.set(path, value);
      else next.delete(path);
      return next;
    });
  }

  async function readFile(path) {
    const token = Symbol(path);
    reads.current.set(path, token);
    setDoc(path, () => ({ kind: 'loading' }));
    let value;
    try {
      const result = await api.read(input(path));
      value = { ...result, original: result.text, editorKey: String(performance.now()) };
    } catch (reason) {
      value = { kind: 'error', message: reason.message };
    }
    if (reads.current.get(path) === token) {
      reads.current.delete(path);
      setDoc(path, current => current?.kind === 'loading' ? value : current);
    }
  }

  function openFile(path) {
    setActivePath(path);
    setEditorShown(true);
    const doc = docs.get(path);
    if (doc?.kind !== 'loading' && !isDirty(doc) && !saving.current.has(path)) void readFile(path);
  }

  function activate(entry) {
    selectOne(entry.path);
    if (entry.kind === 'directory' && entry.path) toggleFolder(entry.path);
    if (entry.kind === 'file') openFile(entry.path);
    if (entry.kind === 'symlink') report(t("符号链接可重命名或移到废纸篓。"));
    if (entry.kind === 'other') report(t("此文件类型无法在编辑器中打开。"));
  }

  async function saveFile(path) {
    const doc = docs.get(path);
    if (!available || !isDirty(doc) || saving.current.has(path)) return;
    saving.current.add(path);
    setSavingPath(path);
    setDoc(path, current => current ? { ...current, saveError: null } : current);
    try {
      const { revision } = await api.save({ ...input(path), text: doc.text, revision: doc.revision });
      setDoc(path, current => current?.revision === doc.revision ? { ...current, original: doc.text, revision } : current);
      void git.refresh();
    } catch (reason) {
      setDoc(path, current => current ? { ...current, saveError: reason.message } : current);
    } finally {
      saving.current.delete(path);
      setSavingPath(current => current === path ? null : current);
    }
  }

  function closeFile(path) {
    reads.current.delete(path);
    setDoc(path, () => null);
    if (activePath !== path) return;
    const next = [...docs.keys()].find(name => name !== path);
    setActivePath(next ?? null);
    if (!next) setEditorShown(false);
  }

  function moveDocuments(from, to) {
    for (const path of reads.current.keys()) if (inPath(path, from)) reads.current.delete(path);
    changeDocs(previous => {
      const next = new Map(previous);
      for (const [path, doc] of previous) {
        if (!inPath(path, from)) continue;
        const target = to && doc.kind !== 'loading' ? `${to}${path.slice(from.length)}` : null;
        if (target && target !== path && previous.has(target)) continue;
        next.delete(path);
        if (target) next.set(target, doc);
      }
      return next;
    });
    if (activePath && inPath(activePath, from)) {
      const next = to && docs.get(activePath)?.kind !== 'loading' ? `${to}${activePath.slice(from.length)}` : null;
      setActivePath(next);
      if (!next) setEditorShown(false);
    }
    changeTree(previous => {
      const expanded = new Set([...previous.expanded].flatMap(path => {
        if (!inPath(path, from)) return [path];
        return to ? [`${to}${path.slice(from.length)}`] : [];
      }));
      return { ...previous, expanded };
    });
    setClipboard(previous => {
      if (!previous || previous.projectId !== projectId || !previous.paths.some(path => inPath(path, from))) return previous;
      const paths = previous.paths.flatMap(path => !inPath(path, from) ? [path] : to ? [`${to}${path.slice(from.length)}`] : []);
      return paths.length ? { ...previous, paths } : null;
    });
  }

  function checkSaving(path) {
    if ([...saving.current].some(item => inPath(item, path))) throw new Error(t("文件正在保存，请稍后再试。"));
  }

  function checkDestination(from, to) {
    if (from !== to && [...docs.keys()].some(path => inPath(path, to) && !inPath(path, from))) {
      throw new Error(t("目标位置有已打开的文件。请先保存或备份其修改，再关闭相应的标签页。"));
    }
  }

  async function run(operation) {
    try { await operation(); }
    catch (reason) { report(reason.message, true); }
  }

  function copy(entry, operation) {
    if (!entry.path || !transferable(entry)) return;
    const paths = operation === 'copy' ? selectedPaths(entry) : [entry.path];
    setClipboard({ projectId, paths, operation });
    report(operation === 'move' ? t("已剪切 {0}", entry.name) : paths.length === 1 ? t("已复制 {0}", entry.name) : t('已复制 {0} 项', paths.length));
  }

  async function move(source, destination) {
    checkSaving(source.path);
    checkDestination(source.path, childOf(destination, nameOf(source.path)));
    const { paths } = await api.transfer({ projectId, destination, operation: 'move', sources: [source] });
    moveDocuments(source.path, paths[0]);
    expandPath(destination);
    selectOne(paths[0]);
    if (nameOf(paths[0]).startsWith('.')) setShowHidden(true);
    report(t("已移动 {0}", nameOf(paths[0])));
  }

  function askCopy(task, prompt) {
    if (task.cancelled) return Promise.resolve(null);
    return new Promise(resolve => {
      task.answer = answer => {
        task.answer = null;
        setCopyPrompt(null);
        resolve(answer);
      };
      setCopyPrompt({ ...prompt, answer: task.answer });
    });
  }

  function canOverwrite(conflict) {
    return conflict.canOverwrite && !saving.current.has(conflict.path) && !isDirty(currentDocs.current.get(conflict.path));
  }

  async function runCopy(prepare, destination, emptyMessage) {
    if (copyRun.current) return;
    setStatus(null);
    const task = { cancelled: false };
    copyRun.current = task;
    let draft;
    try {
      ({ copy: draft } = await prepare());
      if (task.cancelled) return;
      if (!draft) { report(t(emptyMessage)); return; }
      const single = draft.count === 1;
      let name = draft.name;
      let error;
      while (!task.cancelled) {
        if (single) {
          name = await askCopy(task, { kind: 'name', name, type: draft.kind, destination: destination || rootLabel, error });
          if (name === null) return;
        }
        let conflicts;
        try { ({ conflicts } = await api.reviewCopy({ id: draft.id, name: single ? name : undefined })); }
        catch (reason) {
          if (!single) throw reason;
          error = reason.message;
          continue;
        }
        const choices = [];
        let remaining;
        for (const conflict of conflicts) {
          const overwrite = canOverwrite(conflict);
          const automatic = remaining === 'skip' || (remaining === 'overwrite' && overwrite) ? remaining : null;
          const answer = automatic ?? await askCopy(task, {
            kind: 'conflict', path: conflict.path, canOverwrite: overwrite, canRename: single,
            multiple: !single || conflicts.length > 1,
            warning: !conflict.canOverwrite ? t('此项无法覆盖。')
              : !overwrite ? t('目标文件正在保存或有未保存的修改。') : null,
          });
          if (answer === null) return;
          if (answer === 'rename') break;
          if (answer.endsWith('-all')) remaining = answer.slice(0, -4);
          choices.push(answer.endsWith('-all') ? remaining : answer);
        }
        if (choices.length !== conflicts.length) { error = undefined; continue; }
        if (task.cancelled) return;
        if (conflicts.some((conflict, index) => choices[index] === 'overwrite' && !canOverwrite(conflict))) {
          throw new Error(t('目标文件正在保存或有未保存的修改。'));
        }
        const { paths, overwritten } = await api.applyCopy({ id: draft.id, choices });
        if (task.cancelled) return;
        if (!paths.length) { report(t('已跳过所有同名项。')); return; }
        for (const path of paths) expandPath(parentOf(path));
        selectOne(paths[0]);
        if (paths.some(path => nameOf(path).startsWith('.'))) setShowHidden(true);
        for (const path of overwritten) {
          if (currentDocs.current.has(path) && !isDirty(currentDocs.current.get(path))) void readFile(path);
        }
        report(t('已复制 {0} 项', paths.length));
        return;
      }
    } finally {
      if (draft) await api.cancelCopy({ id: draft.id }).catch(() => {});
      if (copyRun.current === task) copyRun.current = null;
      if (!task.cancelled) tree.current?.focus();
    }
  }

  function copyInto(source, destination) {
    return runCopy(() => api.transfer({
      projectId, destination, operation: 'copy', interactive: true,
      sources: source.paths.map(path => ({ projectId: source.projectId, path })),
    }), destination, '请选择要复制或移动的文件。');
  }

  async function paste(directory, native = false) {
    if (!native && clipboard && (clipboard.operation === 'copy' || clipboard.projectId === projectId)) {
      if (clipboard.operation === 'copy') await copyInto(clipboard, directory);
      else {
        await move({ projectId: clipboard.projectId, path: clipboard.paths[0] }, directory);
        setClipboard(null);
      }
      return;
    }
    await runCopy(() => api.clipboard({ projectId, destination: directory, interactive: true }), directory, '系统剪贴板中没有可导入的文件。');
  }

  async function handleDrop(event, destination) {
    if (!fromFinder(event) && !fromProject(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    if (fromProject(event)) {
      const data = event.dataTransfer.getData(dragType);
      const copyDrop = event.ctrlKey || event.metaKey;
      await run(async () => {
        const source = JSON.parse(data);
        if (copyDrop || source.projectId !== projectId) {
          await copyInto({ projectId: source.projectId, paths: source.paths ?? [source.path] }, destination);
          return;
        }
        if (source.projectId === projectId && parentOf(source.path) === destination) return;
        await move({ projectId: source.projectId, path: source.path }, destination);
      });
    } else {
      const files = Array.from(event.dataTransfer.files);
      await run(() => runCopy(() => api.importDrop({ projectId, destination, interactive: true }, files), destination, '没有可导入的本机文件。'));
    }
  }

  function dragHandlers(destination) {
    return {
      onDragOver: event => {
        if (!fromFinder(event) && !fromProject(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = fromProject(event) && !event.ctrlKey && !event.metaKey ? 'move' : 'copy';
        if (dropTarget !== destination) setDropTarget(destination);
      },
      onDrop: event => void handleDrop(event, destination),
    };
  }

  function showMenu(event, entry, anchor = false) {
    event.preventDefault();
    event.stopPropagation();
    if (marked?.has(entry.path)) changeTree(previous => ({ ...previous, selected: entry.path }));
    else selectOne(entry.path);
    setStatus(null);
    const rect = anchor ? event.currentTarget.getBoundingClientRect() : null;
    setMenu({ entry, x: rect ? rect.left : event.clientX, y: rect ? rect.bottom : event.clientY });
  }

  async function handleDialog(name) {
    if (dialog.kind === 'create') {
      const result = await api.create({ projectId, parent: dialog.parent, name, kind: dialog.type });
      selectOne(result.path);
      expandPath(dialog.type === 'directory' ? result.path : dialog.parent);
      if (name.startsWith('.')) setShowHidden(true);
      if (dialog.type === 'file') openFile(result.path);
      report(t("已创建 {0}", name));
    } else if (dialog.kind === 'rename') {
      checkSaving(dialog.path);
      checkDestination(dialog.path, childOf(parentOf(dialog.path), name));
      const result = await api.rename({ ...input(dialog.path), name });
      if (result.path !== dialog.path) moveDocuments(dialog.path, result.path);
      expandPath(parentOf(result.path));
      if (name.startsWith('.')) setShowHidden(true);
      selectOne(result.path);
      report(t("已重命名为 {0}", name));
    } else if (dialog.kind === 'trash') {
      const { paths } = dialog;
      for (const path of paths) checkSaving(path);
      const failures = [];
      for (const path of paths) {
        try {
          checkSaving(path);
          await api.trash({ ...input(path), confirmed: true });
          moveDocuments(path, null);
        } catch (reason) {
          if (paths.length === 1) throw reason;
          failures.push(`${path} (${reason.message})`);
        }
      }
      const focusedPath = paths.find(path => inPath(dialog.path, path)) ?? paths[0];
      selectOne(parentOf(focusedPath));
      if (failures.length) report(t('已移到废纸篓 {0} 项，以下项目处理失败：{1}', paths.length - failures.length, failures.join(' · ')), true);
      else report(paths.length === 1 ? t("已移到废纸篓：{0}", nameOf(paths[0])) : t('已将 {0} 项移到废纸篓', paths.length));
    } else if (dialog.kind === 'reload') {
      checkSaving(dialog.path);
      await readFile(dialog.path);
    } else {
      checkSaving(dialog.path);
      closeFile(dialog.path);
    }
    setDialog(null);
  }

  function menuItems(entry) {
    const folder = destinationOf(entry);
    const list = [
      { label: t("新建文件"), icon: FilePlus2, run: () => setDialog({ kind: 'create', parent: folder, type: 'file' }) },
      { label: t("新建文件夹"), icon: FolderPlus, run: () => setDialog({ kind: 'create', parent: folder, type: 'directory' }) },
      { label: t("粘贴"), icon: ClipboardPaste, run: () => run(() => paste(folder)) },
      { label: t("从系统剪贴板导入"), icon: ClipboardPaste, run: () => run(() => paste(folder, true)) },
    ];
    if (entry.path && transferable(entry)) list.unshift(
      { label: t("复制"), icon: Copy, run: () => copy(entry, 'copy') },
      { label: t("剪切"), icon: Scissors, run: () => copy(entry, 'move') },
      ...(api.writeClipboard ? [{ label: t("复制到系统剪贴板"), icon: Copy, run: () => run(async () => {
        const paths = selectedPaths(entry);
        await api.writeClipboard({ projectId, paths });
        report(paths.length === 1 ? t("已复制 {0} 到系统剪贴板", entry.name) : t('已复制 {0} 项到系统剪贴板', paths.length));
      }) }] : []),
    );
    if (transferable(entry)) list.push(
      { label: t("复制路径"), icon: ClipboardCopy, run: () => run(async () => {
        const path = await api.resolve(input(entry.path));
        await window.flyade.copy(path);
        report(t("已复制路径"));
      }) },
      { label: t(revealLabel), icon: FolderOpen, run: () => run(() => api.reveal(input(entry.path))) },
    );
    if (entry.path) list.push(
      { label: t("重命名"), icon: Pencil, run: () => setDialog({ kind: 'rename', path: entry.path, type: entry.kind }) },
      { label: t("移到废纸篓…"), icon: Trash2, danger: true, run: () => confirmTrash(entry) },
    );
    return list;
  }

  function handleTreeKey(event) {
    if (event.target.closest('input, textarea, [contenteditable]')) return;
    const command = event.metaKey || event.ctrlKey;
    let navigate;
    const index = visible.findIndex(entry => entry.path === selection.path);
    if (command && ['c', 'x', 'v'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      const key = event.key.toLowerCase();
      if (key === 'v') void run(() => paste(destinationOf(selection), event.shiftKey));
      else copy(selection, key === 'x' ? 'move' : 'copy');
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); activate(selection);
    } else if (event.key === 'F2' && selection.path) {
      event.preventDefault(); setDialog({ kind: 'rename', path: selection.path, type: selection.kind });
    } else if (event.key === 'F5' && selection.path && transferable(selection)) {
      event.preventDefault();
      void run(() => copyInto({ projectId, paths: selectedPaths(selection) }, parentOf(selection.path)));
    } else if ((event.key === 'Delete' || (event.metaKey && event.key === 'Backspace')) && selection.path) {
      event.preventDefault(); confirmTrash(selection);
    } else if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      showMenu(event, selection, true);
    } else if (event.key === 'ArrowDown') navigate = visible[index + 1];
    else if (event.key === 'ArrowUp') navigate = visible[index - 1] ?? (event.shiftKey ? undefined : rootEntry);
    else if (event.key === 'Home') navigate = rootEntry;
    else if (event.key === 'End') navigate = visible.at(-1) ?? rootEntry;
    else if (event.key === 'ArrowRight' && selection.path && selection.kind === 'directory') {
      if (expanded.has(selection.path)) {
        if (visible[index + 1]?.level > selection.level) navigate = visible[index + 1];
      } else toggleFolder(selection.path);
    } else if (event.key === 'ArrowLeft' && selection.path) {
      if (selection.kind === 'directory' && expanded.has(selection.path)) toggleFolder(selection.path);
      else navigate = visible.find(entry => entry.path === parentOf(selection.path)) ?? rootEntry;
    } else return;
    if (event.key.startsWith('Arrow') || navigate) event.preventDefault();
    if (navigate) {
      if (event.shiftKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) selectRange(navigate);
      else selectOne(navigate.path);
      document.getElementById(entryId(navigate.path))?.scrollIntoView({ block: 'nearest' });
    }
  }

  function treeRows(folder, level) {
    const branch = branches.get(folder);
    if (!branch) return <div className="files-tree-message" style={{ '--level': level }}>{t("正在读取…")}</div>;
    if (branch.error) return <div className="files-tree-message files-error" style={{ '--level': level }}>{branch.error}</div>;
    if (!branch.entries.length) return <div className="files-tree-message" style={{ '--level': level }}>{folder ? t("空文件夹") : t("没有可显示的文件")}</div>;
    return branch.entries.map(entry => {
      const isFolder = entry.kind === 'directory';
      const gitChange = gitByPath.get(entry.path);
      const isExpanded = isFolder && expanded.has(entry.path);
      const canDrag = transferable(entry);
      const savedAt = dates && entry.kind === 'file' && entry.modifiedAt != null ? dates.format(entry.modifiedAt) : null;
      const cut = clipboard?.operation === 'move' && clipboard.projectId === projectId && clipboard.paths.includes(entry.path);
      return <div role="none" key={entry.path}>
        <button type="button" className="files-row" role="treeitem" tabIndex={-1} id={entryId(entry.path)}
          aria-level={level + 1} aria-expanded={isFolder ? isExpanded : undefined} aria-selected={marked ? marked.has(entry.path) : selection.path === entry.path}
          data-active={activePath === entry.path && openEditor || undefined} data-cut={cut || undefined}
          data-drop={isFolder && dropTarget === entry.path || undefined} data-kind={entry.kind} style={{ '--level': level }}
          title={entry.path} draggable={canDrag} onClick={event => selectRow(event, entry)}
          onContextMenu={event => showMenu(event, entry)} {...dragHandlers(destinationOf(entry))}
          onDragStart={event => {
            event.dataTransfer.setData(dragType, JSON.stringify({ ...input(entry.path), paths: selectedPaths(entry) }));
            event.dataTransfer.effectAllowed = 'copyMove';
          }} onDragEnd={() => setDropTarget(null)}>
          <span className="files-chevron">{isFolder && (isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}</span>
          <EntryIcon entry={entry} expanded={isExpanded} />
          {savedAt ? <span className="files-dated-entry"><span className="truncate">{entry.name}</span><time dateTime={new Date(entry.modifiedAt).toISOString()}>{savedAt}</time></span>
            : <span className="truncate">{entry.name}</span>}
          {gitChange && <GitFileBadge entry={gitChange} />}
        </button>
        {isExpanded && <div role="group">{treeRows(entry.path, level + 1)}</div>}
      </div>;
    });
  }

  return <>
    {open && projectId && <aside className="files-sidebar" aria-label={sidebarLabel} onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(null);
    }}>
      <header className="files-sidebar-head">
        <strong>{sidebarLabel}</strong>
        <div className="files-actions">
          {!gitVisible && <>
            <Tool label={t("新建文件")} disabled={!available} onClick={() => setDialog({ kind: 'create', parent: destinationOf(selection), type: 'file' })}><FilePlus2 size={15} /></Tool>
            <Tool label={t("新建文件夹")} disabled={!available} onClick={() => setDialog({ kind: 'create', parent: destinationOf(selection), type: 'directory' })}><FolderPlus size={15} /></Tool>
          </>}
          {!openEditor && docs.size > 0 && <Tool label={t("已打开的文件")} onClick={() => {
            setActivePath(activePath ?? docs.keys().next().value); setEditorShown(true);
          }}><Files size={15} /></Tool>}
          <Tool label={t("关闭文件栏")} onClick={onClose}><X size={16} /></Tool>
        </div>
      </header>
      <div className="files-sidebar-tools" hidden={gitVisible}>
        <button type="button" className="files-root-label" title={project.path ?? (location ? rootLabel : t("选择项目根目录"))} onClick={() => { selectOne(''); tree.current?.focus(); }}><Folder size={14} /><span className="truncate">{project.name}</span></button>
        <Tool label={showHidden ? t("隐藏点文件") : t("显示隐藏文件")} aria-pressed={showHidden} disabled={!available} onClick={() => setShowHidden(!showHidden)}>
          {showHidden ? <Eye size={15} /> : <EyeOff size={15} />}
        </Tool>
        <Tool label={t("刷新文件树")} disabled={!available} onClick={() => { setStatus(null); void refresh(expanded); void git.refresh(); }}><RefreshCw size={14} /></Tool>
        <Tool label={t("文件操作")} aria-haspopup="menu" aria-expanded={Boolean(menu)} disabled={!available} onClick={event => showMenu(event, selection, true)}><MoreHorizontal size={16} /></Tool>
      </div>
      {available && (git.state || git.error) && <>
        <button type="button" className="git-files-toggle" aria-pressed={gitVisible} onClick={() => {
          setShowGit(!gitVisible); void git.refresh();
        }}>
          <GitBranch size={15} /><span>{gitVisible ? t('返回文件树') : t('Git 变更')}</span>
          {git.state && <span className="git-change-count">{git.state.entries.length}</span>}
        </button>
        <div className="git-panel-frame" hidden={!gitVisible}>
          <GitFiles projectId={projectId} api={api} git={git} dirty={[...docs.values()].some(isDirty)}
            onChanged={() => {
              void refresh(expanded);
              for (const [path, doc] of currentDocs.current) {
                if (!isDirty(doc) && !saving.current.has(path)) void readFile(path);
              }
            }} />
        </div>
      </>}
      {available ? <div className="files-tree" hidden={gitVisible} role="tree" aria-label={t(location?.treeLabel ?? '项目文件树')} tabIndex={0} ref={tree}
        aria-activedescendant={entryId(selection.path)} aria-multiselectable="true" onKeyDown={handleTreeKey} {...dragHandlers('')}
        onContextMenu={event => showMenu(event, rootEntry)}>
        <button type="button" className="files-row files-tree-root" role="treeitem" tabIndex={-1} aria-selected={selection.path === ''}
          aria-level={1} aria-expanded="true" id={entryId('')} data-drop={dropTarget === '' || undefined}
          onClick={() => { selectOne(''); tree.current?.focus(); }}><FolderOpen size={14} />{rootLabel}</button>
        <div role="group">{treeRows('', 1)}</div>
      </div> : <div className="files-tree-message">{t("项目文件夹不可用。")}{docs.size > 0 && t("已打开的草稿仍可复制或关闭。")}</div>}
      {status && <div className={`files-status${status.error ? ' files-error' : ''}`} role={status.error ? 'alert' : 'status'}>
        <span>{status.message}</span><Tool label={t("关闭提示")} onClick={() => setStatus(null)}><X size={13} /></Tool>
      </div>}
    </aside>}
    {openEditor && <section className="files-documents" aria-label={t("文件编辑器")}>
        <header className="files-editor-head">
          <button type="button" className="files-workspace-button" onClick={() => setEditorShown(false)}>
            {terminalActive ? <Terminal size={15} /> : <ChevronRight size={15} className="files-go-back" />}
            <span>{terminalActive ? t("返回终端") : t("返回项目")}</span>
          </button>
          {activePath && <span className="files-path truncate" title={activePath}>{activePath}</span>}
          {svgSource && <button type="button" className="files-workspace-button" onClick={() => setSourcePath(showImage ? activePath : null)}>
            {showImage ? t('编辑 SVG 源码') : t('预览图片')}
          </button>}
          {showImage && <div className="files-editor-actions">
            <Tool label={t('从磁盘重新读取')} disabled={!available || isDirty(activeDoc)} onClick={() => void readFile(activePath)}><RefreshCw size={15} /></Tool>
            {api.open && <Tool label={t('用默认应用打开')} disabled={!available} onClick={() => run(() => api.open(input(activePath)))}><ExternalLink size={15} /></Tool>}
          </div>}
          {!showImage && activeDoc?.kind === 'text' && <div className="files-editor-actions">
            <Tool label={t("从磁盘重新读取")} disabled={!available || savingPath === activePath} onClick={() => {
              if (isDirty(activeDoc)) setDialog({ kind: 'reload', path: activePath });
              else void readFile(activePath);
            }}><RefreshCw size={15} /></Tool>
            <button type="button" className="files-save" disabled={!available || !isDirty(activeDoc) || savingPath === activePath} onClick={() => void saveFile(activePath)}><Save size={14} />{t("保存")}</button>
          </div>}
        </header>
        {!!docs.size && <div className="files-tabs" aria-label={t("已打开的文件")}>
          {[...docs].map(([path, doc]) => <div className="files-tab" data-current={activePath === path || undefined} key={path}
            ref={activePath === path ? activeTab : null}>
            <button type="button" title={path} aria-current={activePath === path ? 'page' : undefined} onClick={() => { setActivePath(path); selectOne(path); }}>
              <File size={14} /><span className="truncate">{nameOf(path)}</span>{isDirty(doc) && <i title={t("未保存")} aria-label={t("未保存")} />}
            </button>
            <Tool label={t("关闭 {0}", nameOf(path))} disabled={savingPath === path} onClick={() => {
              if (isDirty(doc)) setDialog({ kind: 'close', path }); else closeFile(path);
            }}><X size={13} /></Tool>
          </div>)}
        </div>}
        <div className="files-editor-content">
          {activeDoc?.saveError && <div className="files-save-error" role="alert">{activeDoc.saveError}</div>}
          {showImage && <ImagePreview key={`${activePath}:${activeDoc.editorKey}`} api={api} projectId={projectId} path={activePath}
            mime={imageMime} source={svgSource ? activeDoc.text : undefined}
            openExternal={available && api.open ? () => run(() => api.open(input(activePath))) : null} />}
          {!showImage && activeDoc?.kind === 'text' && <Suspense fallback={<div className="files-editor-empty">{t("正在打开编辑器…")}</div>}>
            <FileEditor key={`${activePath}:${activeDoc.editorKey}`} projectId={projectId} path={activePath} text={activeDoc.text} theme={theme}
              mode={markdownMode} onModeChange={setMarkdownMode} previewImage={api.previewImage} renderMarkdown={api.renderMarkdown}
              onChange={text => setDoc(activePath, current => current?.kind === 'text' ? { ...current, text } : current)}
              onSave={() => void saveFile(activePath)} />
          </Suspense>}
          {activeDoc?.kind === 'loading' && <div className="files-editor-empty" role="status">{t("正在读取文件…")}</div>}
          {!showImage && activeDoc?.kind === 'binary' && <div className="files-editor-empty">
            <File size={29} /><strong>{activeDoc.reason === 'large' ? t("此文件超过 2 MiB") : t("此文件无法作为 UTF-8 文本编辑")}</strong>
            <div className="files-binary-actions">
              {api.open && <button type="button" className="button secondary" disabled={!available} onClick={() => run(() => api.open(input(activePath)))}><ExternalLink size={15} />{t("用默认应用打开")}</button>}
              <button type="button" className="button quiet" disabled={!available} onClick={() => run(() => api.reveal(input(activePath)))}><FolderOpen size={15} />{t(revealLabel)}</button>
            </div>
          </div>}
          {activeDoc?.kind === 'error' && <div className="files-editor-empty"><p role="alert">{activeDoc.message}</p>
            <button type="button" className="button secondary" disabled={!available} onClick={() => void readFile(activePath)}>{t("重试")}</button>
          </div>}
          {!activeDoc && <div className="files-editor-empty">{t("从文件树打开一个文件。")}</div>}
        </div>
    </section>}
    {menu && open && available && <FileMenu {...menu} actions={menuItems(menu.entry)} close={closeMenu} restoreFocus={() => tree.current?.focus()} />}
    {dialog && open && (available || dialog.kind === 'close') && <FileActionDialog dialog={dialog} rootLabel={rootLabel} dirtyCount={dialog.kind === 'trash'
      ? [...docs].filter(([path, doc]) => isDirty(doc) && dialog.paths.some(item => inPath(path, item))).length : 0}
      close={() => setDialog(null)} submit={handleDialog} />}
    {copyPrompt && open && available && <CopyPrompt prompt={copyPrompt} />}
  </>;
}

export function FilesWorkbench({ children, ...props }) {
  const { project } = props;
  const scope = project ? `${project.id}:${project.path ?? ''}` : '';
  const [trees, setTrees] = useState(new Map());
  const [allDocs, setAllDocs] = useState(new Map());
  const [clipboard, setClipboard] = useState(null);
  const lastDirtyReport = useRef('');
  useEffect(() => {
    const counts = new Map();
    let total = 0;
    for (const [scope, docs] of allDocs) {
      const count = [...docs.values()].filter(isDirty).length;
      if (!count) continue;
      const fileScope = scope.split(':', 1)[0];
      const id = worktreeFileLocation(fileScope)?.projectId ?? fileScope;
      counts.set(id, (counts.get(id) ?? 0) + count);
      total += count;
    }
    const dirty = { total, projects: [...counts].map(([id, count]) => ({ id, count })) };
    const signature = JSON.stringify(dirty);
    if (signature !== lastDirtyReport.current) {
      lastDirtyReport.current = signature;
      window.flyade?.files?.trackDirty?.(dirty);
    }
  }, [allDocs]);
  function changeDocs(update) {
    setAllDocs(previous => {
      const current = previous.get(scope) ?? emptyDocs;
      const docs = update(current);
      if (current === docs) return previous;
      const next = new Map(previous);
      if (docs.size) next.set(scope, docs);
      else next.delete(scope);
      return next;
    });
  }
  function changeTree(update) {
    setTrees(previous => {
      const next = new Map(previous);
      next.set(scope, update(previous.get(scope) ?? initialTreeState));
      return next;
    });
  }
  return <div className={`files-workbench${props.open && project ? ' files-workbench-open' : ''}`}>
    <ProjectFiles {...props} key={scope} treeState={trees.get(scope) ?? initialTreeState} changeTree={changeTree}
      docs={allDocs.get(scope) ?? emptyDocs} changeDocs={changeDocs} clipboard={clipboard} setClipboard={setClipboard} />
    <div className="files-main-content">{children}</div>
  </div>;
}
