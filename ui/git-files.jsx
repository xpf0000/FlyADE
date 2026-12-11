import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Download, GitBranch, Minus, Plus, RefreshCw } from 'lucide-react';
import { Modal } from './dialogs.jsx';
import { t } from './i18n.mjs';

const changeLabels = {
  '?': '未跟踪', A: '新增', M: '已修改', D: '已删除', R: '已重命名', C: '已复制', T: '类型已变更', U: '冲突',
};

export function useProjectGit(api, projectId, enabled) {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const request = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled || !api.gitStatus) return;
    const id = ++request.current;
    try {
      const next = await api.gitStatus(projectId);
      if (id === request.current) {
        setState(next);
        setError('');
      }
    } catch (error) {
      if (id === request.current) setError(error.message);
    }
  }, [api, projectId, enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const onFocus = () => void refresh();
    const timer = setInterval(() => { if (document.hasFocus()) void refresh(); }, 4500);
    window.addEventListener('focus', onFocus);
    return () => {
      request.current++;
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, refresh]);
  return { state, error, refresh };
}

export function GitFileBadge({ entry, code = entry.conflict ? 'U' : entry.worktree === '.' ? entry.index : entry.worktree }) {
  return <span className="git-file-badge" data-change={code} title={t(changeLabels[code] ?? 'Git 变更')} aria-hidden="true">{code}</span>;
}

function GitButton({ icon: Icon, label, children, ...props }) {
  return <button type="button" className="git-button" title={label} aria-label={label} {...props}>
    <Icon size={14} />{children}
  </button>;
}

function Changes({ title, entries, staged, disabled, action, diff }) {
  if (!entries.length) return null;
  const type = staged ? 'unstage' : 'stage';
  const icon = staged ? Minus : Plus;
  return <section className="git-changes-group" aria-label={title}>
    <header><strong>{title} <span>{entries.length}</span></strong>
      <GitButton icon={icon} label={t(staged ? '全部取消暂存' : '全部暂存')} disabled={disabled} onClick={() => action(type)} />
    </header>
    <ul>
      {entries.map(entry => {
        const label = entry.originalPath ? entry.originalPath + ' → ' + entry.path : entry.path;
        return <li key={entry.path}>
          <button type="button" className="git-change-path" title={label} disabled={disabled} onClick={() => diff(entry.path, staged)}>
            <GitFileBadge entry={entry} code={entry.conflict ? 'U' : staged ? entry.index : entry.worktree} /><span className="truncate">{label}</span>
          </button>
          <GitButton icon={icon} label={t(staged ? '取消暂存 {0}' : '暂存 {0}', entry.path)}
            disabled={disabled} onClick={() => action(type, { path: entry.path })} />
        </li>;
      })}
    </ul>
  </section>;
}

export function GitFiles({ projectId, api, git, dirty, onChanged }) {
  const { state, error, refresh } = git;
  const [commitMessage, setCommitMessage] = useState('');
  const [remote, setRemote] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [patch, setPatch] = useState(null);
  const running = useRef(false);

  async function action(type, params) {
    if (!state || running.current) return;
    running.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const { root, branch, oid } = state;
      const result = await api.gitAction({ projectId, root, branch, oid, type, ...params });
      if (type === 'diff') {
        setPatch({ path: params.path, content: result });
      } else {
        if (type === 'commit') setCommitMessage('');
        if (type === 'pull') onChanged();
        setStatus({ text: t('Git 操作已完成。') });
      }
    } catch (error) {
      setStatus({ text: error.message, error: true });
    } finally {
      await refresh();
      running.current = false;
      setBusy(false);
    }
  }

  if (!state) return <div className="files-tree-message files-error" role="alert">{error}</div>;
  const staged = state.entries.filter(entry => !entry.conflict && entry.index !== '.' && entry.index !== '?');
  const unstaged = state.entries.filter(entry => entry.conflict || entry.worktree !== '.');
  const hasConflicts = state.entries.some(entry => entry.conflict);
  const remoteChoice = state.remotes.includes(remote) ? remote : state.remotes[0] ?? '';
  const pullHelp = t(dirty ? '请先保存文件编辑器中的修改。' : !state.upstream ? '当前分支尚未设置上游。' : '仅快进拉取');
  return <section className="git-files" aria-label={t('Git 变更')} aria-busy={busy}>
    <div className="git-remote-actions">
      <GitButton icon={Download} label={t('获取远端更新')} disabled={busy || !state.remotes.length} onClick={() => action('fetch')}>{t('获取')}</GitButton>
      <GitButton icon={ArrowDown} label={t('拉取')} title={pullHelp} disabled={busy || dirty || !state.upstream || hasConflicts} onClick={() => action('pull')}>{t('拉取')}</GitButton>
      <GitButton icon={ArrowUp} label={t('推送')} title={state.upstream ?? remoteChoice} disabled={busy || !state.branch || !state.oid || !(state.upstream || remoteChoice)} onClick={() => action('push', { remote: remoteChoice })}>{t('推送')}</GitButton>
      <GitButton icon={RefreshCw} label={t('刷新 Git 状态')} disabled={busy} onClick={() => { setStatus(null); void refresh(); }} />
    </div>
    <div className="git-branch-info" title={state.root}>
      <GitBranch size={13} /><span className="truncate">{state.branch ?? t('分离 HEAD · {0}', state.oid?.slice(0, 7))}</span>
      {state.upstream && <span className="git-branch-count" title={state.upstream} aria-label={t('领先 {0}，落后 {1}', state.ahead, state.behind)}>↑{state.ahead} ↓{state.behind}</span>}
    </div>
    {state.prefix && <div className="git-branch-info" title={state.root}>{t('Git 操作作用于整个仓库。')}</div>}
    {!state.upstream && state.remotes.length > 0 && <label className="git-remote-select">
      {t('推送远端')}<select value={remoteChoice} disabled={busy} onChange={event => setRemote(event.target.value)}>
        {state.remotes.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
    </label>}
    <div className="git-changes">
      {!state.entries.length && <p className="files-tree-message">{t('工作区没有待提交的变更。')}</p>}
      <Changes title={t('已暂存')} entries={staged} staged disabled={busy} action={action} diff={(path, staged) => action('diff', { path, staged })} />
      <Changes title={t('未暂存')} entries={unstaged} disabled={busy} action={action} diff={(path, staged) => action('diff', { path, staged })} />
    </div>
    {busy && <div className="files-tree-message" role="status">{t('正在执行 Git 操作…')}</div>}
    {(status || error) && <div className={`git-result${status?.error || error ? ' files-error' : ''}`} role={status?.error || error ? 'alert' : 'status'}>{status?.text ?? error}</div>}
    <form className="git-commit" onSubmit={event => { event.preventDefault(); void action('commit', { message: commitMessage }); }}>
      <textarea aria-label={t('提交说明')} placeholder={t('提交说明')} maxLength={8000} rows={3} value={commitMessage}
        onChange={event => setCommitMessage(event.target.value)} />
      <button type="submit" className="button primary" disabled={busy || hasConflicts || !staged.length || !commitMessage.trim()}>{t('提交已暂存变更')}</button>
    </form>
    {patch && <Modal title={t('Git 差异')} subtitle={patch.path} className="git-diff-modal" close={() => setPatch(null)}>
      <pre className="git-diff">{patch.content ? patch.content.slice(0, 250_000) : t('此文件没有可显示的文本差异。')}</pre>
      {patch.content?.length > 250_000 && <p className="files-tree-message">{t('差异过长，已截断。')}</p>}
    </Modal>}
  </section>;
}
