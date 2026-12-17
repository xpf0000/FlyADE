import { useEffect, useRef, useState } from 'react';
import { UserRound, ArrowDown, ArrowUp, Check, Eye, EyeOff, GripVertical, KeyRound, Plus, RotateCcw, ShieldCheck, Terminal, Trash2 } from 'lucide-react';
import { Modal } from './dialogs.jsx';
import { localeTag } from './i18n.mjs';
import './codex-providers.css';

const tr = (zh, en) => localeTag().startsWith('zh') ? zh : en;

export function ProviderPrompts() {
  const [queue, setQueue] = useState([]);
  const api = window.flyade.providers;
  useEffect(() => api.onPrompt(prompt => setQueue(items => [...items, prompt])), [api]);
  const prompt = queue[0];
  if (!prompt) return null;
  return <ProviderChoice key={prompt.id} {...prompt} answer={index => {
    api.answer({ id: prompt.id, index });
    setQueue(items => items.filter(item => item.id !== prompt.id));
  }} />;
}

function ProviderChoice({ mode, cwd, rows, from, answer }) {
  const [choice, select] = useState(0);
  const resume = mode === 'resume';
  const cancel = () => answer(-1);
  const title = resume ? tr('选择本次续接的供应商', 'Resume with a provider') :
    from ? tr('额度不足，切换供应商？', 'Out of quota. Switch providers?') :
      tr('确认本次会话的供应商', 'Confirm session provider');
  return <Modal className="provider-choice" title={title} close={cancel} subtitle={cwd}>
    <form className="modal-form" onSubmit={event => { event.preventDefault(); answer(choice); }}>
      {from && <p>{tr('当前供应商', 'Current provider')} · {from}</p>}
      <div className="provider-list">
        {rows.map((row, index) => {
          const native = row.id === 'native';
          const Icon = native ? Terminal : row.codex ? UserRound : KeyRound;
          return <label key={row.id} className="provider-row">
            <input type="radio" name="provider" checked={choice === index} onChange={() => select(index)} />
            <span className="provider-icon"><Icon size={18}/></span>
            <span className="provider-name">
              <strong>{native ? tr('Codex 原配置', 'Codex configuration') : row.name}</strong>
              <span>{native ? tr('沿用会话对应的 CLI 配置', 'Use the session’s CLI configuration') :
                row.url + ' · ' + (row.codex ? tr('套餐或点数', 'Plan or credits') : tr('可能产生 API 费用', 'API charges may apply'))}</span>
            </span>
            {rows.length > 1 && index === 0 && <small>{tr('默认', 'Default')}</small>}
          </label>;
        })}
      </div>
      <p className="provider-tip"><ShieldCheck size={16}/>{tr('所选供应商将收到对话历史、代码和工具结果。选择仅对本次会话生效。', 'This session will share history, code and tool results with the selected provider.')}</p>
      <div className="modal-actions">
        <button autoFocus type="button" className="button quiet" onClick={cancel}>{tr('取消', 'Cancel')}</button>
        <button className="button primary">{resume ? tr('续接会话', 'Resume') : tr('允许本次使用', 'Allow for this session')}</button>
      </div>
    </form>
  </Modal>;
}

function ApiForm({ add, cancel }) {
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = data.get('name').trim();
    const key = data.get('key').trim();
    if (!name || !/^[!-~]{1,8192}$/.test(key)) return setError(tr('请检查平台名称和密钥。', 'Check the name and API key.'));
    const url = new URL(data.get('url').trim());
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
        url.username || url.password || url.search || url.hash || /\/responses\/?$/.test(url.pathname)) {
      return setError(tr('请填写 HTTPS 基础地址，去掉 /responses 和查询参数。', 'Use an HTTPS base URL without /responses or query parameters.'));
    }
    add({ id: crypto.randomUUID(), name, url: url.href.replace(/\/+$/, ''), key });
  }
  return <form className="modal-form" onSubmit={submit}>
    <label>{tr('平台名称', 'Provider name')}
      <input autoFocus name="name" required maxLength={60} placeholder={tr('例如：工作账号 API', 'Work API')} /></label>
    <label>Base URL<input name="url" type="url" required defaultValue="https://api.openai.com/v1" /></label>
    <label>API Key
      <span className="input-row"><input name="key" type={show ? 'text' : 'password'} autoComplete="off" required placeholder="sk-…" />
        <button type="button" className="button secondary" aria-label={tr('显示密钥', 'Show key')} aria-pressed={show} onClick={() => setShow(!show)}>
          {show ? <EyeOff size={16}/> : <Eye size={16}/>}</button></span>
    </label>
    <p className="provider-tip"><ShieldCheck size={16}/>{tr('应用时使用系统安全存储加密密钥。仅添加可信平台，续接时会发送对话历史和代码。', 'Keys are encrypted on apply. Only add trusted services. Resuming shares history and code.')}</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="modal-actions">
      <button type="button" className="button quiet" onClick={cancel}>{tr('取消', 'Cancel')}</button>
      <button className="button primary">{tr('加入列表', 'Add to list')}</button>
    </div>
  </form>;
}

function CodexLogin({ api }) {
  const [message, setMessage] = useState('');
  async function link(action) {
    setMessage('');
    try {
      await api.authLink(action);
      setMessage(action === 'copy' ? tr('登录链接已复制', 'Sign-in link copied') : '');
    } catch (e) { setMessage(e.message); }
  }
  return <section className="codex-login">
    <h3>{tr('使用 ChatGPT 登录 Codex', 'Sign in to Codex with ChatGPT')}</h3>
    <p>{tr('请在浏览器中完成 Codex 登录。此账号独立保存，不会更换终端原来的登录。', 'Finish Codex sign-in in the browser. Your original CLI login stays unchanged.')}</p>
    <div className="provider-usage">
      <button className="button secondary" onClick={() => link('open')}>{tr('重新打开', 'Open again')}</button>
      <button className="button quiet" onClick={() => link('copy')}>{tr('复制登录链接', 'Copy sign-in link')}</button>
    </div>
    <p role="status">{message}</p>
    <button className="button quiet" onClick={() => api.cancel()}>{tr('取消浏览器授权', 'Cancel browser sign-in')}</button>
  </section>;
}

function ApiTest({ row, api, back }) {
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => {
    api.testModel().then(value => setModel(current => current || value)).catch(() => {});
  }, [api]);
  async function submit(event) {
    event.preventDefault();
    if (busy || !model.trim()) return;
    setBusy(true);
    setResult(null);
    const target = row.key ? { draft: { url: row.url, key: row.key } } : { id: row.id };
    try { setResult(await api.testApi({ ...target, model: model.trim() })); }
    catch (error) { setResult({ message: error.message }); }
    finally { setBusy(false); }
  }
  function describe({ ok, status, code, message }) {
    if (ok) return tr('测试成功，已收到完整响应', 'Test passed. Stream completed.');
    if (message) return message;
    if (status === 401 || code === 'invalid_api_key') return tr('API Key 验证失败', 'Invalid API key');
    if (code === 'model_not_found') return tr('模型不存在或无权访问', 'Model not found or unavailable');
    if (status === 403) return tr('没有访问权限', 'Access denied');
    if (status === 404) return tr('请检查基础地址和模型名称', 'Check the base URL and model');
    if (status === 402 || /quota|billing_hard_limit|credit_balance_exhausted/.test(code)) return tr('额度不足', 'Insufficient quota');
    if (status === 429) return tr('请求受限，请稍后重试', 'Rate limited. Try again later.');
    if (code === 'timeout') return tr('请求超时', 'Request timed out');
    if (!status) return tr('连接失败，请检查系统代理和网络', 'Check your system proxy and network');
    if (code === 'stream_required') return tr('已收到 JSON，Codex 需要流式响应', 'Received JSON. Codex requires streaming.');
    return tr('测试失败，未收到完整的 Responses 流式响应', 'Test failed. No complete Responses stream.');
  }
  return <form className="modal-form" onSubmit={submit}>
    <label>{tr('测试模型', 'Test model')}
      <input required maxLength={200} placeholder={tr('填写供应商支持的模型 ID', 'Enter a supported model ID')}
        disabled={busy} value={model} onChange={event => { setModel(event.target.value); setResult(null); }}/>
    </label>
    <p className="provider-tip">{tr('只发送一条简短测试消息，可能产生 API 费用。不发送项目内容，不改变 Codex 模型。', 'One short request may incur API charges. No project data is sent. Your Codex model stays unchanged.')}</p>
    {result && <p className={result.ok ? 'settings-feedback' : 'form-error'} role="status">
      {[describe(result), result.status && 'HTTP ' + result.status, result.code].filter(Boolean).join(' · ')}
    </p>}
    <div className="modal-actions">
      <button type="button" className="button quiet" onClick={back}>{tr('返回列表', 'Back to list')}</button>
      <button className="button primary" disabled={busy || !model.trim()}>{busy ? tr('测试中…', 'Testing…') : tr('发送测试请求', 'Send test request')}</button>
    </div>
  </form>;
}

export function CodexProviders({ close }) {
  const api = window.flyade.providers;
  const [config, setConfig] = useState();
  const [rows, setRows] = useState([]);
  const [adding, setAdding] = useState(false);
  const [testing, setTesting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [usage, setUsage] = useState(null);
  const [authorizing, setAuthorizing] = useState(false);
  const [discard, setDiscard] = useState(false);
  const drag = useRef(null);
  const [target, setTarget] = useState(null);
  const dirty = config && (rows.length !== config.rows.length || rows.some((row, i) => row.id !== config.rows[i]?.id));
  function load(value) {
    setUsage(null);
    setConfig(value);
    setRows(value.rows);
    setDiscard(false);
  }
  useEffect(() => { api.get().then(load).catch(e => setError(e.message)); }, [api]);
  function dismiss() {
    if (authorizing) { void api.cancel(); return; }
    if (adding) setAdding(false);
    else if (dirty) setDiscard(true);
    else close();
  }
  async function act(work, success) {
    setBusy(true);
    setError('');
    setNote('');
    try { await work(); setNote(success); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  function authorize(id) {
    setAuthorizing(true);
    act(async () => load(await api.login(id)), tr('授权已保存。', 'Authorization saved.'))
      .finally(() => setAuthorizing(false));
  }
  function save(enabled) {
    act(async () => load(await api.save({ enabled, rows: enabled ? rows : config.rows })),
      enabled ? tr('已应用，下次启动或续接时生效。', 'Applied to future launches and resumes.')
        : tr('已恢复原配置，保留已保存的 API。', 'Original settings restored. Saved APIs retained.'));
  }
  function change(next) {
    setUsage(null);
    setRows(next);
    setNote('');
    setError('');
    setDiscard(false);
  }
  function move(from, to) {
    if (from == null || from === to || busy) return;
    const next = [...rows];
    next.splice(to, 0, ...next.splice(from, 1));
    change(next);
  }
  const original = tr('Codex 原配置', 'Original Codex settings');
  if (testing) return <Modal className="codex-providers provider-choice" title={tr('测试 API', 'Test API')}
    subtitle={testing.name + ' · ' + testing.url} close={() => setTesting(null)}>
    <ApiTest row={testing} api={api} back={() => setTesting(null)}/>
  </Modal>;
  const status = config?.enabled ? tr('路由已启用', 'Routing enabled') : tr('路由未启用', 'Routing off');
  return <Modal title={adding ? tr('添加 API 供应商', 'Add API provider') : tr('供应商路由', 'Provider routing')}
    className="codex-providers" close={dismiss}
    subtitle={adding ? tr('平台需支持 Responses API 和当前 Codex 模型。', 'Requires Responses API and your current Codex model.')
      : tr('仅影响 FlyADE 内新建和续接的会话，不改变运行中的终端。', 'Applies to new and resumed sessions in FlyADE. Running terminals stay unchanged.')}>
    {authorizing ? <CodexLogin api={api}/> : adding ? <ApiForm cancel={() => setAdding(false)} add={row => { change([...rows, row]); setAdding(false); }} /> :
      config && <fieldset disabled={busy}>
        <div className="provider-overview">
          <Terminal size={20}/><strong>Codex</strong>
          <span className={config.enabled ? 'enabled' : ''}>{status}</span>
          <span className="truncate">{tr('当前默认', 'Current default')} · {config.enabled && config.rows[0].name || original}</span>
        </div>
        <div className="provider-heading">
          <h3>{tr('使用顺序', 'Priority order')}</h3>
          <button className="button secondary" disabled={dirty} onClick={() => authorize()}>
            <Terminal size={15}/>{tr('登录 ChatGPT', 'Sign in to ChatGPT')}</button>
          <button className="button secondary" onClick={() => setAdding(true)}><Plus size={15}/>{tr('添加 API', 'Add API')}</button>
        </div>
        <div className="provider-list">
          {rows.map((row, i) => <div className={'provider-row' + (target === i ? ' drop' : '')} key={row.id}
            onDragOver={e => { if (drag.current != null) { e.preventDefault(); setTarget(i); } }}
            onDrop={e => { e.preventDefault(); move(drag.current, i); setTarget(null); drag.current = null; }}>
            <span className="provider-grip" draggable={!busy} title={tr('拖动排序', 'Drag to reorder')}
              onDragStart={e => { drag.current = i; e.dataTransfer.setData('text/plain', String(i)); }}
              onDragEnd={() => { setTarget(null); drag.current = null; }}><GripVertical size={16}/>{i + 1}</span>
            <span className="provider-icon">{row.codex ? <UserRound size={17}/> : row.url ? <KeyRound size={17}/> : <Terminal size={18}/>}</span>
            <div className="provider-name">
              <div><strong className="truncate">{row.name || original}</strong>{!i && <small>{tr('首选', 'First')}</small>}</div>
              <p className="truncate" title={row.url}>{row.codex ? tr('Codex 独立登录', 'Separate Codex login') : row.url || tr('沿用当前 CLI 登录，切换需续接', 'Current CLI login. Resume to switch.')}</p>
            </div>
            {row.url && !row.codex && <button className="button quiet" onClick={() => setTesting(row)}>{tr('测试', 'Test')}</button>}
            {row.codex && <button className="button quiet"
              onClick={() => act(async () => { setUsage(null); setUsage(await api.usage(row.id)); }, '')}>{tr('额度', 'Usage')}</button>}
            {row.codex && <button className="button quiet" disabled={dirty} onClick={() => authorize(row.id)}>{tr('重新授权', 'Reconnect')}</button>}
            {!row.url && <button className="button quiet" onClick={() => act(async () => { setUsage(null); setUsage(await api.usage()); }, '')}>{tr('额度', 'Usage')}</button>}
            <button className="icon-button" title={tr('上移', 'Move up')} aria-label={tr('上移', 'Move up')} disabled={!i} onClick={() => move(i, i - 1)}><ArrowUp size={15}/></button>
            <button className="icon-button" title={tr('下移', 'Move down')} aria-label={tr('下移', 'Move down')} disabled={i === rows.length - 1} onClick={() => move(i, i + 1)}><ArrowDown size={15}/></button>
            {row.url ? <button className="icon-button" title={tr('移除', 'Remove')} aria-label={tr('移除', 'Remove')} onClick={() => change(rows.filter(r => r !== row))}><Trash2 size={15}/></button> : <span className="provider-spacer"/>}
          </div>)}
        </div>
        <p className="provider-tip">{tr('拖动排序，首项优先。登录 ChatGPT 可单独使用 Codex 账号，添加 API 需提供 API Key。', 'Drag to reorder. Sign in to ChatGPT for a separate Codex account or add an API key.')}</p>
        <div className="provider-usage">
          <button className="button quiet" onClick={() => act(() => api.manage(), '')}>{tr('管理 ChatGPT 用量 ↗', 'Manage ChatGPT usage ↗')}</button>
        </div>
        {config.matchUnavailable && <p className="provider-tip">{tr('暂时无法核对，保留上次关联结果。', 'Unable to check sharing. Previous matches retained.')}</p>}
        {usage && <div className="provider-limits">
          <strong>{['Codex', usage.email, usage.workspace, usage.plan].filter(Boolean).join(' · ')}</strong>
          {usage.windows.map(({remaining, minutes, reset}, i) =>
            <div key={i}>
              <span>{minutes && minutes % 1440 === 0 ? minutes / 1440 + tr(' 天', 'd') :
                minutes && minutes % 60 === 0 ? minutes / 60 + tr(' 小时', 'h') : minutes ? minutes + ' min' : 'Codex'}</span>
              <progress max="100" value={remaining}/>
              <span>{tr('剩余 ', '')}{remaining}%{tr('', ' left')}</span>
              {reset && <span>{new Date(reset * 1000).toLocaleString(localeTag(), {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}{tr(' 重置', ' reset')}</span>}
            </div>)}
          <p>{usage.windows.length ? tr('数据来自所选账号的 Codex 用量。', 'Codex usage for this account.') : tr('暂无额度数据，请在 ChatGPT 查看。', 'No limits returned. Check ChatGPT for usage.')}</p>
        </div>}
        {discard ? <div className="provider-footer">
          <strong>{tr('放弃未应用的更改？', 'Discard pending changes?')}</strong>
          <button className="button quiet" onClick={() => setDiscard(false)}>{tr('继续编辑', 'Keep editing')}</button>
          <button className="button danger" onClick={close}>{tr('放弃更改', 'Discard')}</button>
        </div> : <div className="provider-footer">
          <button className="button quiet" disabled={!config.enabled || dirty} onClick={() => save(false)}><RotateCcw size={14}/>{tr('恢复原配置', 'Restore defaults')}</button>
          <span role="status">{busy ? tr('处理中…', 'Working…') : note || (dirty ? tr('尚未应用', 'Pending changes') : '')}</span>
          {dirty && !config.enabled && <button className="button quiet" onClick={() => act(async () => load(await api.save({ enabled: false, rows })), tr('已保存。', 'Saved.'))}>{tr('仅保存', 'Save only')}</button>}
          {dirty && <button className="button quiet" onClick={() => change(config.rows)}>{tr('撤销', 'Undo')}</button>}
          <button className="button primary" disabled={config.enabled && !dirty} onClick={() => save(true)}><Check size={15}/>{tr('应用到 Codex', 'Apply to Codex')}</button>
        </div>}
      </fieldset>}
    {!adding && error && <p className="form-error" role="alert">{error}</p>}
  </Modal>;
}
