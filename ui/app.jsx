import { localeTag, setLanguage, t } from './i18n.mjs';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import Messages from './messages.jsx';
import { saveMessage } from './messages.mjs';
import { createRoot } from 'react-dom/client';
import {
  ArrowRight, ArrowUpRight, Bell, BookOpen, Braces, Camera, ChevronRight, CircleAlert, CircleDot,
  Clock3, Code2, Command, Download, Folder, FolderOpen, FolderPlus, GitBranch, History, MessageSquare, Monitor, MoreHorizontal, PanelRight,
  Pin, Plus, Power, RefreshCw, Route, Settings2, Sparkles, Terminal, Volume2, VolumeX, X, Zap,
} from 'lucide-react';
import { ImportDialog, InstallEnvironmentDialog, LaunchDialog, Modal, NoteDialog, PreviewDialog, ProjectDialog, SessionFilesDialog, SimpleDialog, WorktreeOption } from './dialogs.jsx';
import { HistoryDialog } from './history.jsx';
import { FilesWorkbench } from './files.jsx';
import { CodexProviders, ProviderPrompts } from './codex-providers.jsx';
import { Settings } from './settings.jsx';
import ScrollArea from './scroll-area.jsx';
import { ToastProvider, useToast } from './toast.jsx';
import { defaultPreferences } from '../desktop/preference-defaults.mjs';
import { fileLocations } from '../desktop/file-locations.mjs';
import appIcon from '../assets/flyade-app.png';
import './style.css';

const api = window.flyade;
const mac = navigator.platform.startsWith('Mac');
const systemAppearance = matchMedia('(prefers-color-scheme: dark)');
const resolveTheme = mode => mode === 'system' ? (systemAppearance.matches ? 'dark' : 'light') : mode;
const systemFolderIcons = { downloads: Download, desktop: Monitor };
const MemoryCenter = lazy(() => import('./ai-memory/index.jsx'));
const TerminalDeck = lazy(() => import('./terminal.jsx').then(module => ({ default: module.TerminalDeck })));
const agentDefaults = [
  { id: 'codex', label: 'Codex', available: false },
  { id: 'claude', label: 'Claude Code', available: false },
];
const empty = { projects: [], sessions: [], terminals: [], agents: [] };
const emptyContextSelection = { relatedProjectIds: [], projectMemoryIds: [], globalMemoryIds: [] };
const memoryAgentIds = ['codex', 'claude', 'kimi', 'opencode', 'copilot', 'antigravity', 'zcode', 'muse', 'pi', 'kiro'];
const memoryErrors = {
  memory_mcp_start_failed: '无法启动 MCP 服务。', memory_mcp_port_in_use: 'MCP 端口已被占用。',
  memory_mcp_stop_failed: '未能保存 MCP 的停止状态。', memory_no_agents: '未检测到可配置的 Agent。',
  client_config_conflict: '已有不同的 MCP 配置', client_config_unavailable: '无法写入 MCP 配置',
  rules_unavailable: '无法安装记忆规则', rules_invalid: '记忆规则格式无效', rules_too_large: '记忆规则文件过大',
};
const memoryError = code => t(memoryErrors[code] ?? 'AI 记忆操作失败。');

function Glyph({ name, size = 18 }) {
  if (name === 'claude') return <span className="agent-rays" aria-hidden="true" style={{ fontSize: size + 4 }}>✳</span>;
  if (name === 'codex') return <Code2 size={size} />;
  if (name === 'kimi') return <Sparkles size={size} />;
  if (name === 'opencode') return <FolderOpen size={size} />;
  if (name === 'copilot') return <Zap size={size} />;
  if (name === 'zcode') return <Braces size={size} />;
  if (name === 'muse') return <Sparkles size={size} />;
  if (name === 'pi') return <span aria-hidden="true" style={{ fontSize: size + 2 }}>π</span>;
  if (name === 'kiro') return <Command size={size} />;
  return <Terminal size={size} />;
}

function Logo() {
  return <img className="logo-mark" src={appIcon} alt="" />;
}

function IconButton({ label, children, className = '', ...props }) {
  return <button type="button" className={`icon-button ${className}`} title={label} aria-label={label} {...props}>{children}</button>;
}

function ToolbarButton({ icon: Icon, label, children, className = '', ...props }) {
  return <button type="button" className={`toolbar-button ${className}`} title={label} aria-label={label} {...props}>
    <Icon size={16} /><span>{label}</span>{children}
  </button>;
}

function relativeTime(timestamp) {
  const minutes = Math.floor((Date.now() - timestamp) / 60000);
  if (minutes < 1) return t("刚刚");
  if (minutes < 60) return t("{0} 分钟前", minutes);
  if (minutes < 1440) return t("{0} 小时前", Math.floor(minutes / 60));
  return new Intl.DateTimeFormat(localeTag(), { month: 'short', day: 'numeric' }).format(timestamp);
}

function initialValue(key) {
  try { return localStorage.getItem(key) || null; } catch { return null; }
}

function storeSelection(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* The current runtime can continue without a saved selection. */ }
}

function Sidebar({ projects, active, agents, running, currentTerminalId, add, change, showAgents, open, labelFor }) {
  return <aside className="sidebar">
    <ScrollArea className="sidebar-scroll" label={t("工作台导航")}>
      <button type="button" className="home-link" aria-current={active ? undefined : 'page'} onClick={() => change(null)}>
        <span className="nav-home-icon"><PanelRight size={16} /></span> {t("工作台")} <ChevronRight size={14} className="nav-caret" />
      </button>
      <div className="rail-head"><span>{t("本地项目")}</span><IconButton label={t("添加项目")} onClick={add}><Plus size={16} /></IconButton></div>
      <nav className="project-list" aria-label={t("本地项目")}>
        {projects.map((project, index) => <button type="button" key={project.id}
          aria-current={project.id === active ? 'page' : undefined} className={project.id === active ? 'project-link active' : 'project-link'}
          onClick={() => change(project.id)}>
          <span className={`folder-tile tint-${index % 3}`}>{project.available ? <Folder size={15} /> : <CircleAlert size={15} />}</span>
          <span className="truncate">{project.name}</span>
          {project.version && <small className="version-label truncate">{project.version}</small>}
        </button>)}
        {!projects.length && <button type="button" className="rail-add" onClick={add}><FolderPlus size={16} />{t("添加第一个项目")}</button>}
      </nav>
      {running.length > 0 && <>
        <div className="rail-head running-label"><span>{t("运行中")}</span><small>{running.length}</small></div>
        <div className="running-list">
          {running.map(item => <button key={item.id} type="button" title={labelFor(item)}
            aria-current={item.id === currentTerminalId ? 'true' : undefined} onClick={() => open(item)}>
            <i className="status-dot green" /><span className="truncate">{labelFor(item)}</span>
          </button>)}
        </div>
      </>}
    </ScrollArea>
    <div className="sidebar-foot">
      <button className="agent-manager" type="button" onClick={showAgents}>
        <span className="agent-manager-icon"><Settings2 size={17} /></span>
        <span><strong>{t("本机 Agent")}</strong><small>{agents.filter(agent => agent.available).length} {t("个已检测到")}</small></span>
        <ChevronRight size={15} />
      </button>
    </div>
  </aside>;
}

function Onboarding({ add, openFolder, projects, change, showAgents }) {
  return <div className="content onboarding">
    <div className="workspace-intro">
      <div className="eyebrow"><span /> {t("本地工作台")}</div>
      <h1>{projects.length ? t("继续手上的工作") : t("打开一个项目")}</h1>
      <p>{projects.length ? t("选择常用项目，回到之前的会话和项目记忆。") : t("选一个本地文件夹，启动熟悉的 Agent。下次回来，可以从上次的会话接着做。")}</p>
    </div>
    {projects.length ? <div className="overview-list">
      {projects.map(item => <button type="button" key={item.id} onClick={() => change(item.id)}>
        <span className="folder-tile tint-0"><Folder size={18} /></span>
        <span><strong>{item.name}</strong><small>{item.path}</small></span><ArrowRight size={17} />
      </button>)}
      <button type="button" onClick={add}><span className="folder-tile tint-1"><Plus size={18} /></span><strong>{t("添加项目")}</strong></button>
    </div> : <div className="first-project">
      <div className="first-copy">
        <div className="mini-terminal"><Terminal size={20} /></div>
        <h2>{t("从你的文件夹开始")}</h2>
        <p>{t("项目说明和常用约定收在这里。切换 Agent 时，可以接着用。")}</p>
        <button className="button primary" onClick={openFolder}><FolderOpen size={17} /> {t("打开文件夹")} <ArrowRight size={16} /></button>
      </div>
      <div className="terminal-art" aria-hidden="true">
        <div className="art-grid" />
        <div className="art-window"><div className="art-bar"><i /><i /><i /></div><Terminal size={66} strokeWidth={1.25} /></div>
        <div className="art-folder"><Folder size={28} strokeWidth={1.5} /></div>
      </div>
    </div>}
    {!projects.length && <div className="getting-started">
      <div><Clock3 size={19} /><span><strong>{t("继续原生会话")}</strong><small>{t("从项目内找回之前的工作。")}</small></span></div>
      <div><BookOpen size={19} /><span><strong>{t("复用项目记忆")}</strong><small>{t("在不同 Agent 之间沿用同一套约定。")}</small></span></div>
      <button type="button" className="text-button" onClick={showAgents}>{t("查看本机 Agent")} <ArrowUpRight size={15} /></button>
    </div>}
  </div>;
}

const alertLabels = {
  approval: '等待审批', input: '等待回复', auth: '需要登录', completed: '本轮已完成',
  failed: '本轮出现错误', update: 'Agent 有新动态',
};

function exitedAbnormally(session, live) {
  return !live?.running && !session.userStopped && Boolean(session.exitCode)
    && ![129, 130, 143].includes(session.exitCode);
}

function statusFor(session, live) {
  if (session.alert) return [t(alertLabels[session.alert.reason]), 'orange'];
  if (session.attention) return [t("等我处理"), 'orange'];
  if (live?.stopping) return [t("正在结束"), 'orange'];
  if (live?.running) return [t("已连接"), 'green'];
  if (exitedAbnormally(session, live)) return [t("退出异常"), 'orange'];
  if (session.nativeId) return [t("已关联"), 'neutral'];
  return [t("待关联"), 'neutral'];
}

function Sessions({ sessions, terminals, agents, select, menu, activeMenu, action, openHistory, projectAvailable }) {
  const terminalFor = id => terminals.find(item => item.id === id);
  return <section className="sessions-section">
    <div className="section-heading">
      <div><h2>{t("最近会话")}</h2><span className="count">{sessions.length}</span></div>
      <button type="button" className="text-button" disabled={!projectAvailable} onClick={openHistory}><History size={15} /> {t("原生历史")} <ArrowUpRight size={14} /></button>
    </div>
    {sessions.length > 0 ? <div className="session-table">
      <div className="session-table-head"><span>{t("会话")}</span><span>{t("状态")}</span><span>{t("最近打开")}</span><span /></div>
      {sessions.map(session => {
        const terminal = terminalFor(session.id);
        const [status, color] = statusFor(session, terminal);
        const actionText = terminal?.running ? t("查看") : session.nativeId ? t("继续") : terminal ? t("查看输出") : t("查找历史");
        return <div className="session-row" key={session.id}>
          <button className="session-main" type="button" onClick={() => select(session, terminal)} disabled={!projectAvailable && !terminal}>
            <span className={`session-icon ${session.agent}`}><Glyph name={session.agent} size={17} /></span>
            <span className="session-name"><strong className="truncate">{session.title}</strong><small>{agents.find(item => item.id === session.agent)?.label}</small></span>
          </button>
          <span className={`session-state ${color}`}><i className={`status-dot ${color}`} />{status}</span>
          <span className="session-time">{relativeTime(session.openedAt)}</span>
          <div className="session-actions">
            <button className="row-continue" type="button" onClick={() => select(session, terminal)} disabled={!projectAvailable && !terminal}>{actionText}<ArrowRight size={13} /></button>
            <IconButton label={t("会话选项")} aria-expanded={activeMenu === session.id} onClick={() => menu(activeMenu === session.id ? null : session.id)}><MoreHorizontal size={19} /></IconButton>
            {activeMenu === session.id && <div className="session-menu" onKeyDown={event => { if (event.key === 'Escape') menu(null); }}>
              <button onClick={() => action('attention', session)}>{session.attention ? t("取消等我") : t("标为等我")}</button>
              <button onClick={() => action('rename', session)}>{t("重命名")}</button>
              <button onClick={() => action('import', session)} disabled={terminal?.running}>{t("关联原生 ID")}</button>
              {terminal && <button onClick={() => action('output', session)}>{t("查看终端输出")}</button>}
              {session.delivery && <button onClick={() => action('delivery', session)}>{t('查看交付文件')}</button>}
              {session.nativeId && agents.find(agent => agent.id === session.agent)?.resumeInNewWorktree !== false &&
                <button onClick={() => action('resume-worktree', session)} disabled={terminal?.running || !projectAvailable}>{t('在新 worktree 中续接')}</button>}
              {session.nativeId && agents.some(agent => agent.id === session.agent && agent.yolo) &&
                <button onClick={() => action('resume-yolo', session)} disabled={terminal?.running || !projectAvailable}>{t("使用 YOLO 续接")}</button>}
              <button onClick={() => action('handoff', session)} disabled={terminal?.running || !projectAvailable}>{t("交接给另一位 Agent")}</button>
              <button className="danger-text" onClick={() => action('remove', session)} disabled={terminal?.running}>{t("移除会话索引")}</button>
            </div>}
          </div>
        </div>;
      })}
    </div> : <div className="empty-sessions">
      <span><Clock3 size={21} /></span><div><strong>{t("还没有会话")}</strong><p>{t("启动新会话，或从原生历史接着做。")}</p></div>
    </div>}
  </section>;
}

function ProjectHome({ project, agents, sessions, terminals, launch, shell, edit, reveal, ...sessionProps }) {
  return <div className="content project-home">
    <header className="project-header">
      <div className="eyebrow"><Folder size={14} /> {t("本地项目")} {project.kind && <><ChevronRight size={12} /> {t(project.kind)}</>}</div>
      <div className="project-title"><h1>{project.name}</h1>{project.version && <span className="version-tag">{project.version}</span>}
        <IconButton label={t("项目设置")} onClick={edit}><Settings2 size={18} /></IconButton></div>
      <button type="button" className="path-button" disabled={!project.available} onClick={reveal} title={project.path}>
        <FolderOpen size={15} /><span className="truncate">{project.path}</span><ArrowUpRight size={13} />
      </button>
      {project.description && <p>{project.description}</p>}
      {!project.available && <div className="path-alert"><CircleAlert size={17} />{t("项目文件夹不可用。")}<button className="text-button" onClick={edit}>{t("重新选择文件夹")}</button></div>}
    </header>
    <section className="launch-surface">
      <div className="launch-top">
        <div className="launch-title"><span className="mini-terminal"><Terminal size={19} /></span><div><h2>{t("开始工作")}</h2><p>{t("选一个 Agent，或直接打开本地终端。")}</p></div></div>
        <button className="button primary" onClick={() => launch()} disabled={!project.available}><Plus size={16} /> {t("启动会话")} <kbd>{mac ? '⌘K' : 'Ctrl+K'}</kbd></button>
      </div>
      <div className="launch-options">
        {agents.map(agent => <button type="button" key={agent.id} disabled={!project.available} onClick={() => launch(agent.id)}>
          <span className={`quick-icon ${agent.id}`}><Glyph name={agent.id} size={19} /></span>
          <span className="option-copy"><strong>{agent.label}</strong><small>{agent.available ? t("已检测到") : t("未检测到")}</small></span>
          <ArrowUpRight size={14} className="option-arrow" />
        </button>)}
        <button type="button" disabled={!project.available} onClick={shell} aria-label={t("打开终端")}>
          <span className="quick-icon shell"><Glyph name="shell" size={17} /></span>
          <span className="option-copy"><strong>{t("本地终端")}</strong><small>{t("打开 Shell")}</small></span>
          <ArrowUpRight size={14} className="option-arrow" />
        </button>
      </div>
    </section>
    <Sessions sessions={sessions} terminals={terminals} agents={agents} projectAvailable={project.available} {...sessionProps} />
  </div>;
}

function Inspector({ project, fill, notes, mode, setMode, scope, changeScope, attention, attentionSound, toggleAttentionSound, addNote, editNote, preview, open, close }) {
  const list = notes[scope] ?? [];
  return <aside className="inspector" aria-label={t("工作台侧栏")}>
    <div className="inspector-tabs">
      <button className={mode === 'context' ? 'selected' : ''} onClick={() => setMode('context')}><BookOpen size={15} /> {t("上下文")}</button>
      <button className={mode === 'queue' ? 'selected' : ''} onClick={() => setMode('queue')}><Bell size={15} /> {t("关注")} {attention.length > 0 && <span>{attention.length}</span>}</button>
      <button className={mode === 'messages' ? 'selected' : ''} onClick={() => setMode('messages')}><MessageSquare size={15} /> {t('消息')}</button>
      <IconButton label={t("关闭侧栏")} className="narrow-close" onClick={close}><X size={17} /></IconButton>
    </div>
    {mode === 'messages' ? <Messages key={project?.id} project={project} fill={fill}/> :
    mode === 'context' ? <div className="inspector-body inspector-context">
      {project && <div className="context-block">
        <div className="panel-title"><span className="panel-icon"><GitBranch size={15} /></span><h3>{t("项目上下文")}</h3></div>
        <p>{t("可为 Agent 选入关联项目和共享记忆。")}</p>
        <button className="button secondary full" onClick={preview}>{t("预览上下文")} <ArrowUpRight size={15} /></button>
      </div>}
      <div className="memory-block">
        <div className="panel-title"><span className="panel-icon"><BookOpen size={15} /></span><h3>{t("共享记忆")}</h3><IconButton label={t("添加记忆")} onClick={addNote}><Plus size={17} /></IconButton></div>
        <div className="scope-switch" aria-label={t("记忆范围")}>
          {project && <button type="button" aria-pressed={scope === 'project'} onClick={() => changeScope('project')}>{t("项目")}</button>}
          <button type="button" aria-pressed={scope === 'global'} onClick={() => changeScope('global')}>{t("全局")}</button>
        </div>
        {list.length ? <ScrollArea label={t('共享记忆')}><div className="note-list">{list.map(note => <button type="button" key={note.id} onClick={() => editNote(note)}>
          <span className="note-name"><strong className="truncate">{note.title}</strong>{note.pinned && <Pin size={13} aria-label={t("已固定")} />}</span>
          <small>{note.body}</small>
        </button>)}</div></ScrollArea> : <div className="empty-memory"><p>{scope === 'project' ? t("还没有项目记忆") : t("还没有全局记忆")}</p><small>{t("记下以后还会用到的规则或决定。")}</small></div>}
      </div>
    </div> : <div className="inspector-body">
      <div className="panel-title">
        <span className="panel-icon"><Bell size={15} /></span><h3>{t("需要你关注")}</h3>
        <IconButton label={t("关注提示音")} aria-pressed={attentionSound} disabled={!api} onClick={toggleAttentionSound}>
          {attentionSound ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </IconButton>
      </div>
      {attention.length ? <div className="attention-list">{attention.map(item => <button type="button" key={item.id} onClick={() => open(item)}>
        <i className="status-dot orange" /><span><strong className="truncate">{item.title}</strong><small>{item.projectName} · {t(item.reason)}</small></span><ArrowRight size={15} />
      </button>)}</div> : <div className="empty-memory"><p>{t("目前没有待处理会话")}</p><small>{t("支持的 Agent 会自动报告审批、回复和本轮完成等动态。你也可以手动标为等我。")}</small></div>}
    </div>}
  </aside>;
}

function AgentsDialog({ agents, close, refresh, help, install, installations, activeInstall, checkingInstall, open }) {
  const [busy, setBusy] = useState(false);
  return <Modal className="agents-modal" title={t("本机 Agent")} subtitle={t("启动时使用本机 CLI 和已有登录。")} close={close}>
    <ScrollArea className="agents-scroll" label={t("本机 Agent 列表")}>
      <div className="agents-status">{agents.map(agent => {
        const failure = agent.probeFailures?.at(-1);
        const installation = installations.findLast(item => item.installation.agent === agent.id);
        const active = installation && installation.id === activeInstall?.id;
        return <div key={agent.id}>
          <span className={`quick-icon ${agent.id}`}><Glyph name={agent.id} size={18} /></span>
          <div className="agent-status-text">
            <strong>{agent.label}</strong>
            <small>{agent.version || (failure ? t(failure.message, failure.value) : t(agent.problem || "未检测到", agent.command))}</small>
            {failure && <details className="agent-probe-details">
              <summary>{t("查看检测详情")}</summary>
              <code>{agent.path}</code>
              <ol>{agent.probeFailures.map(({ message, value, output }, index) => <li key={index}>
                {t(message, value)}{output && <pre>{output}</pre>}
              </li>)}</ol>
            </details>}
          </div>
          <div className="agent-install-actions">
            <button type="button" className="text-button" onClick={() => help(agent.id)}>{t("安装说明")} <ArrowUpRight size={14} /></button>
            {installation && !active && <button type="button" className="text-button" onClick={() => open(installation)}>{t("安装日志")}</button>}
            <button type="button" className="button secondary" disabled={Boolean(checkingInstall) || Boolean(activeInstall) && !active}
              onClick={() => active ? open(installation) : install(agent.id)}>{t(checkingInstall === agent.id ? "正在检测…" : active ? "查看安装终端" : "安装")}</button>
          </div>
        </div>;
      })}</div>
    </ScrollArea>
    <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await refresh(); } finally { setBusy(false); }
    }}><RefreshCw size={15} />{busy ? t("正在检测…") : t("重新检测")}</button></div>
  </Modal>;
}

function App({ initialSettings }) {
  const [settings, setSettings] = useState(initialSettings);
  const [systemDark, setSystemDark] = useState(systemAppearance.matches);
  const [memoryVersion, refreshMemory] = useState(0);
  const [memoryService, setMemoryService] = useState(null);
  const [configuredClients, setConfiguredClients] = useState(null);
  const [mcpBusy, setMcpBusy] = useState(false);
  const [setupRetry, setSetupRetry] = useState(false);
  const [data, setData] = useState(empty);
  const [ready, setReady] = useState(false);
  const [painted, setPainted] = useState(false);
  const [homeProjectId, setHomeProjectId] = useState(() => initialValue('flyade.project'));
  const [terminalView, setTerminalView] = useState(() => ({ id: initialValue('flyade.terminal'), split: null, shown: true }));
  const { id: terminalId, split, output, shown: terminalShown } = terminalView;
  const [panel, showPanel] = useState(false);
  const [mode, setMode] = useState('context');
  const [requestedScope, changeScope] = useState('project');
  const [memory, setMemory] = useState({ projectId: null, project: [], global: [] });
  const [contextResult, setContextResult] = useState(null);
  const [contextSelections, setContextSelections] = useState({});
  const [modal, setModal] = useState(null);
  const [checkingInstall, setCheckingInstall] = useState(null);
  const [installProblems, setInstallProblems] = useState(null);
  const [menu, setMenu] = useState(null);
  const showNotice = useToast();
  const fillTerminal = useRef(null);
  useEffect(() => api.onMessage(({ projectId, text }) => saveMessage(projectId, { text }, showNotice)), [showNotice]);
  const [filesScope, setFilesScope] = useState(() => initialValue('flyade.files-open') ? 'project' : null);
  const [fileReveal, setFileReveal] = useState(null);
  const [workspaceKey, setWorkspaceKey] = useState(0);
  const [drafts, setDrafts] = useState({});
  const appearance = settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : settings.theme;
  const terminalAppearance = settings.terminalTheme === 'system' ? (systemDark ? 'dark' : 'light') : settings.terminalTheme;

  useEffect(() => {
    const update = () => setSystemDark(systemAppearance.matches);
    systemAppearance.addEventListener('change', update);
    update();
    return () => systemAppearance.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = appearance;
    document.documentElement.dataset.terminalTheme = terminalAppearance;
  }, [appearance, terminalAppearance]);

  async function saveSettings(changes) {
    const saved = await api.updateSettings(changes);
    if (saved.language !== settings.language) await setLanguage(saved.language);
    setSettings(saved);
  }

  function run(work) {
    return Promise.resolve().then(work).catch(error => showNotice(error.message, true));
  }

  useEffect(() => {
    if (!ready) return;
    let afterPaint;
    const beforePaint = requestAnimationFrame(() => {
      afterPaint = requestAnimationFrame(() => {
        api?.workbenchReady();
        setPainted(true);
      });
    });
    return () => {
      cancelAnimationFrame(beforePaint);
      if (afterPaint !== undefined) cancelAnimationFrame(afterPaint);
    };
  }, [ready]);

  useEffect(() => {
    if (!painted || !api?.memory) return;
    let active = true;
    let received = false;
    let revision = 0;
    function update(status) {
      const request = ++revision;
      setMemoryService(status);
      api.memory.configuredClients().then(clients => {
        if (active && request === revision) setConfiguredClients(clients);
      }).catch(() => {});
    }
    const unsubscribe = api.memory.onServiceChanged(status => { received = true; update(status); });
    api.memory.serviceStatus().then(status => { if (active && !received) update(status); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, [painted, settings.language]);

  async function changeMemoryService(setup = false) {
    if (mcpBusy) return;
    setMcpBusy(true);
    try {
      if (setup) {
        const result = await api.memory.quickSetup();
        if (result.outcome !== 'success') throw new Error(memoryError(result.error_code));
        const errors = result.data.filter(row => row.error_code);
        const connected = result.data.filter(row => row.connected).map(row => agents.find(agent => agent.id === row.client)?.label ?? row.client);
        setSetupRetry(Boolean(errors.length));
        const messages = errors.map(row => `${agents.find(agent => agent.id === row.client)?.label ?? row.client} · ${memoryError(row.error_code)}`);
        if (connected.length) messages.unshift(t('已连接 {0}。请打开新的 Agent 会话。', connected.join('、')));
        showNotice(messages.join('\n'), Boolean(errors.length));
      } else {
        const status = await (memoryService.running ? api.memory.stopService() : api.memory.startService());
        if (status.error_code) throw new Error(memoryError(status.error_code));
      }
    } catch (error) {
      showNotice(error.message, true);
    } finally {
      setMcpBusy(false);
    }
  }

  useEffect(() => {
    if (!api) { setReady(true); return; }
    let latest = false;
    let mounted = true;
    const unsubscribe = api.onWorkspace(value => { latest = true; setData(value); });
    api.workspace().then(value => {
      if (!mounted) return;
      if (!latest) setData(value);
      setReady(true);
    }).catch(error => {
      if (!mounted) return;
      showNotice(error.message, true);
      setReady(true);
    });
    return () => { mounted = false; unsubscribe(); };
  }, []);

  const agents = data.agents.length ? data.agents : agentDefaults;
  const canQuickSetup = configuredClients && (setupRetry || agents.some(agent => agent.available && memoryAgentIds.includes(agent.id) && !configuredClients.includes(agent.id)));
  const mcpLabel = t(memoryService?.running ? 'MCP 运行中' : memoryService ? 'MCP 已停止' : 'MCP 正在读取');
  const installations = data.terminals.filter(item => item.installation);
  const activeInstall = installations.find(item => ['running', 'checking'].includes(item.installation.status));
  const terminals = data.terminals.filter(item => (item.installation && (item.id === terminalId || split?.includes(item.id)))
    || (item.running ? !item.stopping : output?.id === item.id && output.startedAt === item.startedAt));
  const running = terminals.filter(item => item.running && !item.stopping);
  const requestedTerminal = data.terminals.find(item => item.id === terminalId);
  const closingSelection = requestedTerminal && !terminals.includes(requestedTerminal);
  const splitTerminal = split && terminals.find(item => item.id !== terminalId && split.includes(item.id));
  const fallbackTerminal = closingSelection && terminalShown
    ? splitTerminal ?? running.find(item => item.projectId === requestedTerminal.projectId) ?? running[0]
    : null;
  const currentTerminal = closingSelection ? fallbackTerminal : requestedTerminal;
  const selectedTerminal = terminalShown ? currentTerminal : null;
  const secondary = terminalShown && !closingSelection ? splitTerminal : null;
  const homeProject = data.projects.find(item => item.id === homeProjectId);
  const project = selectedTerminal && !selectedTerminal.installation
    ? data.projects.find(item => item.id === selectedTerminal.projectId)
    : homeProject;
  const activeId = project?.id;
  const contextSelection = contextSelections[activeId] ?? emptyContextSelection;
  const context = contextResult?.modal === modal && contextResult.projectId === activeId && contextResult.selection === contextSelection
    && contextResult.language === settings.language && contextResult.memoryVersion === memoryVersion ? contextResult.value : null;
  const worktreeRequired = Boolean(project && data.terminals.some(item => item.running && (item.projectId === activeId || (!item.installation && item.cwd === project.path))));
  const primaryDraft = selectedTerminal?.draftPending ? selectedTerminal.id : null;
  const secondaryDraft = secondary?.draftPending ? secondary.id : null;
  const scope = project ? requestedScope : 'global';
  const notes = { global: memory.global, project: memory.projectId === activeId ? memory.project : [] };
  const sessions = data.sessions.filter(item => item.projectId === activeId);
  const attention = data.sessions.flatMap(session => {
    const terminal = data.terminals.find(item => item.id === session.id);
    const reason = alertLabels[session.alert?.reason]
      ?? (exitedAbnormally(session, terminal) ? '退出异常' : session.attention ? '等我处理' : null);
    return reason ? [{ ...session, terminal, reason, projectName: data.projects.find(item => item.id === session.projectId)?.name }] : [];
  }).sort((a, b) => (b.alert?.sequence ?? 0) - (a.alert?.sequence ?? 0));
  const captureTerminalId = !modal && currentTerminal?.running && !currentTerminal.stopping ? currentTerminal.id : null;

  useEffect(() => {
    if (api) void api.captureTarget(captureTerminalId).catch(() => {});
  }, [captureTerminalId]);

  useEffect(() => api?.onCaptureResult(result => {
    if (result.error) showNotice(result.error, true);
    else if (!result.terminalId) showNotice(t('截图已保存至 {0}', result.path));
  }), []);

  useEffect(() => api?.onMemoryChanged(() => refreshMemory(value => value + 1)), []);

  useEffect(() => {
    if (closingSelection && terminalShown) {
      if (selectedTerminal) showTerminal(selectedTerminal);
      else hideTerminal();
    }
    if (split && (closingSelection || !currentTerminal || !splitTerminal)) setTerminalView(view => ({
      ...view, split: null, output: view.output?.id === view.id ? view.output : null,
    }));
  }, [closingSelection, currentTerminal, selectedTerminal, split, splitTerminal, terminalShown]);

  useEffect(() => {
    let current = true;
    const ids = [primaryDraft, secondaryDraft].filter(Boolean);
    Promise.all(ids.map(async id => [id, await api.terminalDraft(id)]))
      .then(items => { if (current) setDrafts(Object.fromEntries(items)); })
      .catch(error => { if (current) showNotice(error.message, true); });
    return () => { current = false; };
  }, [primaryDraft, secondaryDraft]);

  useEffect(() => {
    if (!painted || !api) return;
    let current = true;
    api.notes(activeId).then(value => { if (current) setMemory({ ...value, projectId: activeId }); })
      .catch(error => { if (current) showNotice(error.message, true); });
    return () => { current = false; };
  }, [activeId, painted, memoryVersion]);

  useEffect(() => {
    if (!modal || !['launch', 'handoff', 'preview'].includes(modal.kind) || !activeId) return;
    let current = true;
    api.context(activeId, contextSelection).then(value => {
      if (current) setContextResult({ value, modal, projectId: activeId, selection: contextSelection, language: settings.language, memoryVersion });
    })
      .catch(error => { if (current) showNotice(error.message, true); });
    return () => { current = false; };
  }, [modal, activeId, contextSelection, settings.language, memoryVersion]);

  function toggleContextItem(key, id) {
    setContextSelections(previous => {
      const selection = previous[activeId] ?? emptyContextSelection;
      const ids = selection[key];
      return { ...previous, [activeId]: { ...selection, [key]: ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id] } };
    });
  }

  function closeModal() { setModal(null); }

  function hideTerminal() {
    setFileReveal(null);
    setWorkspaceKey(value => value + 1);
    setTerminalView(view => ({ ...view, shown: false, output: null }));
    storeSelection('flyade.terminal', null);
  }

  function chooseProject(id) {
    setHomeProjectId(id);
    storeSelection('flyade.project', id);
    hideTerminal();
    setMenu(null);
    changeScope('project');
  }

  function openFolder() {
    return run(async () => {
      const path = await api.chooseProject();
      if (path) chooseProject((await api.openProject(path)).id);
    });
  }

  function showTerminal(item) {
    if (!item) return;
    setFileReveal(null);
    setWorkspaceKey(value => value + 1);
    if (!item.installation && item.projectId !== activeId) {
      changeScope('project');
    }
    setTerminalView(view => {
      const previousSplit = view.shown || view.split?.includes(item.id) ? view.split : null;
      const panes = previousSplit && !previousSplit.includes(item.id)
        ? previousSplit.map(id => id === view.id ? item.id : id)
        : previousSplit;
      const retainedOutput = item.running === false && item.agent !== 'shell'
        ? { id: item.id, startedAt: item.startedAt }
        : panes?.includes(view.output?.id) ? view.output : null;
      return { id: item.id, split: panes, output: retainedOutput, shown: true };
    });
    storeSelection('flyade.terminal', item.id);
    setMenu(null);
  }

  function openInstallation(item) {
    closeModal();
    showTerminal(item);
  }

  async function installAgent(id) {
    if (checkingInstall) return;
    setCheckingInstall(id);
    try {
      await run(async () => {
        const { terminal, issues } = await api.installAgent(id);
        if (issues) setInstallProblems({ id, issues });
        else {
          setInstallProblems(null);
          openInstallation(terminal);
        }
      });
    } finally {
      setCheckingInstall(null);
    }
  }

  function toggleFiles(scope) {
    if (scope === 'project' && !project) return;
    const next = scope === filesScope ? null : scope;
    setFileReveal(null);
    setFilesScope(next);
    storeSelection('flyade.files-open', next === 'project' ? 'true' : null);
  }

  function revealDelivery(session, path) {
    return run(async () => {
      const target = await api.revealSessionFile({ id: session.id, path });
      if (target) {
        if (target.projectId !== activeId) chooseProject(target.projectId);
        setFileReveal(target);
        setFilesScope('project');
        storeSelection('flyade.files-open', 'true');
      }
      closeModal();
    });
  }

  function beginLaunch(preferred) {
    if (!project?.available) return;
    setModal({ kind: 'launch', preferred });
  }

  useEffect(() => {
    function shortcuts(event) {
      const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (modal || !primary || event.altKey || event.shiftKey) return;
      if (event.key === ',') {
        event.preventDefault();
        setModal({ kind: 'settings' });
      }
      if (event.key.toLowerCase() === 'k' && project) {
        event.preventDefault();
        beginLaunch();
      }
      if (event.key.toLowerCase() === 'e' && project) {
        event.preventDefault();
        toggleFiles('project');
      }
      if (event.key.toLowerCase() === 'o') {
        event.preventDefault();
        void openFolder();
      }
    }
    window.addEventListener('keydown', shortcuts, true);
    return () => window.removeEventListener('keydown', shortcuts, true);
  }, [project, modal, filesScope]);

  async function start(input) {
    const projectId = input.projectId ?? activeId;
    const selection = contextSelections[projectId] ?? emptyContextSelection;
    const includeContext = input.includeContext && input.prompt?.trim();
    const id = await api.start({ ...input, projectId, contextSelection: includeContext ? selection : undefined });
    if (includeContext && selection !== emptyContextSelection) {
      setContextSelections(previous => {
        if (previous[projectId] !== selection) return previous;
        const next = { ...previous };
        delete next[projectId];
        return next;
      });
    }
    showTerminal({ id, projectId });
    closeModal();
  }

  async function resumeHistory(input) {
    if (modal.session) {
      const { id, agent, projectId } = modal.session;
      await api.importSession({ id, agent, projectId, nativeId: input.nativeId });
      return start({ id, projectId, yolo: input.yolo, worktree: input.worktree });
    }
    const id = await api.resumeHistory({ agent: input.agent, nativeId: input.nativeId, yolo: input.yolo, worktree: input.worktree, projectId: activeId });
    showTerminal({ id, projectId: activeId });
    closeModal();
  }

  function chooseSession(session, terminal) {
    if (terminal?.running || (terminal && !session.nativeId)) {
      showTerminal(terminal);
    } else if (session.nativeId) {
      void run(() => start({ id: session.id, projectId: session.projectId }));
    } else {
      setModal({ kind: 'history', preferred: session.agent, session });
    }
  }

  function action(kind, session) {
    setMenu(null);
    if (kind === 'attention') {
      void run(() => api.editSession({ id: session.id, attention: !session.attention }));
    } else if (kind === 'output') {
      showTerminal(data.terminals.find(item => item.id === session.id));
    } else if (kind === 'resume-worktree') {
      void run(() => start({ id: session.id, projectId: session.projectId, worktree: true }));
    } else {
      setModal({ kind, session });
    }
  }

  function onAttention(item) {
    showPanel(false);
    if (item.alert) void run(() => api.readSessionAlert({ id: item.id, sequence: item.alert.sequence }));
    if (item.terminal && !item.terminal.stopping) {
      showTerminal(item.terminal);
      return;
    }
    if (item.projectId !== homeProjectId) chooseProject(item.projectId);
    else hideTerminal();
    setMenu(item.id);
    setTimeout(() => document.querySelector('.session-menu')?.scrollIntoView({ block: 'nearest' }), 40);
  }

  function labelFor(item) {
    if (item.installation) return t('安装 {0}', item.title);
    const saved = data.sessions.find(session => session.id === item.id)?.title;
    const number = item.agent === 'shell' && /^终端 (\d+)$/.exec(item.title);
    const title = number ? t('终端 {0}', number[1]) : item.title;
    return `${saved ?? title ?? t("终端")} · ${data.projects.find(project => project.id === item.projectId)?.name ?? t("项目")}`;
  }

  const launchModal = modal?.kind === 'launch' || modal?.kind === 'handoff';
  const variants = terminals.filter(item => item.running || item.id === selectedTerminal?.id || item.id === secondary?.id);
  const currentModal = modal?.kind;
  const deliverySession = currentModal === 'delivery' ? data.sessions.find(session => session.id === modal.session.id) : null;
  const contextOptions = (launchModal || currentModal === 'preview') ? {
    projects: data.projects.filter(item => item.id !== activeId && item.available),
    notes, selection: contextSelection, toggle: toggleContextItem,
  } : null;
  const fileLocation = fileLocations.get(filesScope);
  const worktreeFiles = fileReveal && fileReveal.projectId === activeId
    ? fileReveal.worktreeFiles : selectedTerminal?.worktreeFiles;
  const filesRoot = fileLocation ? { id: filesScope, name: t(fileLocation.rootLabel ?? fileLocation.label) }
    : worktreeFiles && project ? { ...worktreeFiles, name: t('{0} · Worktree', project.name) } : project;

  if (!api) return <div className="unsupported"><Logo /><h1>{t("请在 FlyADE 桌面应用中打开")}</h1><p>{t("本地项目、原生会话和终端由桌面应用提供。")}</p></div>;
  return <div className="app-frame" onClick={event => {
    if (menu && !event.target.closest('.session-actions') && !event.target.closest('.attention-list')) setMenu(null);
  }}>
    <header className="appbar">
      <div className="brand"><Logo /><strong>FlyADE</strong></div>
      <div className="breadcrumb"><span>{t("工作台")}</span>{project && <><ChevronRight size={13} /><strong className="truncate">{project.name}</strong></>}</div>
      <div className="top-actions">
        <ToolbarButton icon={Camera} label={t('截图')} onClick={() => run(() => api.captureDesktop({
          terminalId: captureTerminalId,
        }))} />
        <ToolbarButton icon={BookOpen} label={t('AI 记忆')} onClick={() => setModal({ kind: 'memory-center' })} />
        {canQuickSetup && <ToolbarButton icon={Zap} label={t('一键启用 AI 记忆')} className="memory-quick-setup" disabled={mcpBusy}
          title={t('启动 MCP 并为已检测到的 Agent 配置记忆工具和规则')} onClick={() => changeMemoryService(true)} />}
        <ToolbarButton icon={Route} label={localeTag().startsWith('zh') ? '供应商路由' : 'Provider routing'}
          onClick={() => setModal({ kind: 'providers' })} />
        <ToolbarButton icon={Settings2} label={t('设置')} onClick={() => setModal({ kind: 'settings' })} />
        <ToolbarButton icon={Bell} label={t("关注")} onClick={() => { setMode('queue'); showPanel(true); }}>
          {attention.length > 0 && <b>{attention.length}</b>}
        </ToolbarButton>
        <ToolbarButton icon={PanelRight} label={t("显示上下文")} className="inspector-toggle" aria-expanded={panel}
          onClick={() => { setMode('context'); showPanel(!panel); }} />
      </div>
    </header>
    <div className="app-body">
      <Sidebar projects={data.projects} active={homeProject?.id} agents={agents} running={running} currentTerminalId={currentTerminal?.id} add={() => setModal({ kind: 'project' })}
        change={chooseProject} showAgents={() => setModal({ kind: 'agents' })} open={showTerminal} labelFor={labelFor} />
      <main className="main-area">
        <FilesWorkbench project={filesRoot} open={Boolean(filesScope && filesRoot)} theme={appearance} onClose={() => toggleFiles(null)}
          terminalActive={!!selectedTerminal} workspaceKey={workspaceKey} reveal={filesScope === 'project' ? fileReveal : null}>
          {!ready ? <div className="loading">{t("正在打开 FlyADE…")}</div>
            : !selectedTerminal && <ScrollArea key={activeId ?? 'workspace'} className="home-scroll" label={t(project ? "项目首页" : "工作台首页")}>
              {project ? <ProjectHome project={project} agents={agents} sessions={sessions} terminals={data.terminals} launch={beginLaunch}
                shell={() => setModal({ kind: 'shell' })} edit={() => setModal({ kind: 'project', project })}
                reveal={() => run(() => api.revealProject(project.id))} select={chooseSession} menu={setMenu} activeMenu={menu}
                action={action} openHistory={() => setModal({ kind: 'history' })} />
                : <Onboarding add={() => setModal({ kind: 'project' })} openFolder={openFolder} projects={data.projects} change={chooseProject} showAgents={() => setModal({ kind: 'agents' })} />}
            </ScrollArea>}
          {ready && variants.length > 0 && <Suspense fallback={selectedTerminal && <div className="loading">{t("正在打开终端…")}</div>}><TerminalDeck terminal={selectedTerminal} other={secondary} variants={variants} theme={terminalAppearance}
            firstPaneId={split?.[0]} labelFor={labelFor} choose={showTerminal}
            setSplit={() => {
              const next = variants.find(item => item.id !== selectedTerminal.id);
              setTerminalView(view => secondary || !next
                ? { ...view, split: null, output: view.output?.id === view.id ? view.output : null }
                : { ...view, split: [selectedTerminal.id, next.id] });
            }}
            stop={item => run(() => api.stop(item.id))}
            fillTerminal={fillTerminal} draftFor={id => drafts[id]}
            onDraftApplied={id => run(() => api.draftApplied(id))}
            notice={showNotice}
            sessionFor={id => data.sessions.find(session => session.id === id)}
            sessionAction={action} /></Suspense>}
        </FilesWorkbench>
      </main>
      <div className={panel ? 'inspector-wrap panel-open' : 'inspector-wrap'}>
        <Inspector project={project} notes={notes} mode={mode} setMode={setMode} scope={scope} changeScope={changeScope}
          fill={selectedTerminal?.running && !selectedTerminal.stopping && !selectedTerminal.installation ? text => {
            if (fillTerminal.current?.(text)) showPanel(false);
            else showNotice(t('终端尚未就绪。'), true);
          } : null}
          attention={attention} attentionSound={settings.attentionSound} toggleAttentionSound={() => run(() => saveSettings({ attentionSound: !settings.attentionSound }))}
          addNote={() => setModal({ kind: 'note', scope })} editNote={note => setModal({ kind: 'note', scope, note })}
          preview={() => setModal({ kind: 'preview' })} open={onAttention} close={() => showPanel(false)} />
      </div>
    </div>
    <footer className="app-footer">
      <span className="footer-left">
        <button type="button" className="mcp-status" disabled={!memoryService || mcpBusy} aria-busy={mcpBusy}
          aria-label={`${mcpLabel} · ${t(memoryService?.running ? '停止 MCP' : '启动 MCP')}`}
          title={memoryService?.error_code ? memoryError(memoryService.error_code) : t(memoryService?.running ? '停止 MCP' : '启动 MCP')}
          onClick={() => changeMemoryService()}><Power size={12} className={memoryService?.running ? 'online' : ''} />{mcpLabel}</button>
        {project && <button type="button" className="footer-files" aria-pressed={filesScope === 'project'}
          title={t(mac ? '项目文件（⌘E）' : '项目文件（Ctrl+E）')}
          onClick={() => toggleFiles('project')}><FolderOpen size={13} />{t('项目文件')}</button>}
        {[...fileLocations].map(([id, location]) => {
          const Icon = systemFolderIcons[location.systemPath] ?? Folder;
          return <button key={id} type="button" className="footer-files" aria-pressed={filesScope === id}
            title={t(location.rootLabel ?? location.label)} onClick={() => toggleFiles(id)}><Icon size={13} />{t(location.label)}</button>;
        })}
      </span>
      <span className="footer-right">{running.length > 0 && <span><CircleDot size={13} /> {running.length} {t("个终端运行中")}</span>}<span><Command size={12} /> {t("O 添加项目")}</span></span>
    </footer>
    <ProviderPrompts />
    {currentModal === 'providers' && <CodexProviders close={closeModal} />}
    {currentModal === 'settings' && <Settings settings={settings} save={saveSettings} close={closeModal}
      openFolder={api.openCaptureFolder} clearFolder={api.clearCaptureFolder} suspendShortcut={api.suspendCaptureShortcut} />}
    {currentModal === 'memory-center' && <Suspense fallback={<Modal title={t('AI 记忆')} close={closeModal}><p>{t('正在读取…')}</p></Modal>}>
      <MemoryCenter project={project} projects={data.projects} close={closeModal} language={settings.language}
        service={memoryService} setService={setMemoryService}
        onChange={() => refreshMemory(value => value + 1)} />
    </Suspense>}
    {currentModal === 'project' && <ProjectDialog project={modal.project} chosen={api.chooseProject} close={closeModal}
      remove={() => setModal({ kind: 'remove-project', project: modal.project })} save={async input => {
      const saved = await api.saveProject(input);
      chooseProject(saved.id);
      closeModal();
    }} />}
    {currentModal === 'remove-project' && <SimpleDialog title={t('移除项目')} action={t('确认移除')} close={closeModal} danger
      subtitle={t('从工作台移除「{0}」。本地文件、记忆和会话索引会保留，重新添加同一文件夹即可恢复。', modal.project.name)}
      save={async () => {
        await api.removeProject(modal.project.id);
        if (homeProjectId === modal.project.id) chooseProject(null);
        closeModal();
      }} />}
    {launchModal && project && <LaunchDialog key={project.path} project={project} agents={agents} initialAgent={modal.preferred ?? (modal.session && agents.find(agent => agent.available && agent.id !== modal.session.agent)?.id)}
      handoff={modal.session} context={context} contextOptions={contextOptions} close={closeModal} start={start} help={id => run(() => api.agentHelp(id))}
      install={installAgent} activeInstall={activeInstall} checkingInstall={checkingInstall} openInstallation={openInstallation} worktreeRequired={worktreeRequired} loadBranches={api.worktreeBranches} />}
    {currentModal === 'shell' && project && <SimpleDialog title={t('打开终端')} subtitle={project.name} action={t('启动终端')} close={closeModal}
      save={data => start({ agent: 'shell', worktree: data.has('worktree') })}>
      <WorktreeOption />
    </SimpleDialog>}
    {currentModal === 'agents' && <AgentsDialog agents={agents} close={closeModal} refresh={() => run(api.refreshAgents)}
      help={id => run(() => api.agentHelp(id))} install={installAgent} installations={installations} activeInstall={activeInstall}
      checkingInstall={checkingInstall} open={openInstallation} />}
    {currentModal === 'note' && <NoteDialog key={modal.note?.id ?? modal.scope} scope={modal.scope} project={project} note={modal.note}
      close={closeModal} save={async input => {
        await api.saveNote(input);
        setMemory({ ...await api.notes(activeId), projectId: activeId });
        closeModal();
        showNotice(t("已保存共享记忆。"));
      }} remove={modal.note ? () => setModal({ kind: 'remove-note', note: modal.note }) : undefined} />}
    {currentModal === 'remove-note' && <SimpleDialog title={t("删除共享记忆")} subtitle={t("「{0}」将从之后生成的上下文中移除。", modal.note.title)}
      action={t("删除记忆")} danger close={closeModal} save={async () => {
        await api.removeNote(modal.note.id);
        setMemory({ ...await api.notes(activeId), projectId: activeId });
        closeModal();
        showNotice(t("已删除共享记忆。"));
      }} /> }
    {currentModal === 'preview' && project && <PreviewDialog project={project} context={context} contextOptions={contextOptions} close={closeModal} copy={api.copy} />}
    {deliverySession?.delivery && <SessionFilesDialog session={deliverySession} close={closeModal}
      reveal={path => revealDelivery(deliverySession, path)} />}
    {currentModal === 'import' && <ImportDialog agents={agents} session={modal.session} close={closeModal} save={async input => {
      await api.importSession({ ...input, projectId: modal.session?.projectId ?? activeId });
      closeModal();
      showNotice(t("原生会话已关联。"));
    }} />}
    {currentModal === 'history' && project && <HistoryDialog project={project} agents={agents} initialAgent={modal.preferred} sessions={sessions} sessionId={modal.session?.id}
      api={api} resume={resumeHistory} manual={() => setModal({ kind: 'import', session: modal.session })} close={closeModal} />}
    {currentModal === 'resume-yolo' && <SimpleDialog title={t("使用 YOLO 续接")} subtitle={t("仅本次生效。该 Agent 会减少或跳过工具与命令确认。")}
      action={t("使用 YOLO 续接")} close={closeModal} save={data => start({ id: modal.session.id, projectId: modal.session.projectId, yolo: true, worktree: data.has('worktree') })}>
      {agents.find(agent => agent.id === modal.session.agent)?.resumeInNewWorktree !== false && <WorktreeOption label={t('在新 worktree 中续接')} />}
    </SimpleDialog>}
    {currentModal === 'rename' && <SimpleDialog title={t("重命名会话")} action={t("保存名称")} session={modal.session} close={closeModal}
      save={async form => { await api.editSession({ id: modal.session.id, title: form.get('title') }); closeModal(); }} />}
    {currentModal === 'remove' && <SimpleDialog title={t("移除会话索引")} subtitle={t("原生会话仍保存在 Agent 自己的历史记录里。")} action={t("移除索引")} danger close={closeModal}
      save={async () => { await api.removeSession(modal.session.id); closeModal(); }} />}
    {installProblems && <InstallEnvironmentDialog agent={agents.find(item => item.id === installProblems.id)?.label}
      issues={installProblems.issues} busy={Boolean(checkingInstall)} close={() => setInstallProblems(null)}
      retry={() => installAgent(installProblems.id)} download={() => run(() => api.downloadFlyEnv())} />}
  </div>;
}

async function bootRenderer() {
  let settings = defaultPreferences;
  let error;
  try { if (api) settings = await api.settings(); }
  catch (failure) { error = failure.message; }
  await setLanguage(settings.language);
  document.documentElement.dataset.theme = resolveTheme(settings.theme);
  document.documentElement.dataset.terminalTheme = resolveTheme(settings.terminalTheme);
  createRoot(document.getElementById('root')).render(<ToastProvider initialError={error}><App initialSettings={settings} /></ToastProvider>);
}

void bootRenderer();
