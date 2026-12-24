import { useEffect, useState } from 'react';
import { Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react';
import { Modal } from './dialogs.jsx';
import { t } from './i18n.mjs';
import { messages, saveMessage, watchMessages } from './messages.mjs';
import { useToast } from './toast.jsx';

export default function Messages({ project, fill }) {
  const notice = useToast();
  const [rows, setRows] = useState(() => project ? messages(project.id) : []);
  const [edit, setEdit] = useState(null);
  useEffect(() => watchMessages(() => project && setRows(messages(project.id))), [project]);
  if (!project) return <div className="inspector-body">{t('请先选择项目。')}</div>;
  const save = row => saveMessage(project.id, row, notice);
  return <div className="inspector-body message-list">
    <button className="button secondary full" onClick={() => setEdit({ text: '' })}><Plus size={15}/>{t('添加消息')}</button>
    <p>{fill ? t('点击消息填入当前终端，不会自动发送。') : t('打开终端后可点击消息填充。')}</p>
    {!rows.length && <p>{t('发送给 Agent 的消息会保存在本机，按项目显示。')}</p>}
    {rows.map(row => <article key={row.id}>
      <button className="message-text" disabled={!fill} title={t('填入终端')} onClick={() => fill(row.text)}>{row.text}</button>
      <div>
        <button className="icon-button" aria-pressed={row.pinned} title={row.pinned ? t('取消置顶') : t('置顶')}
          onClick={() => save({ ...row, pinned: !row.pinned })}>{row.pinned ? <PinOff size={14}/> : <Pin size={14}/>}</button>
        <button className="icon-button" title={t('编辑消息')} onClick={() => setEdit(row)}><Pencil size={14}/></button>
        <button className="icon-button" title={t('删除消息')} onClick={() => setEdit({ ...row, remove: true })}><Trash2 size={14}/></button>
      </div>
    </article>)}
    {edit && <Modal title={edit.remove ? t('删除消息') : edit.id ? t('编辑消息') : t('添加消息')} close={() => setEdit(null)}>
      <form className="modal-form" onSubmit={event => { event.preventDefault(); if (save(edit)) setEdit(null); }}>
        <textarea autoFocus readOnly={edit.remove} aria-label={t('消息')} rows={8} value={edit.text}
          onChange={event => setEdit({ ...edit, text: event.target.value })}/>
        <div className="modal-actions">
          <button type="button" className="button quiet" onClick={() => setEdit(null)}>{t('取消')}</button>
          <button className={edit.remove ? 'button danger' : 'button primary'} disabled={!edit.text.trim()}>{edit.remove ? t('删除消息') : t('保存')}</button>
        </div>
      </form>
    </Modal>}
  </div>;
}
