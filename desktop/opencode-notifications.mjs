import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { agentLaunch, validAgentNativeId } from './agents.mjs';
import { systemTaskkill } from './windows.mjs';

function loopbackPort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function followSession(nativeId, receive) {
  const parents = new Map();
  const requests = new Map();
  let active = nativeId;
  let running = false;
  let result = null;
  let previous = null;

  function belongsToActive(id) {
    for (let depth = 0; id && depth <= parents.size; depth++) {
      if (id === active) return true;
      id = parents.get(id);
    }
    return false;
  }

  return ({ type, properties }) => {
    if (!properties) return;
    const { info, sessionID, status, requestID } = properties;
    if (type === 'session.created' || type === 'session.updated') {
      if (info?.id && info.parentID && parents.size < 512) parents.set(info.id, info.parentID);
      if (!active && info?.id && !info.parentID) active = info.id;
      return;
    }
    if (type === 'session.status' && status?.type === 'busy' && sessionID && !parents.has(sessionID)) {
      if (sessionID !== active) requests.clear();
      active = sessionID;
      running = true;
      result = null;
    }
    if (!active && sessionID && !parents.has(sessionID)) active = sessionID;
    if (!belongsToActive(sessionID)) return;

    if (type === 'permission.asked' || type === 'question.asked') {
      if (properties.id && requests.size < 64) requests.set(properties.id, type === 'permission.asked' ? 'approval' : 'input');
    }
    if (['permission.replied', 'question.replied', 'question.rejected'].includes(type)) requests.delete(requestID);
    if (sessionID === active) {
      const error = type === 'session.error' ? properties.error
        : type === 'message.updated' && info?.role === 'assistant' ? info.error : null;
      if (error) {
        running = false;
        requests.clear();
        result = error.name === 'MessageAbortedError' ? null : 'failed';
      }
      if (running && (type === 'session.idle' || (type === 'session.status' && status?.type === 'idle'))) {
        running = false;
        result = 'completed';
      }
    }
    const next = [...requests.values()].at(-1) ?? result;
    if (next !== previous) receive(next ?? 'clear', true);
    previous = next;
  };
}

async function readEvents(url, headers, signal, onEvent, onConnect) {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 2500);
  let response;
  try {
    response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.any([signal, timeout.signal]) });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream') || !response.body) {
    await response.body?.cancel();
    return;
  }
  onConnect();
  let pending = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split('\n');
    pending = lines.pop();
    if (pending.length > 1024 * 1024) throw new Error('OpenCode event is too large');
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      try { onEvent(JSON.parse(line.slice(6))); }
      catch { /* Ignore malformed events and continue receiving. */ }
    }
  }
}

export async function openCodeNotifications(cwd, nativeId, receive) {
  const port = await loopbackPort().catch(() => null);
  if (!port) return null;
  const username = 'flycode';
  const password = randomBytes(24).toString('base64url');
  const headers = {
    authorization: 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64'),
    'x-opencode-directory': encodeURIComponent(cwd),
  };
  const url = `http://127.0.0.1:${port}`;
  const controller = new AbortController();
  const connected = Promise.withResolvers();
  const onEvent = followSession(nativeId, receive);
  async function subscribe() {
    const { signal } = controller;
    let interval = 75;
    while (!signal.aborted) {
      await readEvents(url + '/event', headers, signal, onEvent, connected.resolve).catch(() => {});
      await delay(interval, undefined, { signal, ref: false }).catch(() => {});
      interval = Math.min(1000, interval * 2);
    }
  }
  return {
    url,
    args: ['--hostname=127.0.0.1', `--port=${port}`, '--no-mdns'],
    env: { OPENCODE_SERVER_USERNAME: username, OPENCODE_SERVER_PASSWORD: password },
    request(path, options = {}, timeout = 2000) {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
      return fetch(url + path, {
        ...options, headers: { ...headers, 'content-type': 'application/json' }, redirect: 'error', signal,
      });
    },
    start() { void subscribe(); return connected.promise; },
    dispose: () => controller.abort(),
  };
}

function stopServer(processHandle) {
  if (!processHandle?.pid || processHandle.exitCode !== null || processHandle.signalCode !== null) return;
  if (process.platform === 'win32') {
    execFile(systemTaskkill(), ['/PID', String(processHandle.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    try { process.kill(-processHandle.pid, 'SIGTERM'); }
    catch { /* The process group already exited. */ }
  }
}

export async function prepareOpenCodeSession({ file, cwd, env, nativeId, prompt, receive, onPromptFailure }) {
  const observer = await openCodeNotifications(cwd, nativeId, receive);
  if (!observer) return null;
  let server;
  const dispose = () => {
    observer.dispose();
    stopServer(server);
  };
  try {
    const launch = agentLaunch(file, ['serve', ...observer.args], { ...env, ...observer.env });
    const batch = typeof launch.args === 'string';
    server = spawn(launch.file, batch ? [launch.args] : launch.args, {
      cwd, env: launch.env, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: batch,
      detached: process.platform !== 'win32',
    });
    server.unref();
    let unavailable = false;
    server.once('error', () => { unavailable = true; });
    server.once('exit', () => { unavailable = true; });
    const deadline = Date.now() + (process.platform === 'win32' ? 9000 : 6000);
    let ready = false;
    while (!unavailable && Date.now() < deadline) {
      try {
        const response = await observer.request('/global/health', {}, 700);
        ready = response.ok;
        await response.body?.cancel();
        if (ready) break;
      } catch { /* Wait for the local CLI server to start. */ }
      await delay(100);
    }
    if (!ready) throw new Error('OpenCode server did not start');

    let sessionId = nativeId;
    if (prompt && !nativeId) {
      const response = await observer.request('/session', { method: 'POST', body: '{}' }, 5500);
      const session = response.ok ? await response.json() : null;
      if (!validAgentNativeId('opencode', session?.id)) throw new Error('OpenCode session could not be created');
      sessionId = session.id;
    }
    return {
      args: ['attach', observer.url, '--dir', cwd, ...(sessionId ? ['--session', sessionId] : [])],
      env: { ...observer.env, FLYCODE_OPENCODE_CWD: cwd },
      nativeId: sessionId,
      start() {
        const ready = observer.start();
        if (!prompt || !sessionId) return;
        void Promise.race([ready, delay(1200)]).then(async () => {
          const response = await observer.request(`/session/${sessionId}/prompt_async`, {
            method: 'POST', body: JSON.stringify({ parts: [{ type: 'text', text: prompt }] }),
          }, 8000);
          await response.body?.cancel();
          if (!response.ok) onPromptFailure();
        }).catch(onPromptFailure);
      },
      dispose,
    };
  } catch {
    dispose();
    return null;
  }
}
