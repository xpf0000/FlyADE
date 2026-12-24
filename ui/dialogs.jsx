import { t } from './i18n.mjs';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Check, ChevronDown, ChevronRight, Copy, File, Folder, FolderOpen, Pin, Terminal, X, Zap } from 'lucide-react';
import { useModalToastHost } from './toast.jsx';
import ScrollArea from './scroll-area.jsx';
import WorktreeBranchPicker from './worktree-branches.jsx';

export function Modal({ title, subtitle, children, close, className = '' }) {
  const dialog = useRef(null);
  const titleId = useId();
  useModalToastHost(dialog);
  return <dialog ref={dialog} className={`modal ${className}`} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal-inner">
      <header className="modal-header">
        <div><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <button type="button" className="icon-button" onClick={close} aria-label={t("关闭")}><X size={19} /></button>
      </header>
      {children}
    </div>
  </dialog>;
}

function Form({ children, submit, close, label, disabled, danger, remove, removeLabel = t('删除记忆'), scrollLabel }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function onSubmit(event) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try { await submit(form); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  const fields = <>{children}{error && <p className="form-error" role="alert">{error}</p>}</>;
  return <form className={scrollLabel ? 'modal-form scroll-form' : 'modal-form'} onSubmit={onSubmit}>
    {scrollLabel ? <ScrollArea className="launch-scroll" label={scrollLabel}><div className="modal-form-fields">{fields}</div></ScrollArea> : fields}
    <div className="modal-actions">
      {remove && <button type="button" className="text-button danger-text" disabled={busy} onClick={remove}>{removeLabel}</button>}
      <button type="button" className="button quiet" onClick={close}>{t("取消")}</button>
      <button type="submit" className={danger ? 'button danger' : 'button primary'} disabled={busy || disabled}>{busy ? t("处理中…") : label}</button>
    </div>
  </form>;
}

export function ProjectDialog({ project, close, chosen, save, remove }) {
  const [path, setPath] = useState(project?.path ?? '');
  const [error, setError] = useState('');
  return <Modal title={project ? t("项目设置") : t("添加项目")} subtitle={project ? null : t("选择一个本地文件夹，FlyADE 会记住它的位置。")} close={close}>
    <Form close={close} label={project ? t("保存项目") : t("添加到工作台")} disabled={!path.trim()}
      remove={project && remove} removeLabel={t('移除项目')} submit={data => save({
      id: project?.id, path, name: data.get('name'), description: data.get('description'),
      version: data.get('version'), kind: data.get('kind'),
    })}>
      <label>{t("项目路径")}<div className="input-row"><input aria-label={t("项目路径")} value={path} onChange={event => setPath(event.target.value)}
        placeholder="/Users/…/my-project" required autoFocus spellCheck="false" />
        <button type="button" className="button secondary" onClick={async () => {
          try { const value = await chosen(); if (value) setPath(value); }
          catch (error) { setError(error.message); }
        }}><FolderOpen size={16} /> {t("选择文件夹")}</button></div></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <label>{t("项目名称")}<input name="name" defaultValue={project?.name} placeholder={t("默认使用文件夹名称")} maxLength={70} /></label>
      <label>{t("项目说明")} <small>{t("可选")}</small><textarea name="description" defaultValue={project?.description} placeholder={t("项目负责什么，哪些约定值得 Agent 先知道？")} rows={3} maxLength={2400} /></label>
      <div className="form-grid">
        <label>{t("类型")} <small>{t("可选")}</small><select name="kind" defaultValue={project?.kind ?? ''}>
          {['', '业务系统', '框架', '后端服务', '小程序', '工具', '其他'].map(kind => <option key={kind} value={kind}>{t(kind || "选择类型")}</option>)}</select></label>
        <label>{t("版本")} <small>{t("可选")}</small><input name="version" defaultValue={project?.version} placeholder={t("例如 V2")} maxLength={30} /></label>
      </div>
    </Form>
  </Modal>;
}

export function InstallEnvironmentDialog({ agent, issues, busy, close, retry, download }) {
  return <Modal title={t("{0} 安装环境未就绪", agent)} close={close}>
    <ul className="install-environment-issues">
      {issues.map(({ message, args }) => <li key={[message, ...args].join('|')}>{t(message, ...args)}</li>)}
    </ul>
    <p className="install-environment-help">{t("可安装 FlyEnv 来管理开发工具。配置好环境后，回到这里重新检测。")}</p>
    <div className="modal-actions">
      <button type="button" className="button secondary" onClick={download}>{t("下载 FlyEnv")} <ArrowUpRight size={14} /></button>
      <button type="button" className="button primary" disabled={busy} onClick={retry}>{t(busy ? "正在检测…" : "重新检测并安装")}</button>
    </div>
  </Modal>;
}

export function WorktreeOption({ required, change, label = t('新建 Git worktree') }) {
  const [selected, setSelected] = useState(false);
  return <div className="launch-mode">
    <label className="check-label"><input name="worktree" type="checkbox" checked={required || selected} disabled={required}
      onChange={event => { setSelected(event.target.checked); change?.(event.target.checked); }} />{label}</label>
    <span>{t(required ? '项目已有终端运行，新终端会使用独立的 Git worktree。' : '从已提交的代码创建独立分支和工作目录。')}</span>
  </div>;
}

function ContextPreview({ context, options }) {
  const { projects, notes, selection, toggle } = options;
  const groups = [
    { key: 'relatedProjectIds', label: '关联项目', items: projects.map(({ id, name, path }) => ({ id, title: name, path })) },
    { key: 'projectMemoryIds', label: '项目记忆', items: notes.project },
    { key: 'globalMemoryIds', label: '全局记忆', items: notes.global },
  ];
  return <div className="context-content">
    {groups.filter(group => group.items.length).map(({ key, label, items }) => <fieldset className="context-choices" key={key}>
      <legend>{t(label)}</legend>
      <div className="context-choice-items">
        {items.map(item => <label className="check-label" key={item.id}>
          <input type="checkbox" checked={selection[key].includes(item.id)} onChange={() => toggle(key, item.id)} />
          <span>{item.title}{item.path && <small>{item.path}</small>}</span>
        </label>)}
      </div>
    </fieldset>)}
    <pre className="context-preview" aria-busy={!context}>{context?.text ?? t("正在读取项目上下文…")}</pre>
    {!!context?.omittedNotes.length && <p className="context-skipped" role="status">{t("超出上下文长度的记忆已跳过（{0}）。", context.omittedNotes.join('、'))}</p>}
  </div>;
}

export function LaunchDialog({ project, agents, initialAgent, handoff, context, contextOptions, close, start, help, install, activeInstall, checkingInstall, openInstallation, worktreeRequired, loadBranches }) {
  const choices = agents.filter(agent => agent.id !== handoff?.agent);
  const [agentId, setAgent] = useState(initialAgent ?? choices.find(agent => agent.available)?.id ?? choices[0]?.id);
  const initial = handoff ? t("继续下面的工作。先检查交接里提到的文件和当前状态，再决定下一步。\n\n") : '';
  const [prompt, setPrompt] = useState(initial);
  const [outcome, setOutcome] = useState('');
  const [next, setNext] = useState('');
  const [includeContext, setIncludeContext] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [yolo, setYolo] = useState(false);
  const [worktreeSelected, setWorktreeSelected] = useState(false);
  const [branchOptions, setBranchOptions] = useState(null);
  const [providers, setProviders] = useState([]);
  useEffect(() => {
    if (agentId !== 'codex') return;
    let active = true;
    window.flyade.providers.get().then(({ enabled, rows }) => {
      if (active && enabled) setProviders(rows);
    }).catch(() => {}); // The launch handler can still prompt or report a configuration error.
    return () => { active = false; setProviders([]); };
  }, [agentId]);
  const useWorktree = worktreeRequired || worktreeSelected;
  useEffect(() => {
    if (!useWorktree) {
      setBranchOptions(null);
      return;
    }
    let active = true;
    loadBranches(project.id).then(result => {
      if (active) setBranchOptions(result);
    }, error => {
      if (active) setBranchOptions({ error: error.message });
    });
    return () => { active = false; };
  }, [loadBranches, project.id, useWorktree]);
  const selected = choices.find(agent => agent.id === agentId);
  const selectedInstall = activeInstall?.installation.agent === agentId;
  const hasPrompt = !!handoff || !!prompt.trim();
  const usesDraft = hasPrompt && selected?.initialPrompt === 'draft';
  return <Modal className="launch-modal" title={handoff ? t("交接给另一位 Agent") : t("启动 Agent")} subtitle={project.name} close={close}>
    <Form label={usesDraft ? t("启动并准备草稿") : hasPrompt ? t("启动并发送") : t("启动会话")} close={close} scrollLabel={t("会话启动选项")}
      disabled={!selected?.available || (handoff && (!outcome.trim() || !next.trim())) || (useWorktree && !branchOptions?.branches)}
      submit={data => start({
        agent: agentId, title: data.get('title'), includeContext, yolo: yolo && !!selected?.yolo, worktree: useWorktree,
        providerId: data.get('providerId') || undefined,
        worktreeBaseRef: useWorktree ? data.get('worktreeBaseRef') || undefined : undefined,
        prompt: handoff
          ? t("{0}\n\n上一会话：{1}\n已完成和相关文件：{2}\n下一步和注意事项：{3}", prompt.trim(), handoff.title, outcome.trim(), next.trim())
          : prompt,
      })}>
      <fieldset className="agent-options"><legend>{t("选择 Agent")}</legend>
        {choices.map(agent => <label key={agent.id} className={agentId === agent.id ? 'agent-option checked' : 'agent-option'}>
          <input type="radio" name="agent" value={agent.id} checked={agentId === agent.id}
            onChange={() => { setAgent(agent.id); setYolo(false); }} /><Terminal size={17} />
          <strong>{agent.label}</strong><span>{agent.available ? t("已检测到") : t("未检测到")}</span>
        </label>)}
      </fieldset>
      {agentId === 'codex' && providers.length > 1 && <label>{t('本次会话的供应商')}
        <select className="launch-provider" name="providerId">
          {providers.map(row => <option key={row.id} value={row.id}>
            {row.id === 'native' ? t('Codex 原配置') : row.name + ' · ' + row.url}
          </option>)}
        </select>
        <small>{t('所选供应商将收到消息、代码和工具结果，API 可能产生费用。')}</small>
      </label>}
      <WorktreeOption required={worktreeRequired} change={setWorktreeSelected} />
      {useWorktree && (branchOptions?.branches ? <WorktreeBranchPicker {...branchOptions} />
        : branchOptions ? <p className="form-error" role="alert">{branchOptions.error}</p>
        : <p className="mode-description" role="status">{t('正在读取 Git 分支…')}</p>)}
      {selected && !selected.available && <div className="form-callout">
        <span>{t(selected.problem || "请先在本机安装并登录此 CLI。", selected.command)}</span>
        <div className="agent-install-actions">
          <button type="button" className="text-button" onClick={() => help(selected.id)}>{t("安装说明")} <ArrowRight size={14} /></button>
          <button type="button" className="button secondary" disabled={Boolean(checkingInstall) || Boolean(activeInstall) && !selectedInstall}
            onClick={() => selectedInstall ? openInstallation(activeInstall) : install(selected.id)}>{t(checkingInstall === selected.id ? "正在检测…" : selectedInstall ? "查看安装终端" : "安装")}</button>
        </div>
      </div>}
      {selected?.yolo && <div className={yolo ? 'launch-mode selected' : 'launch-mode'}>
        <label className="check-label"><input type="checkbox" checked={yolo} onChange={event => setYolo(event.target.checked)} />
          <Zap size={15} /> {t("YOLO 模式")}</label>
        <span>{yolo ? t("本次会话将减少或跳过工具与命令确认。") : t("仅在本次会话中启用。")}</span>
      </div>}
      <label>{t("会话名称")} <small>{t("可选")}</small><input name="title" defaultValue={handoff ? t("接续：{0}", handoff.title) : ''} maxLength={85} placeholder={t("方便以后找回这项工作")} /></label>
      {handoff ? <>
        <label>{t("已完成和相关文件")}<textarea value={outcome} onChange={event => setOutcome(event.target.value)} required rows={2} maxLength={3600} /></label>
        <label>{t("下一步和注意事项")}<textarea value={next} onChange={event => setNext(event.target.value)} required rows={2} maxLength={3600} /></label>
      </> : <label>{t("第一条消息")} <small>{t("可选")}</small><textarea value={prompt} onChange={event => setPrompt(event.target.value)} rows={4}
        maxLength={10000} placeholder={t("这次想做什么？也可以稍后在终端里输入。")} /></label>}
      <div className="context-control">
        <label className="check-label"><input type="checkbox" checked={includeContext} onChange={event => setIncludeContext(event.target.checked)} />{usesDraft ? t("将项目上下文加入草稿") : t("随首条消息发送项目上下文")}</label>
        <button type="button" className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {t("选择并预览")} <ChevronDown size={14} /></button>
      </div>
      {usesDraft && <p className="mode-description">{t("打开后可在终端粘贴任务草稿，并检查和发送。")}</p>}
      {expanded && <ContextPreview context={context} options={contextOptions} />}
    </Form>
  </Modal>;
}

export function NoteDialog({ scope, project, note, close, save, remove }) {
  return <Modal title={note ? t("编辑共享记忆") : t("添加共享记忆")} subtitle={scope === 'global' ? t("全局 · 可用于所有项目") : t("项目 · {0}", project.name)} close={close}>
    <Form label={t("保存记忆")} close={close} remove={remove} submit={data => save({
      scope, projectId: project?.id, id: note?.id, title: data.get('title'), body: data.get('body'), pinned: data.has('pinned'),
    })}>
      <label>{t("记忆标题")}<input name="title" required autoFocus defaultValue={note?.title} maxLength={90} placeholder={t("例如 测试环境的启动方式")} /></label>
      <label>{t("记忆内容")}<textarea name="body" required defaultValue={note?.body} rows={6} maxLength={1800}
        placeholder={t("写下可以复用的规则、决策或操作步骤。")} /></label>
      <label className="check-label"><input type="checkbox" name="pinned" defaultChecked={note?.pinned} /><Pin size={15} /> {t("置顶记忆")}</label>
    </Form>
  </Modal>;
}

export function ImportDialog({ session, agents, close, save }) {
  return <Modal title={t("关联原生会话")} subtitle={t("输入 Agent 自己的会话 ID，之后可从项目里直接续接。")} close={close}>
    <Form label={t("保存关联")} close={close} submit={data => save({
      id: session?.id, agent: session?.agent ?? data.get('agent'), nativeId: String(data.get('nativeId')).trim(), title: data.get('title'),
    })}>
      {!session && <label>Agent<select name="agent">{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.label}</option>)}</select></label>}
      {!session && <label>{t("会话名称")} <small>{t("可选")}</small><input name="title" maxLength={85} /></label>}
      <label>{t("原生会话 ID")}<input name="nativeId" defaultValue={session?.nativeId ?? ''} required autoFocus maxLength={128}
        placeholder={t("粘贴 Agent 提供的会话 ID")} spellCheck="false" /></label>
    </Form>
  </Modal>;
}

export function PreviewDialog({ context, contextOptions, project, close, copy }) {
  const [copiedText, setCopiedText] = useState(null);
  const copied = copiedText === context?.text;
  return <Modal title={t("项目上下文")} subtitle={project.name} close={close} className="context-modal">
    <ScrollArea className="context-scroll" label={t("项目上下文")}>
      <ContextPreview context={context} options={contextOptions} />
    </ScrollArea>
    <div className="modal-actions">
      <button type="button" className="button primary" disabled={!context} onClick={async () => {
        await copy(context.text); setCopiedText(context.text);
      }}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? t("已复制") : t("复制上下文")}</button>
    </div>
  </Modal>;
}

const deliveryOrder = new Intl.Collator(undefined, { numeric: true });

function deliveryDirectory(paths) {
  const root = new Map();
  for (const path of paths) {
    const parts = path.split('/');
    const file = parts.pop();
    let directory = root;
    for (const name of parts) {
      if (!directory.has(name)) directory.set(name, new Map());
      directory = directory.get(name);
    }
    directory.set(file, path);
  }
  return root;
}

function DeliveryFolder({ name, entries, reported, reveal }) {
  const [opened, setOpened] = useState(false);
  return <details onToggle={event => setOpened(event.currentTarget.open)}>
    <summary className="delivery-row">
      <ChevronRight size={13} className="delivery-chevron" aria-hidden="true" />
      <Folder size={15} aria-hidden="true" /><span>{name}</span>
    </summary>
    {opened && <DeliveryEntries entries={entries} reported={reported} reveal={reveal} />}
  </details>;
}

function DeliveryFile({ name, path, report, reveal }) {
  return <button type="button" className="delivery-row delivery-file" title={report?.path ?? path}
    aria-label={t('在文件管理器中定位 {0}', path)} onClick={() => reveal(path)}>
    <File size={15} aria-hidden="true" />
    <span>{name}
      {report?.external && <small className="delivery-file-details">{path}</small>}
      {report?.description && <small className="delivery-file-details">{report.description}</small>}
    </span>
  </button>;
}

function DeliveryEntries({ entries, reported, reveal }) {
  const ordered = [...entries].sort(([a, left], [b, right]) =>
    Number(right instanceof Map) - Number(left instanceof Map) || deliveryOrder.compare(a, b));
  return <ul className="delivery-files">{ordered.map(([name, entry]) => <li key={name}>
    {entry instanceof Map ? <DeliveryFolder name={name} entries={entry} reported={reported} reveal={reveal} />
      : <DeliveryFile name={name} path={entry} report={reported?.[entry]} reveal={reveal} />}
  </li>)}</ul>;
}

export function SessionFilesDialog({ session, close, reveal }) {
  const { paths, reported } = session.delivery;
  const { entries, external } = useMemo(() => ({
    entries: deliveryDirectory(paths.filter(path => !reported?.[path]?.external)),
    external: paths.filter(path => reported?.[path]?.external).sort(deliveryOrder.compare),
  }), [paths, reported]);
  return <Modal title={t('交付文件')} subtitle={session.title} close={close} className="context-modal">
    <ScrollArea className="context-scroll" label={t('交付文件')}>
      {entries.size > 0 && <DeliveryEntries entries={entries} reported={reported} reveal={reveal} />}
      {external.length > 0 && <ul className="delivery-files">{external.map(path => <li key={path}>
        <DeliveryFile name={path.split(/[\\/]/).at(-1)} path={path} report={reported[path]} reveal={reveal} />
      </li>)}</ul>}
    </ScrollArea>
  </Modal>;
}

export function SimpleDialog({ title, subtitle, action, close, session, save, danger, children }) {
  return <Modal title={title} subtitle={subtitle} close={close}>
    <Form label={action} danger={danger} submit={save} close={close}>
      {session && <label>{t("会话名称")}<input name="title" defaultValue={session.title} required autoFocus maxLength={85} /></label>}
      {children}
    </Form>
  </Modal>;
}
