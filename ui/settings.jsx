import { useEffect, useState } from 'react';
import { FolderOpen, Keyboard, Monitor, Moon, Sun, Trash2 } from 'lucide-react';
import { Modal } from './dialogs.jsx';
import { t } from './i18n.mjs';
import './settings.css';

const modes = [['system', '跟随系统', Monitor], ['light', '浅色', Sun], ['dark', '深色', Moon]];

function ThemeChoice({ label, value, change, disabled }) {
  return <div className="settings-options" role="group" aria-label={label}>
    {modes.map(([mode, name, Icon]) => <button type="button" key={mode} disabled={disabled}
      aria-pressed={mode === value} onClick={() => change(mode)}><Icon size={14} />{t(name)}</button>)}
  </div>;
}

function shortcutFrom(event) {
  if (!(event.metaKey || event.ctrlKey || event.altKey)) return null;
  const key = /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1] ?? (/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(event.key) ? event.key : null);
  if (!key) return null;
  const meta = navigator.platform.startsWith('Mac') ? 'Command' : 'Super';
  return [event.metaKey && meta, event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

function shortcutLabel(value) {
  const mac = navigator.platform.startsWith('Mac');
  return value.replace(/\b(?:Super|Meta|Command|CommandOrControl|Control|Ctrl|Alt|Shift)\b/g, key => ({
    Super: mac ? '⌘' : 'Win', Meta: mac ? '⌘' : 'Win', Command: '⌘', CommandOrControl: mac ? '⌘' : 'Ctrl',
    Control: mac ? '⌃' : 'Ctrl', Ctrl: mac ? '⌃' : 'Ctrl', Alt: mac ? '⌥' : 'Alt', Shift: mac ? '⇧' : 'Shift',
  }[key]));
}

export function Settings({ settings, save, close, openFolder, clearFolder, suspendShortcut }) {
  const [recording, setRecording] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removedCount, setRemovedCount] = useState(null);
  const [update, setUpdate] = useState(null);
  const updates = window.flyade.updates;

  useEffect(() => {
    let initial = true;
    const unsubscribe = updates.onChanged(state => { initial = false; setUpdate(state); });
    updates.state().then(state => { if (initial) setUpdate(state); }).catch(failure => { if (initial) setError(failure.message); });
    return () => { initial = false; unsubscribe(); };
  }, [updates]);

  useEffect(() => {
    if (!recording) return;
    const stopRecording = () => setRecording(false);
    window.addEventListener('blur', stopRecording);
    void suspendShortcut(true).catch(stopRecording);
    return () => {
      window.removeEventListener('blur', stopRecording);
      void suspendShortcut(false).catch(() => {});
    };
  }, [recording, suspendShortcut]);

  async function act(work) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await work(); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  const change = (key, value) => act(() => save({ [key]: value }));
  const reportError = failure => setError(failure.message);

  return <Modal title={t('设置')} close={close} className="settings-dialog">
    <section className="settings-section" aria-label={t('语言与外观')}>
      <h3>{t('语言与外观')}</h3>
      <div className="settings-row">
        <label htmlFor="settings-language">{t('界面语言')}</label>
        <select id="settings-language" value={settings.language} disabled={busy}
          onChange={event => change('language', event.target.value)}><option value="zh">简体中文</option><option value="en">English</option></select>
      </div>
      <div className="settings-row"><strong>{t('应用外观')}</strong>
        <ThemeChoice label={t('应用外观')} value={settings.theme} disabled={busy} change={value => change('theme', value)} />
      </div>
      <div className="settings-row"><strong>{t('终端外观')}</strong>
        <ThemeChoice label={t('终端外观')} value={settings.terminalTheme} disabled={busy} change={value => change('terminalTheme', value)} />
      </div>
    </section>
    <section className="settings-section" aria-label={t('截图')}>
      <h3>{t('截图')}</h3>
      <div className="settings-row settings-shortcut">
        <div><strong>{t('全局截图快捷键')}</strong><p>{t('FlyADE 在后台时也可使用。')}</p></div>
        <div className="settings-buttons">
          <button type="button" className="button secondary" aria-label={t('录制截图快捷键')} aria-pressed={recording} disabled={busy}
            onClick={() => setRecording(value => !value)} onBlur={() => setRecording(false)} onKeyDown={event => {
              if (!recording || event.key === 'Tab') return;
              event.preventDefault();
              event.stopPropagation();
              if (event.key === 'Escape') setRecording(false);
              else {
                const shortcut = shortcutFrom(event);
                if (shortcut) { setRecording(false); void change('shortcut', shortcut); }
              }
            }}><Keyboard size={15} />{recording ? t('按下组合键…') : settings.shortcut ? <kbd>{shortcutLabel(settings.shortcut)}</kbd> : t('设置快捷键')}</button>
          {settings.shortcut && <button type="button" className="button quiet" disabled={busy} onClick={() => change('shortcut', '')}>{t('清除快捷键')}</button>}
        </div>
      </div>
      <div className="settings-row">
        <div><strong>{t('截图文件夹')}</strong><p>{t('管理由 FlyADE 保存的截图。')}</p></div>
        <div className="settings-buttons">
          <button type="button" className="button secondary" disabled={busy} onClick={() => act(openFolder)}><FolderOpen size={15} />{t('打开文件夹')}</button>
          <button type="button" className="button quiet danger-text" disabled={busy} onClick={() => setConfirmClear(true)}><Trash2 size={14} />{t('清理截图')}</button>
        </div>
      </div>
      {confirmClear && <div className="settings-confirm" role="group" aria-label={t('确认清理截图')}>
        <p>{t('将移除截图文件夹中由 FlyADE 保存的截图。')}</p>
        <div className="settings-buttons">
          <button type="button" className="button quiet" disabled={busy} onClick={() => setConfirmClear(false)}>{t('取消')}</button>
          <button type="button" className="button danger" disabled={busy} onClick={() => act(async () => {
            const { removed } = await clearFolder();
            setConfirmClear(false);
            setRemovedCount(removed);
          })}>{t('确认清理')}</button>
        </div>
      </div>}
    </section>
    {update && <section className="settings-section" aria-label={t('应用更新')}>
      <h3>{t('应用更新')}</h3>
      <div className="settings-row">
        <div><strong>{t('当前版本 {0}', update.current)}</strong>
          <p role="status">
            {update.phase === 'checking' && t('正在检查更新…')}
            {update.phase === 'current' && t('已是最新版本。')}
            {update.phase === 'preparingUpdate' && t('正在下载应用更新…')}
            {update.phase === 'ready' && t('更新已就绪，重启即可安装。')}
            {update.phase === 'installing' && t('正在重启…')}
            {update.phase === 'available' && t('可更新至 {0}。', update.latest)}
            {update.phase === 'downloading' && t('正在下载 {0} · {1}%', update.latest, update.percent)}
            {update.phase === 'saved' && t('安装包已保存，打开后即可安装。')}
          </p>
        </div>
        <div className="settings-buttons">
          {update.phase === 'ready'
            ? <button className="button primary" onClick={() => updates.install().catch(reportError)}>{t('重启并更新')}</button>
            : <button className="button secondary" disabled={['checking', 'choosing', 'downloading', 'preparingUpdate', 'installing'].includes(update.phase)}
              onClick={() => updates.check().catch(reportError)}>{t('检查更新')}</button>}
          <button className="button quiet" onClick={() => updates.release().catch(reportError)}>{t('查看发布页')}</button>
        </div>
      </div>
      {['available', 'saved'].includes(update.phase) && <div className="settings-buttons">
        {update.phase === 'saved' && <button className="button secondary" onClick={() => updates.reveal().catch(reportError)}>{t('显示安装包')}</button>}
        {update.packages.map(name => <button className="button secondary" key={name}
          onClick={() => updates.download(name).catch(reportError)}>{t('下载 {0}', name)}</button>)}
      </div>}
      {update.phase === 'downloading' && <div className="settings-buttons">
        <progress value={update.percent} max="100" aria-label={t('下载进度')} />
        <button className="button quiet" onClick={() => updates.cancel().catch(reportError)}>{t('取消下载')}</button>
      </div>}
      {update.phase === 'preparingUpdate' && <progress value={update.percent ?? undefined} max="100" aria-label={t('下载进度')} />}
      {update.error && <p className="form-error" role="alert">{t(update.error)}</p>}
    </section>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {removedCount !== null && <p className="settings-feedback" role="status">
      {removedCount === 1 ? t('已清理 1 张截图。') : t('已清理 {0} 张截图。', removedCount)}
    </p>}
  </Modal>;
}
