import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Activity, Archive, Cable, Orbit, Power, X } from 'lucide-react';
import Records, { ErrorMessage } from './records.jsx';
import { AgentSetup, Backups, Calls, Service } from './operations.jsx';
import './style.css';

const packs = { en: () => import('./lang/en.mjs'), zh: () => import('./lang/zh.mjs') };
const sections = [ ['records', Orbit], ['connect', Cable], ['mcp', Power], ['activity', Activity], ['backup', Archive] ];

export default function MemoryCenter({ project, projects, close, language = 'zh', onChange }) {
  const api = window.flycode.memory;
  const copy = window.flycode.copy;
  const titleId = useId();
  const dialog = useRef(null);
  const [section, setSection] = useState('records');
  const [messages, setMessages] = useState(null);
  const [service, setService] = useState(null);
  const [serviceError, setServiceError] = useState('');
  const locale = String(language).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  const t = useCallback((key, substitutions = {}) => (messages?.[key] ?? (key === 'heading' ? 'AI Memory' : key))
    .replace(/\{(\w+)\}/g, (_, name) => substitutions[name] ?? ''), [messages]);

  useEffect(() => {
    const element = dialog.current;
    if (!element.open) element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);

  useEffect(() => {
    let active = true;
    packs[locale]().then(module => { if (active) setMessages(module.default); });
    return () => { active = false; };
  }, [locale]);

  useEffect(() => {
    if (!api || (section !== 'connect' && section !== 'mcp')) return undefined;
    let active = true;
    setServiceError('');
    api.serviceStatus().then(status => { if (active) setService(status); }).catch(error => {
      if (active) setServiceError(error.message);
    });
    return () => { active = false; };
  }, [api, section]);

  return <dialog ref={dialog} className="memory-center" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }}>
    <header className="memory-center-heading">
      <Orbit size={23} className="memory-center-icon" aria-hidden="true" />
      <h1 id={titleId}>{t('heading')}</h1>
      <button type="button" className="memory-button icon" title={t('close')} aria-label={t('close')} onClick={close}><X size={19} /></button>
    </header>
    {!!messages && <>
      <nav className="memory-center-tabs" aria-label={t('heading')}>
        {sections.map(([name, Icon]) => <button type="button" key={name} aria-current={section === name ? 'page' : undefined} onClick={() => setSection(name)}><Icon size={16} />{t(name)}</button>)}
      </nav>
      {!api ? <ErrorMessage error="unavailable" t={t} /> : <main className={`memory-center-body ${section === 'records' ? '' : 'scrolled'}`}>
        {(section === 'connect' || section === 'mcp') && <ErrorMessage error={serviceError} t={t} />}
        {section === 'records' && <Records api={api} project={project} projects={projects} t={t} locale={locale} onChange={onChange} />}
        {section === 'connect' && <AgentSetup api={api} copy={copy} project={project} locale={locale} t={t} service={service} setService={setService} />}
        {section === 'mcp' && <Service api={api} copy={copy} service={service} setService={setService} t={t} />}
        {section === 'activity' && <Calls api={api} locale={locale} t={t} />}
        {section === 'backup' && <Backups api={api} onRestore={onChange} t={t} />}
      </main>}
    </>}
  </dialog>;
}
