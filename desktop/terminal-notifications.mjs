const osc = '\x1b]';
const maxSequence = 4096;
const statusAgents = new Map([
  ['kimi', ['kimi-code']],
  ['antigravity', ['antigravity']],
  ['opencode', ['opencode']],
  ['pi', ['pi']],
  ['muse', ['muse', 'muse-code']],
  ['kiro', ['kiro', 'kiro-cli']],
]);
const statusReply = '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth';
const blocked = reason => ['approval', 'input', 'auth'].includes(reason);
const requestReasons = new Map([['permission', 'approval'], ['auth', 'auth']]);

export function terminalNotifications(agent, receive, { reply, legacyBell = false } = {}) {
  let pending = '';
  let rootState = '';
  let rootReason;
  let lastStatus;
  let reported = false;
  const requests = new Map();

  function programStatus(payload, terminator) {
    const apps = statusAgents.get(agent);
    if (!apps) return;
    if (payload === '?') {
      reply?.(statusReply + terminator);
      return;
    }
    const fields = Object.fromEntries(payload.split(':').filter(field => field.includes('='))
      .map(field => [field.slice(0, field.indexOf('=')), field.slice(field.indexOf('=') + 1)]));
    const { app, state, id, kind } = fields;
    if (app && !apps.includes(app)) return;
    if (!['idle', 'working', 'done', 'blocked', 'error', 'clear'].includes(state)) return;
    reported = true;
    const reason = state === 'blocked' ? (requestReasons.get(kind) ?? 'input') : null;
    if (id) {
      if (reason && (requests.has(id) || requests.size < 64)) requests.set(id, reason);
      if (!reason) requests.delete(id);
    } else {
      if (state === 'clear') requests.clear();
      const justFinished = state === 'done' && ['working', 'blocked', 'done'].includes(rootState);
      const openCodeFinished = agent === 'opencode' && state === 'idle' && rootState === 'working';
      rootReason = reason ?? (justFinished || openCodeFinished ? 'completed' : state === 'error' ? 'failed' : null);
      rootState = state;
    }
    const next = (blocked(rootReason) ? rootReason : requests.values().next().value) ?? rootReason;
    if (next && next !== lastStatus) receive(next, true);
    if (!next && ((state === 'working' && !id) || blocked(lastStatus))) receive('clear', true);
    lastStatus = next;
  }

  function scanBell(text, from, to) {
    if (!legacyBell || reported) return;
    const bell = text.indexOf('\x07', from);
    if (bell !== -1 && bell < to) receive('update');
  }

  return data => {
    const chunk = pending + data;
    pending = '';
    let start = chunk.indexOf(osc);
    let offset = 0;
    while (start !== -1) {
      scanBell(chunk, offset, start);
      const end = /\x07|\x1b\\|\x18|\x1a|\x1b\]/g;
      end.lastIndex = start + osc.length;
      const match = end.exec(chunk);
      if (!match) {
        if (chunk.length - start <= maxSequence) pending = chunk.slice(start);
        return;
      }
      if (match.index - start <= maxSequence && (match[0] === '\x07' || match[0] === '\x1b\\')) {
        const payload = chunk.slice(start + osc.length, match.index);
        if (payload.startsWith('7501;')) programStatus(payload.slice(5), match[0]);
        else {
          const reason = notificationReason(agent, payload);
          if (reason) receive(reason);
        }
      }
      offset = match[0] === osc ? match.index : end.lastIndex;
      start = chunk.indexOf(osc, offset);
    }
    scanBell(chunk, offset, chunk.length);
    if (chunk.endsWith('\x1b')) pending = '\x1b';
  };
}

function notificationReason(agent, payload) {
  const notify = /^777;notify;([^;]+);(.+)$/s.exec(payload);
  const text = notify?.[2] ?? /^9;(?!\d+;)(.+)$/s.exec(payload)?.[1];
  if (!text?.trim()) return null;
  if (agent !== 'codex' || (notify && notify[1].toLowerCase() !== 'codex')) return 'update';
  if (/^Approval requested(?:[: ]|$)|^Codex wants to edit\b/i.test(text)) return 'approval';
  if (/^(?:Plan mode prompt|Question):/i.test(text)) return 'input';
  return 'completed';
}
