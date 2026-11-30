import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Activity, Archive, Cable, Orbit, Power, X } from 'lucide-react';
import { useModalToastHost, useToast } from '../toast.jsx';
import Records from './records.jsx';
import { AgentSetup, Backups, Calls, Service } from './operations.jsx';
import './style.css';

const packs = { en: () => import('./lang/en.mjs'), zh: () => import('./lang/zh.mjs') };
const sections = [ ['records', Orbit], ['connect', Cable], ['mcp', Power], ['activity', Activity], ['backup', Archive] ];

export default function MemoryCenter({ project, projects, close, language = 'zh', onChange, service, setService }) {
  const api = window.flycode.memory;
  const copy = window.flycode.copy;
  const titleId = useId();
  const dialog = useRef(null);
  const [section, setSection] = useState('records');
  const [messages, setMessages] = useState(null);
  const notify = useToast();
  const locale = String(language).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  const t = useCallback((key, substitutions = {}) => (messages?.[key] ?? (key === 'heading' ? 'AI Memory' : key))
    .replace(/\{(\w+)\}/g, (_, name) => substitutions[name] ?? ''), [messages]);

  useModalToastHost(dialog);

  useEffect(() => {
    let active = true;
    packs[locale]().then(module => { if (active) setMessages(module.default); });
    return () => { active = false; };
  }, [locale]);

  useEffect(() => {
    if (messages && !api) notify(t('unavailable'), true);
  }, [api, messages, notify, t]);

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
      {api && <main className={`memory-center-body ${section === 'records' ? '' : 'scrolled'}`}>
        {section === 'records' && <Records api={api} project={project} projects={projects} t={t} locale={locale} onChange={onChange} notify={notify} />}
        {section === 'connect' && <AgentSetup api={api} copy={copy} project={project} locale={locale} t={t} service={service} setService={setService} notify={notify} />}
        {section === 'mcp' && <Service api={api} copy={copy} service={service} setService={setService} t={t} notify={notify} />}
        {section === 'activity' && <Calls api={api} locale={locale} t={t} notify={notify} />}
        {section === 'backup' && <Backups api={api} onRestore={onChange} t={t} notify={notify} />}
      </main>}
    </>}
  </dialog>;
}
