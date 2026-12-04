import { localeTag, t } from './i18n.mjs';
import { useEffect, useState } from 'react';
import { ArrowRight, Clock3, RefreshCw, Search, Terminal, Zap } from 'lucide-react';
import { Modal, WorktreeOption } from './dialogs.jsx';

function displayTime(timestamp) {
  const date = new Date(timestamp);
  if (!timestamp || !Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat(localeTag(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

export function HistoryDialog({ project, agents, initialAgent, sessions, sessionId, api, resume, manual, close }) {
  const [provider, setProvider] = useState(initialAgent ?? '');
  const [query, setQuery] = useState('');
  const [yolo, setYolo] = useState(false);
  const [worktree, setWorktree] = useState(false);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [request, setRequest] = useState(0);
  const [error, setError] = useState('');
  const [resuming, setResuming] = useState(null);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    api.nativeHistory({ projectId: project.id, sessionId, refresh: request > 0 }).then(records => {
      if (current) setItems(records);
    }).catch(failure => { if (current) setError(failure.message); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [project.id, request, sessionId]);

  const search = query.trim().toLocaleLowerCase();
  const matches = items.filter(item => (!provider || item.agent === provider) &&
    (!search || item.title.toLocaleLowerCase().includes(search) || item.nativeId.toLocaleLowerCase().includes(search)));
  const adapter = id => agents.find(agent => agent.id === id);
  async function open(item) {
    const key = `${item.agent}:${item.nativeId}`;
    setResuming(key);
    setError('');
    try { await resume({ ...item, yolo, worktree }); }
    catch (failure) { setError(failure.message); }
    finally { setResuming(null); }
  }

  return <Modal className="history-modal" title={t("原生会话历史")} subtitle={t("查找「{0}」在本机 Agent 中保存的会话。", project.name)} close={close}>
    <div className="history-toolbar">
      <label className="history-search"><Search size={16} /><input type="search" aria-label={t("搜索会话")} placeholder={t("搜索会话名称")} value={query} onChange={event => setQuery(event.target.value)} autoFocus /></label>
      <select aria-label={t("筛选 Agent")} value={provider} onChange={event => { setProvider(event.target.value); setYolo(false); }}>
        <option value="">{t("全部 Agent")}</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.label}</option>)}
      </select>
      <button type="button" className="button secondary" onClick={() => setRequest(value => value + 1)} disabled={loading || !!resuming}><RefreshCw size={15} /> {t("刷新")}</button>
    </div>
    {error && <p className="form-error history-error" role="alert">{error}</p>}
    {loading ? <div className="history-empty" role="status"><Clock3 size={20} /><div><strong>{t("正在读取会话历史")}</strong><small>{t("正在查找当前目录的原生记录。")}</small></div></div>
      : matches.length ? <div className="history-list" aria-label={t("原生会话列表")}>
        {matches.map(item => {
          const key = `${item.agent}:${item.nativeId}`;
          const agent = adapter(item.agent);
          const requiresOriginal = worktree && agent?.resumeInNewWorktree === false;
          const linked = sessions.some(session => session.agent === item.agent && session.nativeId === item.nativeId);
          return <div className="history-row" key={key}>
            <span className={`session-icon ${item.agent}`}><Terminal size={16} /></span>
            <div className="history-copy" title={item.title}>
              <strong className="truncate">{item.title}</strong>
              <small>{agent?.label ?? item.agent}{item.updatedAt ? ` · ${displayTime(item.updatedAt)}` : ''}{linked ? t(" · 已在工作台") : ''}</small>
            </div>
            <button type="button" className="button secondary" aria-label={t("继续 {0}", item.title)}
              disabled={!!resuming || !agent?.available || (yolo && !agent?.yolo) || requiresOriginal}
              title={!agent?.available ? t("本机尚未检测到此 Agent") : yolo && !agent?.yolo ? t("此 Agent 不支持 YOLO")
                : requiresOriginal ? t('{0} 只能在原会话目录续接。', agent.label) : undefined}
              onClick={() => open(item)}>
              {resuming === key ? t("正在打开…") : <>{t("继续")} <ArrowRight size={14} /></>}
            </button>
          </div>;
        })}
      </div> : <div className="history-empty"><Clock3 size={20} /><div><strong>{provider || search ? t("没有匹配的会话") : t("还没有找到这个项目的会话")}</strong>
        <small>{provider || search ? t("试试清除筛选或搜索词。") : t("Agent 保存对话后，可以在这里刷新并继续。")}</small></div></div>}
    <WorktreeOption label={t('在新 worktree 中续接')} change={setWorktree} />
    <div className="history-footer">
      <label className={yolo ? 'history-yolo selected' : 'history-yolo'}>
        <input type="checkbox" checked={yolo} disabled={!!resuming || (!!provider && !adapter(provider)?.yolo)} onChange={event => setYolo(event.target.checked)} />
        <Zap size={15} /> {t("使用 YOLO 续接")}
      </label>
      <button type="button" className="text-button" onClick={manual}>{t("关联原生会话")}</button>
    </div>
    {yolo && <p className="mode-description">{t("仅本次生效。该 Agent 会减少或跳过工具与命令确认。")}</p>}
  </Modal>;
}
