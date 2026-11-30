import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, FolderInput, List, Orbit, Pencil, Pin, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { forRecord, memoryColors, memoryNodeId, memoryTypes, mutationInput, scopeInput } from './model.mjs';

const StarMap = lazy(() => import('./star-map.jsx'));
const emptyHits = [];

export function useQuery(value, delay = 230) {
  const [query, setQuery] = useState(value);
  useEffect(() => {
    const timeout = setTimeout(() => setQuery(value), delay);
    return () => clearTimeout(timeout);
  }, [value, delay]);
  return query;
}

export function resultData(result) {
  if (result?.outcome !== 'success') throw new Error(result?.error_code || result?.outcome || 'unavailable');
  return result.data;
}

export function ErrorMessage({ error, t }) {
  return error ? <p className="memory-error" role="alert">{t(error)}</p> : null;
}

export function displayDate(value, locale) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}

function dateInput(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function readEditor(form, record, t) {
  const input = new FormData(form);
  const strings = key => String(input.get(key) ?? '').trim();
  const tags = [...new Set(strings('tags').split(/[,，]/).map(value => value.trim()).filter(Boolean))];
  if (tags.length > 12 || tags.some(tag => tag.length > 64)) throw new Error('tooManyTags');
  const content = String(input.get('content') ?? '');
  if (new TextEncoder().encode(content).length > 16 * 1024) throw new Error('tooLarge');
  const draft = {
    title: strings('title'), type: strings('type'), topic: strings('topic'), summary: strings('summary'),
    tags, content, pinned: input.has('pinned'),
  };
  if (!record) draft.source = { kind: 'user_statement', agent: 'FlyCode', description: t('manualSource') };
  for (const key of ['expires_at', 'occurred_at']) {
    const value = strings(key);
    if (value !== dateInput(record?.[key])) draft[key] = value ? new Date(value).toISOString() : null;
  }
  return { draft, reason: strings('reason') };
}

function RecordEditor({ t, record, save, cancel, busy }) {
  return <form className="memory-editor" onSubmit={event => { event.preventDefault(); save(event.currentTarget); }}>
    <fieldset disabled={busy}>
      <label>{t('title')}<input autoFocus name="title" required maxLength={120} defaultValue={record?.title} /></label>
      <div className="memory-field-grid">
        <label>{t('type')}<select name="type" defaultValue={record?.type ?? 'note'}>
          {memoryTypes.map(type => <option key={type} value={type}>{t(type)}</option>)}
        </select></label>
        <label>{t('topic')}<input name="topic" required maxLength={160} defaultValue={record?.topic} /></label>
      </div>
      <label>{t('summary')}<textarea name="summary" rows={2} required maxLength={600} defaultValue={record?.summary} /></label>
      <label>{t('tags')}<input name="tags" placeholder={t('tagsHelp')} defaultValue={record?.tags?.join(', ')} /></label>
      <label>{t('content')}<textarea name="content" rows={8} required defaultValue={record?.content} /></label>
      <div className="memory-field-grid">
        <label>{t('occurred')}<input name="occurred_at" type="datetime-local" defaultValue={dateInput(record?.occurred_at)} /></label>
        <label>{t('expires')}<input name="expires_at" type="datetime-local" defaultValue={dateInput(record?.expires_at)} /></label>
      </div>
      {record && <label>{t('reason')}<input name="reason" required maxLength={600} defaultValue={t('editReason')} /></label>}
      <label className="memory-check"><input type="checkbox" name="pinned" defaultChecked={record?.pinned} />{t('pin')}</label>
    </fieldset>
    <div className="memory-detail-actions">
      <button type="button" className="memory-button" disabled={busy} onClick={cancel}>{t('cancel')}</button>
      <button type="submit" className="memory-button main" disabled={busy}>{t('save')}</button>
    </div>
  </form>;
}

function RecordDetail({ record, hit, t, locale, edit, archive, remove, disabled }) {
  return <>
    <div className="memory-detail-title">
      <p><span className="memory-type-dot" style={{ background: memoryColors[record.type] }} />{t(record.type)} <span>·</span> {t(hit.scope)}</p>
      <h3>{record.title}</h3>
      <p>{record.topic}</p>
    </div>
    <div className="memory-tags">
      {record.tags.map(tag => <span key={tag}>{tag}</span>)}
      {record.pinned && <span><Pin size={12} />{t('pinned')}</span>}
      <span>{t(record.status)}</span><span>{t('revision', { revision: record.revision })}</span>
    </div>
    <p className="memory-description">{record.summary}</p>
    <pre className="memory-content">{record.content}</pre>
    <dl className="memory-detail-meta">
      {record.source && <><dt>{t('source')}</dt><dd>{t(record.source.kind)} · {record.source.agent}
        {record.source.description && <p>{record.source.description}</p>}{record.source.uri && <p>{record.source.uri}</p>}</dd></>}
      {record.occurred_at && <><dt>{t('occurred')}</dt><dd>{displayDate(record.occurred_at, locale)}</dd></>}
      {record.expires_at && <><dt>{t('expires')}</dt><dd>{displayDate(record.expires_at, locale)}</dd></>}
    </dl>
    <div className="memory-detail-actions">
      <button type="button" className="memory-button danger" disabled={disabled} onClick={remove}><Trash2 size={15} />{t('forget')}</button>
      <button type="button" className="memory-button" disabled={disabled} onClick={archive}>{record.status === 'active' ? <Archive size={15} /> : <ArchiveRestore size={15} />}{t(record.status === 'active' ? 'archive' : 'unarchive')}</button>
      <button type="button" className="memory-button main" disabled={disabled} onClick={edit}><Pencil size={15} />{t('edit')}</button>
    </div>
  </>;
}

export default function Records({ api, project, projects, t, locale, onChange }) {
  const [scope, setScope] = useState(project ? project.path : '');
  const [memoryProjects, setMemoryProjects] = useState([]);
  const [queryInput, setQueryInput] = useState('');
  const query = useQuery(queryInput);
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('active');
  const [includeGlobal, setIncludeGlobal] = useState(false);
  const [includeExpired, setIncludeExpired] = useState(false);
  const [view, setView] = useState('map');
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(null);
  const [pageError, setPageError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [record, setRecord] = useState(null);
  const [editor, setEditor] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState(null);
  const [revision, setRevision] = useState(0);
  const [relinking, setRelinking] = useState(false);
  const [relinkError, setRelinkError] = useState('');

  useEffect(() => window.flycode.onMemoryChanged?.(() => {
    setRefresh(value => value + 1);
    if (!editor && !saving && !pending) setRevision(value => value + 1);
  }), [editor, saving, pending]);

  useEffect(() => {
    let active = true;
    api.listProjects?.().then(resultData).then(rows => { if (active) setMemoryProjects(rows ?? []); }).catch(() => {});
    return () => { active = false; };
  }, [api, refresh]);

  const availableProjects = useMemo(() => {
    const entries = new Map();
    for (const item of [project, ...(projects ?? [])]) {
      if (item?.path) entries.set(item.path, item);
    }
    for (const item of memoryProjects) {
      const workspaceEntry = entries.get(item.project_path);
      entries.set(item.project_path, { path: item.project_path, name: item.name, ...workspaceEntry,
        memoryId: item.projectId, pathStatus: item.path_status, inWorkspace: !!workspaceEntry });
    }
    return [...entries.values()];
  }, [memoryProjects, project, projects]);
  const activeProject = availableProjects.find(item => item.path === scope);
  const projectPath = activeProject?.path;
  const memoryId = activeProject?.memoryId;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setPageError('');
    const filters = { status, include_expired: includeExpired, ...(query.trim() && { queries: [query.trim()] }),
      ...(projectPath && { include_global: includeGlobal }) };
    const request = memoryId && api.universeForProject
      ? api.universeForProject(memoryId, filters)
      : api.universe({ ...scopeInput(projectPath ? { path: projectPath } : null), ...filters });
    request.then(result => result.outcome === 'partial' && result.data ? { ...result.data, partial: true } : resultData(result)).then(result => {
      if (active) setPage(result);
    }).catch(error => {
      if (!active) return;
      setPage(null);
      setPageError(error.message);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, projectPath, memoryId, query, status, includeGlobal, includeExpired, refresh]);

  useEffect(() => {
    if (!selected) return undefined;
    let active = true;
    setDetailError('');
    forRecord(api, projectPath ? { path: projectPath, memoryId } : null, 'get', selected).then(resultData).then(data => {
      if (active) setRecord(data);
    }).catch(error => {
      if (!active) return;
      setRecord(null);
      setDetailError(error.message);
    });
    return () => { active = false; };
  }, [api, projectPath, memoryId, selected, revision]);

  const choose = useCallback(hit => {
    if (saving || pending || (selected && memoryNodeId(hit) === memoryNodeId(selected))) return;
    setRecord(null);
    setEditor(null);
    setConfirming(false);
    setSelected(hit);
  }, [selected, saving, pending]);

  function clearDetail() {
    setSelected(null);
    setRecord(null);
    setEditor(null);
    setConfirming(false);
    setDetailError('');
  }

  function selectCategory(value) {
    if (saving || pending) return;
    setCategory(value);
    if (selected && (!value || selected.type !== value)) clearDetail();
  }

  async function mutate(command) {
    setSaving(true);
    setNotice('');
    setDetailError('');
    let result;
    try {
      if (command.hit) {
        result = await forRecord(api, command.project, command.method, command.hit, command.input);
      } else if (command.project?.memoryId && api.callForProject) {
        const { scope: _, project_path: _path, create_project: _create, ...input } = command.input;
        result = await api.callForProject(command.project.memoryId, command.method, input);
      } else {
        result = await api[command.method](command.input);
      }
    } catch {
      result = { outcome: 'unknown' };
    }
    setSaving(false);
    if (result?.outcome === 'unknown' || (command.method === 'forget' && result?.outcome === 'partial')) {
      setPending(command);
      setDetailError(result.outcome === 'unknown' ? 'requestUnknown' : 'requestPartial');
      return;
    }
    setPending(null);
    if (result?.outcome !== 'success' && result?.outcome !== 'already_deleted') {
      setDetailError(result?.outcome === 'conflict' ? 'conflictNotice' : result?.error_code || result?.outcome || 'unavailable');
      return;
    }
    setEditor(null);
    setConfirming(false);
    if (command.method === 'store') {
      setCategory('');
      setStatus('active');
      setQueryInput('');
      setRecord(null);
      setSelected({ id: result.data?.id ?? result.id, scope: command.input.scope, type: command.input.type, projectId: command.project?.memoryId });
    } else if (command.method === 'forget') {
      clearDetail();
    } else {
      setRevision(value => value + 1);
      const newType = command.input.changes?.type;
      if (newType && newType !== selected.type) {
        if (category) setCategory(newType);
        setSelected(hit => ({ ...hit, type: newType }));
      }
    }
    setRefresh(value => value + 1);
    setNotice(command.notice);
    onChange?.();
  }

  function save(form) {
    setDetailError('');
    try {
      const old = editor === 'edit' ? record : null;
      const { draft, reason } = readEditor(form, old, t);
      const command = mutationInput(activeProject, old, draft, reason, crypto.randomUUID());
      if (old && !Object.keys(command.input.changes).length) return setDetailError('unchanged');
      void mutate({ ...command, hit: old ? selected : null, project: activeProject, notice: 'updated' });
    } catch (error) {
      setDetailError(error.message);
    }
  }

  function archive() {
    const next = record.status === 'active' ? 'archived' : 'active';
    void mutate({ method: 'update', hit: selected, project: activeProject, notice: next === 'active' ? 'unarchivedNotice' : 'archivedNotice',
      input: { expected_revision: record.revision, changes: { status: next }, reason: t(next === 'active' ? 'unarchiveReason' : 'archiveReason'), request_id: crypto.randomUUID() } });
  }

  function forget() {
    void mutate({ method: 'forget', hit: selected, project: activeProject, notice: 'removed',
      input: { expected_revision: record.revision, request_id: crypto.randomUUID() } });
  }

  async function relink() {
    setRelinking(true);
    setRelinkError('');
    try {
      const result = await api.relinkProject(memoryId);
      if (!result) return;
      const linked = resultData(result);
      setMemoryProjects(items => [
        ...items.filter(item => item.projectId !== memoryId && item.projectId !== linked.projectId),
        { projectId: linked.projectId, name: linked.name, project_path: linked.project_path, path_status: 'available' },
      ]);
      setScope(linked.project_path);
      clearDetail();
      setRefresh(value => value + 1);
      setNotice('relinked');
      onChange?.();
    } catch (error) {
      setRelinkError(error.message);
    } finally {
      setRelinking(false);
    }
  }

  const hits = page?.results ?? emptyHits;
  const filtered = category ? hits.filter(hit => hit.type === category) : hits;
  const focused = selected && (hits.find(hit => hit.id === selected.id && hit.scope === selected.scope) || selected);
  return <div className="memory-records">
    <div className="memory-record-toolbar">
      <label className="memory-select"><span>{t('scope')}</span><select value={scope} disabled={saving || relinking || !!pending} onChange={event => {
        setScope(event.target.value); setPage(null); setCategory(''); setNotice(''); setRelinkError(''); clearDetail();
      }}><option value="">{t('global')}</option>{availableProjects.map(item => <option key={item.path} title={item.path} value={item.path}>
        {item.name}{item.pathStatus && item.pathStatus !== 'available' ? ` · ${t('pathMissing')}` : ''}</option>)}</select></label>
      {api.relinkProject && memoryId && (!activeProject.inWorkspace || activeProject.pathStatus !== 'available') && <button type="button"
        className="memory-button icon" aria-label={t('relink')} title={t('relink')} disabled={saving || relinking || !!pending} onClick={relink}><FolderInput size={16} /></button>}
      <label className="memory-search"><Search size={16} /><input aria-label={t('search')} placeholder={t('searchHelp')} value={queryInput} maxLength={240} onChange={event => setQueryInput(event.target.value)} /></label>
      <label className="memory-visually-hidden" htmlFor="memory-status">{t('status')}</label>
      <select id="memory-status" value={status} onChange={event => setStatus(event.target.value)}><option value="active">{t('active')}</option><option value="archived">{t('archived')}</option></select>
      <button type="button" className="memory-button icon" title={t('refresh')} aria-label={t('refresh')} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={16} /></button>
      <button type="button" className="memory-button main" disabled={saving || !!pending} onClick={() => { clearDetail(); setEditor('new'); }}><Plus size={16} />{t('add')}</button>
    </div>
    <div className="memory-filter-row">
      <div className="memory-view-tabs" role="group" aria-label={t('records')}>
        <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}><Orbit size={14} />{t('map')}</button>
        <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={15} />{t('list')}</button>
      </div>
      {scope && <label className="memory-check"><input type="checkbox" checked={includeGlobal} onChange={event => setIncludeGlobal(event.target.checked)} />{t('includeGlobal')}</label>}
      <label className="memory-check"><input type="checkbox" checked={includeExpired} onChange={event => setIncludeExpired(event.target.checked)} />{t('includeExpired')}</label>
    </div>
    <ErrorMessage error={pageError || relinkError} t={t} />
    {(notice || page?.truncated || page?.unregistered || page?.partial) && <div className="memory-record-notice" role="status">
      {notice ? t(notice) : t(page.partial ? 'partialRecords' : page.truncated ? 'truncated' : 'unregistered')}</div>}
    <div className={`memory-record-layout ${view === 'list' ? 'list-only' : ''} ${selected || editor ? 'with-detail' : ''}`} aria-busy={loading}>
      {view === 'map' && <Suspense fallback={<div className="memory-map-loading" role="status">{t('loading')}</div>}>
        <StarMap hits={hits} category={category} selected={focused} onCategory={selectCategory} onSelect={choose} t={t} />
      </Suspense>}
      <section className="memory-record-list" aria-label={t('records')}>
        <div className="memory-list-head"><strong>{t('recordsCount', { count: filtered.length })}</strong>
          <select aria-label={t('type')} value={category} onChange={event => selectCategory(event.target.value)}>
            <option value="">{t('allTypes')}</option>{memoryTypes.map(type => <option value={type} key={type}>{t(type)}</option>)}
          </select></div>
        <div className="memory-list-scroll">
          {!filtered.length && <p className="memory-empty">{t(loading ? 'loading' : 'noMemories')}</p>}
          {filtered.map(hit => <button type="button" className="memory-record-row" aria-current={selected?.id === hit.id && selected?.scope === hit.scope ? 'true' : undefined}
            key={memoryNodeId(hit)} onClick={() => choose(hit)}>
            <span className="memory-type-dot" style={{ background: memoryColors[hit.type] }} />
            <span><strong>{hit.title}</strong><small>{t(hit.type)} · {t(hit.scope)}{hit.topic ? ` · ${hit.topic}` : ''}</small>{hit.summary && <p>{hit.summary}</p>}</span>
            {hit.pinned && <Pin size={13} aria-label={t('pinned')} />}
          </button>)}
        </div>
      </section>
      {(selected || editor) && <aside className="memory-detail" aria-label={t('detail')}>
        <header><h2>{t(editor === 'new' ? 'add' : editor === 'edit' ? 'edit' : 'detail')}</h2>
          <button type="button" className="memory-button icon" title={t('closeDetail')} aria-label={t('closeDetail')} disabled={saving || !!pending} onClick={clearDetail}><X size={16} /></button></header>
        <div className="memory-detail-scroll" aria-busy={saving}>
          <ErrorMessage error={detailError} t={t} />
          {pending && <button type="button" className="memory-button" disabled={saving} onClick={() => mutate(pending)}><RefreshCw size={15} />{t('retryRequest')}</button>}
          {detailError === 'conflictNotice' && <button type="button" className="memory-button" onClick={() => {
            setEditor(null); setRecord(null); setConfirming(false); setRevision(value => value + 1);
          }}>{t('reloadRecord')}</button>}
          {editor ? <RecordEditor key={editor === 'new' ? 'new' : `${record?.id}:${record?.revision}`} t={t} record={editor === 'edit' ? record : null}
            save={save} busy={saving || !!pending || detailError === 'conflictNotice'} cancel={() => editor === 'edit' ? (setEditor(null), setDetailError('')) : clearDetail()} />
            : record ? <RecordDetail record={record} hit={selected} t={t} locale={locale} disabled={saving || !!pending || confirming || detailError === 'conflictNotice'}
              edit={() => setEditor('edit')} archive={archive} remove={() => setConfirming(true)} />
              : !detailError && <p className="memory-empty">{t('loading')}</p>}
          {confirming && !pending && <div className="memory-delete-confirm" role="group" aria-label={t('confirmDelete')}>
            <p>{t('forgetWarning')}</p><button type="button" className="memory-button" disabled={saving} onClick={() => setConfirming(false)}>{t('cancel')}</button>
            <button type="button" className="memory-button danger" disabled={saving || detailError === 'conflictNotice'} onClick={forget}>{t('confirmDelete')}</button>
          </div>}
        </div>
      </aside>}
    </div>
  </div>;
}
