import { useEffect, useState } from 'react';
import { Activity, Cable, Clipboard, Code2, Download, FileText, Power, RefreshCw, Terminal, Upload } from 'lucide-react';
import { displayDate, ErrorMessage, resultData } from './records.jsx';

const clients = [
  ['codex', 'Codex'], ['claude', 'Claude Code'], ['kimi', 'Kimi Code'],
  ['opencode', 'OpenCode'], ['copilot', 'GitHub Copilot CLI'],
];

function useOperation() {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function run(action, task) {
    setBusy(action);
    setError('');
    setNotice('');
    try {
      await task(setNotice);
    } catch (failure) {
      setError(failure.message || 'unavailable');
    } finally {
      setBusy('');
    }
  }
  return { busy, error, notice, run };
}

function Feedback({ state, t }) {
  return <>
    <ErrorMessage error={state.error} t={t} />
    {state.notice && <p className="memory-notice" role="status">{state.notice}</p>}
  </>;
}

function ServiceState({ service, t }) {
  return <span className={`memory-service-state ${service?.running ? 'online' : ''}`}>
    <i />{t(service ? service.running ? 'ready' : 'stopped' : 'loading')}
  </span>;
}

function SectionHeading({ icon: Icon, title, description, children }) {
  return <header className="memory-operations-heading">
    <div className="memory-section-icon"><Icon size={23} /></div>
    <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
    {children}
  </header>;
}

function Snippet({ t, title, text, copy }) {
  return <section className="memory-snippet">
    <header><h3>{title}</h3><button type="button" className="memory-button" onClick={() => copy(text)}><Clipboard size={15} />{t('copy')}</button></header>
    <pre tabIndex={0}>{text}</pre>
  </section>;
}

export function AgentSetup({ api, copy, locale, project, service, setService, t }) {
  const [client, setClient] = useState(clients[0][0]);
  const [configured, setConfigured] = useState({});
  const [config, setConfig] = useState('');
  const [rules, setRules] = useState(null);
  const [destination, setDestination] = useState('home');
  const [rulesPath, setRulesPath] = useState('');
  const state = useOperation();
  const label = clients.find(([id]) => id === client)[1];
  useEffect(() => { setRules(null); }, [locale]);

  function selectClient(event) {
    setClient(event.target.value);
    setConfig('');
    setRulesPath('');
  }

  function configure() {
    void state.run('configure', async announce => {
      const result = await api.configureClient(client);
      const currentStatus = await api.serviceStatus();
      setService(currentStatus);
      const data = resultData(result);
      setConfigured(previous => ({ ...previous, [client]: data?.path ?? '' }));
      announce(t('configured', { client: label }));
      const ruleData = resultData(await api.installRules(client, locale, destination === 'project' ? project?.path : undefined));
      setRulesPath(ruleData.path);
      announce(`${t('configured', { client: label })} ${t('installedRules')}`);
    });
  }

  function loadConfig() {
    void state.run('config', async () => setConfig(await api.configSnippet(client)));
  }

  function loadRules() {
    void state.run('rules', async () => setRules(await api.rules(locale)));
  }

  function installRules() {
    void state.run('install', async announce => {
      const result = await api.installRules(client, locale, destination === 'project' ? project?.path : undefined);
      const data = result?.outcome ? resultData(result) : result;
      setRulesPath(data?.rulesPath ?? data?.path ?? '');
      announce(t('installedRules'));
    });
  }

  function copyText(text) {
    void state.run('copy', async announce => { await copy(text); announce(t('copied')); });
  }

  return <div className="memory-operation">
    <SectionHeading icon={Cable} title={t('connect')} description={t('connectHelp')}><ServiceState service={service} t={t} /></SectionHeading>
    <Feedback state={state} t={t} />
    <fieldset className="memory-client-picker" disabled={!!state.busy}>
      <legend>{t('client')}</legend>
      {clients.map(([id, name]) => <label key={id}>
        <input type="radio" name="memory-agent" value={id} checked={client === id} onChange={selectClient} />
        <Terminal size={17} /><span>{name}</span>
      </label>)}
    </fieldset>
    <section className="memory-operation-panel">
      <div><h3>{t('config')}</h3>{configured[client] && <p className="memory-path">{configured[client]}</p>}</div>
      <div className="memory-operation-actions">
        <button type="button" className="memory-button" disabled={!service?.url || !!state.busy} onClick={loadConfig}><Code2 size={15} />{t('showConfig')}</button>
        <button type="button" className="memory-button main" disabled={!!state.busy} onClick={configure}><Cable size={16} />{t('configure', { client: label })}</button>
      </div>
    </section>
    {config && <Snippet t={t} title={t('config')} text={config} copy={copyText} />}
    <section className="memory-operation-panel">
      <div><h3>{t('rules')}</h3>{rulesPath && <p className="memory-path">{rulesPath}</p>}</div>
      <div className="memory-operation-actions">
        <button type="button" className="memory-button" disabled={!!state.busy} onClick={loadRules}><FileText size={15} />{t('showRules')}</button>
        <select aria-label={t('scope')} value={destination} onChange={event => { setDestination(event.target.value); setRulesPath(''); }}>
          <option value="home">{t('rulesHome')}</option>{project && <option value="project">{t('rulesProject')}</option>}
        </select>
        <button type="button" className="memory-button" disabled={!!state.busy} onClick={installRules}>{t('installRules')}</button>
      </div>
    </section>
    {rules && <Snippet t={t} title={t('rules')} text={rules} copy={copyText} />}
  </div>;
}

export function Service({ api, copy, service, setService, t }) {
  const state = useOperation();
  const tools = Array.isArray(service?.tools) ? service.tools : [];
  const toolCount = Array.isArray(service?.tools) ? service.tools.length : service?.tools;

  function toggle() {
    void state.run('service', async () => {
      const result = service?.running ? await api.stopService() : await api.startService();
      setService(result);
      if (result.error_code) throw new Error(result.error_code);
    });
  }

  return <div className="memory-operation">
    <SectionHeading icon={Power} title={t('mcp')} description={t('serviceHelp')}><ServiceState service={service} t={t} /></SectionHeading>
    <Feedback state={state} t={t} />
    <section className="memory-operation-panel">
      <div><h3>{t('endpoint')}</h3><p className="memory-path">{service?.url || '—'}</p></div>
      <div className="memory-operation-actions">
        {service?.url && <button type="button" className="memory-button" disabled={!!state.busy} onClick={() => state.run('copy', async announce => {
          await copy(service.url); announce(t('copied'));
        })}><Clipboard size={15} />{t('copy')}</button>}
        <button type="button" className="memory-button main" disabled={!!state.busy} onClick={toggle}><Power size={16} />{t(service?.running ? 'stop' : 'start')}</button>
      </div>
    </section>
    {toolCount !== undefined && <section className="memory-operations-tools"><h3>{t('tools')} <span>{toolCount}</span></h3>
      {!!tools.length && <ul>{tools.map(tool => {
        const name = typeof tool === 'string' ? tool : tool.name;
        return <li key={name}><code>{name}</code></li>;
      })}</ul>}
    </section>}
  </div>;
}

export function Calls({ api, locale, t }) {
  const [rows, setRows] = useState([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [outcome, setOutcome] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.calls().then(result => {
      if (active) setRows(Array.isArray(result) ? result : resultData(result));
    }).catch(failure => { if (active) setError(failure.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, refresh]);
  const statuses = [...new Set(rows.map(row => row.outcome))];
  const filtered = outcome ? rows.filter(row => row.outcome === outcome) : rows;

  return <div className="memory-operation">
    <SectionHeading icon={Activity} title={t('activity')} description={t('callsHelp')}>
      <button type="button" className="memory-button" disabled={loading} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={16} />{t('refresh')}</button>
    </SectionHeading>
    <ErrorMessage error={error} t={t} />
    <div className="memory-call-filters"><select aria-label={t('outcome')} value={outcome} onChange={event => setOutcome(event.target.value)}>
      <option value="">{t('allOutcomes')}</option>{statuses.map(status => <option key={status} value={status}>{t(status)}</option>)}
    </select></div>
    <div className="memory-calls-table" aria-busy={loading}>
      {!filtered.length && <p className="memory-empty">{t(loading ? 'loading' : 'noCalls')}</p>}
      {!!filtered.length && <div className="memory-calls-labels" aria-hidden="true">
        {['time', 'operation', 'client', 'outcome', 'duration', 'hits'].map(key => <span key={key}>{t(key)}</span>)}
      </div>}
      {filtered.map(row => <details className="memory-call" key={row.call_id}>
        <summary><time dateTime={row.time}>{displayDate(row.time, locale)}</time><code title={row.tool}>{row.tool}</code><span>{row.client?.name || '—'}</span>
          <span className={`memory-call-outcome ${row.outcome}`}>{t(row.outcome)}</span><span>{row.duration_ms === undefined ? '—' : `${row.duration_ms} ms`}</span><span>{row.hit_count ?? '—'}</span></summary>
        <div className="memory-call-detail">
          {row.error_code && <ErrorMessage t={t} error={row.error_code} />}
          <div><h3>{t('request')}</h3><pre tabIndex={0}>{JSON.stringify(row.request ?? {}, null, 2)}</pre></div>
          <div><h3>{t('response')}</h3><pre tabIndex={0}>{JSON.stringify(row.response ?? {}, null, 2)}</pre></div>
        </div>
      </details>)}
    </div>
  </div>;
}

export function Backups({ api, onRestore, t }) {
  const [receipt, setReceipt] = useState(null);
  const state = useOperation();
  function run(action) {
    void state.run(action, async announce => {
      const result = await api[action]();
      if (!result) return;
      setReceipt(resultData(result));
      if (action === 'restoreBackup') onRestore?.();
      announce(t(action === 'backup' ? 'backupCreated' : 'restoreDone'));
    });
  }
  return <div className="memory-operation">
    <SectionHeading icon={Download} title={t('backup')} />
    <Feedback state={state} t={t} />
    <section className="memory-operation-panel">
      <div><h3>{t('createBackup')}</h3><p>{t('backupHelp')}</p></div>
      <button type="button" className="memory-button main" disabled={!!state.busy} onClick={() => run('backup')}><Download size={16} />{t('createBackup')}</button>
    </section>
    <section className="memory-operation-panel">
      <div><h3>{t('restoreBackup')}</h3><p>{t('restoreHelp')}</p></div>
      <button type="button" className="memory-button" disabled={!!state.busy} onClick={() => run('restoreBackup')}><Upload size={16} />{t('restoreBackup')}</button>
    </section>
    {receipt && <dl className="memory-backup-receipt">
      <dt>{t('backupLocation')}</dt><dd className="memory-path">{receipt.path}</dd>
      {receipt.files !== undefined && <><dt>{t('files', { count: receipt.files })}</dt><dd>{Number(receipt.bytes || 0).toLocaleString()} B</dd></>}
      {receipt.safetyBackupPath && <><dt>{t('safetyBackup')}</dt><dd className="memory-path">{receipt.safetyBackupPath}</dd></>}
    </dl>}
  </div>;
}
