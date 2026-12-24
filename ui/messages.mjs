const key = project => 'flyade.messages.' + project;
const changed = new EventTarget();

export function watchMessages(refresh) {
  changed.addEventListener('change', refresh);
  return () => changed.removeEventListener('change', refresh);
}

export function messages(project) {
  return JSON.parse(localStorage.getItem(key(project)) || '[]');
}

export function saveMessage(project, { id, text, pinned, remove }, notice) {
  if (!project) return;
  try {
    const rows = messages(project);
    const prior = rows.find(row => row.id === id);
    if (id && !prior) return;
    if (!remove && !text?.trim()) return;
    const next = rows.filter(row => row !== prior);
    if (!remove) next.unshift({ id: id || crypto.randomUUID(), text, pinned: pinned ?? false });
    next.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    localStorage.setItem(key(project), JSON.stringify(next));
    changed.dispatchEvent(new Event('change'));
    return true;
  } catch (error) {
    notice(error.message, true);
    return false;
  }
}

// Track ordinary Agent prompt edits. Discard uncertain lines (history, completion,
// or unsupported cursor movement) instead of storing terminal control sequences.
export function promptBuffer(send) {
  let left = '', right = '', unknown = false;
  return (data, submit = false, paste = false) => {
    if (paste) {
      if (!unknown) left += data.replace(/\r\n?/g, '\n');
      return;
    }
    if (submit || ['\x03', '\x1b', '\x15'].includes(data)) {
      const text = left + right;
      if (submit && !unknown && text.trim()) send(text);
      left = right = '';
      unknown = false;
    } else if (unknown) return;
    else if (data === '\x7f' || data === '\b') left = left.replace(/.$/su, '');
    else if (data === '\x1b[D') {
      right = (left.match(/.$/su)?.[0] || '') + right;
      left = left.replace(/.$/su, '');
    } else if (data === '\x1b[C') {
      left += right.match(/^./su)?.[0] || '';
      right = right.replace(/^./su, '');
    } else if (data === '\x1b[3~') right = right.replace(/^./su, '');
    else if (data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~')) left += data.slice(6, -6).replace(/\r\n?/g, '\n');
    else if (/^[^\x00-\x09\x0b-\x1f\x7f]+$/u.test(data)) left += data;
    else unknown = true;
  };
}
