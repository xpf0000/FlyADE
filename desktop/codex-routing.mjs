import { randomUUID } from 'node:crypto';
import { createParser } from 'eventsource-parser';
import { createServer } from 'node:http';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { brotliDecompress, gunzip, inflate, zstdDecompress } from 'node:zlib';
import { promisify } from 'node:util';
import { endToEnd, providerTransport } from './provider-transport.mjs';
import { Transform } from 'node:stream';

import { codexBase } from './codex-accounts.mjs';

const native = { id: 'native' };

function apiEndpoint(url, key) {
  const endpoint = new URL(url);
  if ((endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1')) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash || /\/responses\/?$/.test(endpoint.pathname))
    throw Error('请填写 HTTPS Base URL，例如 https://api.openai.com/v1');
  if (typeof key !== 'string' || !/^[!-~]{1,8192}$/.test(key)) throw Error('请填写有效的 API Key');
  return endpoint.href.replace(/\/+$/, '');
}

async function probeApi(url, key, model, request) {
  const signal = AbortSignal.timeout(45000);
  let status;
  const failure = code => ({
    ok: false, status, code: typeof code === 'string' && /^[\w.-]{1,96}$/.test(code) && !code.includes(key)
      ? code : 'invalid_response',
  });
  try {
    const response = await request(url + '/responses', {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ model, store: false, stream: true, instructions: 'Reply only with OK.',
        input: [{ role: 'user', content: 'Hello' }] }),
    });
    status = response.status;
    let result;
    function inspect(event, type = event?.type) {
      const problem = event?.error || event?.response?.error;
      if (problem || type === 'response.failed' || type === 'error')
        return failure(problem?.code || event?.code || problem?.type || 'request_failed');
      if (type === 'response.incomplete') return failure('incomplete');
      if (response.ok && type === 'response.completed') return { ok: true, status };
    }
    const parser = createParser({ onEvent({ data, event }) {
      if (result || data === '[DONE]') return;
      const item = JSON.parse(data);
      result = inspect(item, item.type || event);
    } });
    let raw = '', size = 0;
    const decoder = new TextDecoder();
    if (!response.body) return failure('empty_response');
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 1024 * 1024) return failure('response_too_large');
      const text = decoder.decode(chunk, { stream: true });
      raw += text;
      parser.feed(text);
      if (result) return result;
    }
    parser.feed(decoder.decode() + '\n\n');
    if (result) return result;
    if (raw.trimStart().startsWith('{')) {
      const json = JSON.parse(raw);
      return inspect(json) || failure(json.status === 'completed' ? 'stream_required' : 'invalid_response');
    }
    return failure('missing_completion');
  } catch (error) {
    if (signal.aborted) return failure('timeout');
    if (error instanceof SyntaxError) return failure('invalid_response');
    return failure(error.message?.match(/net::(ERR_[A-Z0-9_]+)/)?.[1] || error.cause?.code || 'network_error');
  }
}

export function providerStore(path, storage) {
  function read() {
    try {
      const config = JSON.parse(readFileSync(path, 'utf8'));
      // Never silently promote a different account or paid endpoint on upgrade.
      if (config.host || config.rows.some(row => row.plan || row.sharedWith)) {
        if (config.rows[0]?.plan) config.enabled = false;
        config.rows = config.rows.filter(row => !row.plan);
        for (const row of config.rows) delete row.sharedWith;
        delete config.host;
        write(config);
      }
      return config;
    }
    catch (error) {
      if (error.code === 'ENOENT') return { enabled: false, rows: [native] };
      throw error;
    }
  }
  const refreshes = new Map();
  function write(config) {
    writeFileSync(path + '.tmp', JSON.stringify(config), { mode: 0o600 });
    renameSync(path + '.tmp', path);
  }
  function ensureSecure() {
    if (!storage.isEncryptionAvailable() || storage.getSelectedStorageBackend?.() === 'basic_text')
      throw Error('系统安全存储不可用，无法保存授权');
  }
  const encrypt = data => storage.encryptString(JSON.stringify(data)).toString('base64');
  const decrypt = row => JSON.parse(storage.decryptString(Buffer.from(row.secret, 'base64')));
  async function addChatGPT(login, signal, id) {
    ensureSecure();
    const account = await login();
    signal?.throwIfAborted();
    const config = read();
    const row = config.rows.find(item => {
      if (!item.codex) return false;
      const current = decrypt(item);
      return account.workspace === current.workspace && account.user === current.user;
    }) || { id: randomUUID(), codex: true, url: codexBase };
    if (id && id !== row.id) throw Error('请选择原账号及工作区，或使用新增登录。');
    const {email, workspace, plan} = account.summary;
    row.name = ['ChatGPT', email || 'OpenAI', workspace, plan, row.id.slice(0,4)].filter(Boolean).join(' · ');
    row.secret = encrypt(account);
    if (!config.rows.includes(row)) config.rows.push(row);
    write(config);
    return list();
  }

  async function codexAccount(id, run, usage = false) {
    const row = read().rows.find(item => item.id === id && item.codex);
    if (!row) throw Error('ChatGPT 账号已移除。');
    const data = decrypt(row);
    const refresh = data.expires < Date.now() + 180000;
    if (!usage && !refresh) return data;
    if (refreshes.has(id)) {
      const updated = await refreshes.get(id);
      if (!usage) return updated;
      return codexAccount(id, run, true);
    }
    const task = run({ auth: data.auth, refresh, usage }).then(next => {
      const config = read();
      const current = config.rows.find(item => item.id === id);
      if (current?.secret !== row.secret || next.workspace !== data.workspace || next.user !== data.user)
        throw Error('ChatGPT 账号已变更，请重新登录。');
      current.secret = encrypt(next);
      write(config);
      return next;
    }).finally(() => refreshes.delete(id));
    refreshes.set(id, task);
    return task;
  }

  function list() {
    const { enabled, rows } = read();
    return { enabled, rows: rows.map(({ secret, ...row }) => row) };
  }
  function save({ enabled, rows }) {
    const previous = read().rows;
    if (!Array.isArray(rows) || rows.filter(row => row.id === 'native').length !== 1 ||
        new Set(rows.map(row => row.id)).size !== rows.length) throw Error('供应商列表无效');
    const next = rows.map(({ id, name, url, key }) => {
      if (id === 'native') return native;
      const old = previous.find(row => row.id === id);
      if (old) return old;
      const endpoint = apiEndpoint(url, key);
      if (!name?.trim()) throw Error('请填写平台名称');
      if (!storage.isEncryptionAvailable() || storage.getSelectedStorageBackend?.() === 'basic_text')
        throw Error('系统安全存储不可用，无法保存密钥');
      return { id: randomUUID(), name: name.trim().slice(0, 60), url: endpoint,
        secret: storage.encryptString(key).toString('base64') };
    });
    write({ ...read(), enabled: enabled === true, rows: next });
    return list();
  }
  async function keyFor(id) {
    const row = read().rows.find(row => row.id === id);
    if (row?.codex || !row?.secret) throw Error('API 已移除');
    return storage.decryptString(Buffer.from(row.secret, 'base64'));
  }
  async function testApi({ id, draft, model }, request) {
    if (typeof model !== 'string' || !model.trim() || model.length > 200) throw Error('请填写测试模型');
    // A saved key must always stay paired with its stored endpoint.
    const row = id ? read().rows.find(item => item.id === id) : draft;
    if (!row?.url || row.codex) throw Error('请选择 API 供应商');
    const key = id ? await keyFor(id) : row.key;
    return probeApi(apiEndpoint(row.url, key), key, model.trim(), request);
  }
  return { list, save, keyFor, addChatGPT, codexAccount, testApi };
}

const maxReplay = 32 * 1024 * 1024;

async function inspectJson(bytes, encoding, maxOutputLength) {
  if (!encoding || encoding === 'identity') return JSON.parse(bytes);
  const decode = {__proto__:null,zstd:zstdDecompress, gzip:gunzip, br:brotliDecompress, deflate:inflate}[encoding];
  if (typeof decode !== 'function') return;
  return JSON.parse(await promisify(decode)(bytes, {maxOutputLength}));
}

async function portable(bytes, encoding) {
  try {
    const data = await inspectJson(bytes, encoding, maxReplay);
    if (!data || typeof data !== 'object') return false;
    return !/"(?:previous_response_id|encrypted_content|file_id|item_reference|conversation|container_id)"\s*[:,}]/.test(JSON.stringify(data));
  } catch { return false; }
}

// Cache only a bounded copy for optional replay. Forward the original bytes.
function capture(req) {
  let size = 0;
  let chunks = [];
  const stream = req.pipe(new Transform({
    transform(chunk, encoding, done) {
      size += chunk.length;
      if (size > maxReplay) chunks = null;
      chunks?.push(chunk);
      done(null, chunk);
    },
  }));
  return {stream, bytes: () => stream.readableEnded && chunks ? Buffer.concat(chunks) : null,
    discard() { chunks = null; }};
}

function tunnel(socket, head, upstream) {
  const peer = upstream.socket;
  const stop = () => { socket.destroy(); peer.destroy(); };
  for (const side of [socket,peer]) {
    side.once('error',stop);
    side.once('close',stop);
  }
  if (socket.destroyed) return stop();
  const lines = ['HTTP/1.1 101 Switching Protocols'];
  for (const [key,value] of Object.entries(endToEnd(upstream.headers,true))) {
    for (const item of [value].flat()) lines.push(key + ': ' + item);
  }
  socket.write(lines.join('\r\n') + '\r\n\r\n','latin1');
  if (upstream.head.length) socket.write(upstream.head);
  if (head.length) peer.write(head);
  socket.pipe(peer).pipe(socket);
}

// Each CLI gets a short-lived credential and its own ordered snapshot.
export async function startRoute(rows, keyFor, approve, request = providerTransport(), accountFor, provider = 'openai') {
  if (!/^[a-zA-Z0-9_-]+$/.test(provider)) throw Error('无法识别原会话供应商标识。');
  const token = randomUUID();
  const prefix = '/' + token + '/v1/';
  let current = 0;
  let pending;
  async function forward(req, res, head) {
    const upgrade = head !== undefined;
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const fail = (status, message) => {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (upgrade) return res.end('HTTP/1.1 ' + status + ' Error\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message } }));
    };
    try {
      if (!req.url.startsWith(prefix) || req.headers.origin) return fail(401, 'Unauthorized');
      const suffix = req.url.slice(prefix.length);
      const path = suffix.split('?')[0];
      if (upgrade ? req.method !== 'GET' || path !== 'responses' || req.headers.upgrade?.toLowerCase() !== 'websocket'
        : !(req.method === 'GET' && path === 'models' ||
          req.method === 'POST' && ['responses','responses/compact'].includes(path))) return fail(404, 'Unsupported operation');
      const headers = endToEnd(req.headers,upgrade);
      if (req.method === 'POST' && req.headers['content-length']) headers['content-length'] = req.headers['content-length'];
      const canSwitch = !upgrade && path === 'responses' && rows[current+1] && rows[current+1].id !== 'native';
      const copy = canSwitch ? capture(req) : null;
      let body = req.method === 'POST' ? copy?.stream || req : undefined;
      for (;;) {
        const index = current;
        const row = rows[index];
        const account = row.codex ? await accountFor(row.id).catch(() => null) : null;
        if (row.codex && !account) return fail(400, 'FlyADE: 请重新登录 ChatGPT。');
        const access = account ? account.token : await Promise.resolve(keyFor(row.id)).catch(() => null);
        if (!access) return fail(400, row.codex ? 'FlyADE: 请重新授权 ChatGPT。' : 'FlyADE: 请检查 API 凭据。');
        const endpoint = row.codex ? codexBase : row.url;
        const upstream = await request(endpoint + '/' + suffix, {
          method:req.method, body, upgrade, signal:controller.signal,
          headers:{...headers, ...(account && {'chatgpt-account-id':account.workspace}), authorization:'Bearer ' + access},
        }).catch(error => {
          const code = error.message?.match(/net::(ERR_[A-Z0-9_]+)/)?.[1] || error.cause?.code || error.code;
          const detail = /^(ERR_|UND_ERR_|E)[A-Z0-9_]{1,60}$/.test(code) ? ' (' + code + ')' : '';
          fail(400, 'FlyADE: 无法连接 ' + new URL(endpoint).host + detail + '，请检查系统代理、网络和 API 地址。');
          return null;
        });
        if (!upstream) return;
        const {status,body:stream} = upstream;
        if (upstream.socket) return tunnel(res,head,upstream);
        if (status >= 300 && status < 400 && status !== 304) {
          stream.destroy();
          return fail(502,'FlyADE: 不允许重定向，请检查供应商地址。');
        }
        // A 401 would make Codex refresh its own, unrelated login.
        if (status === 401) {
          stream.destroy();
          return fail(400, row.codex ? 'FlyADE: 请重新授权 ChatGPT。' : 'FlyADE: API Key 验证失败，请检查供应商配置。');
        }
        if (upgrade) {
          stream.destroy();
          return fail(status < 300 || [400,404,405,426,501].includes(status) ? 426 : status, '');
        }
        const responseHeaders = endToEnd(upstream.headers);
        const next = rows[index + 1];
        if (copy && next && next.id !== 'native' && [402,429].includes(status) &&
            responseHeaders['content-type']?.includes('application/json')) {
          const parts = [];
          let size = 0;
          for await (const chunk of stream) {
            size += chunk.length;
            parts.push(chunk);
            if (size > 1024 * 1024) {
              res.writeHead(status,responseHeaders);
              res.write(Buffer.concat(parts));
              return await pipeline(stream,res);
            }
          }
          const bytes = Buffer.concat(parts);
          let error;
          try { error = (await inspectJson(bytes,responseHeaders['content-encoding'],1024 * 1024))?.error; } catch {}
          const replay = copy.bytes();
          if (replay && ['insufficient_quota','usage_limit_reached','billing_hard_limit_reached'].includes(error?.code ?? error?.type)
              && await portable(replay,headers['content-encoding'])) {
            if (controller.signal.aborted) return;
            if (current === index) {
              pending ??= Promise.resolve(approve(row,next)).then(ok => {
                if (ok) current = index + 1;
              }).finally(() => { pending = null; });
              await pending;
            }
            if (controller.signal.aborted) return;
            if (current === index) return fail(400,'FlyADE: 已取消切换，当前供应商额度不足。');
            delete headers['x-codex-turn-state'];
            body = replay;
            continue;
          }
          res.writeHead(status,responseHeaders);
          return res.end(bytes);
        }
        copy?.discard();
        res.writeHead(status,responseHeaders);
        res.flushHeaders();
        return await pipeline(stream,res);
      }
    } catch { fail(400, 'FlyADE: API 请求失败，请检查地址、凭据或网络。'); }
  }
  const server = createServer(forward);
  const sockets = new Set();
  server.on('upgrade',(req,socket,head) => {
    sockets.add(socket);
    socket.once('close',() => sockets.delete(socket));
    socket.once('error',() => socket.destroy());
    forward(req,socket,head);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/' + token + '/v1';
  // Codex 0.178 pins the provider ID on resume. Only override the endpoint.
  const args = ['-c', 'model_provider=' + provider];
  if (provider === 'openai') args.push('-c', 'openai_base_url=' + base);
  else {
    const prefix = 'model_providers.' + provider + '.';
    for (const field of ['name=FlyADE', 'wire_api=responses', 'base_url=' + base, 'supports_websockets=true'])
      args.push('-c', prefix + field);
  }
  return { base, args, env: {},
    dispose() { server.close(); server.closeAllConnections(); for (const socket of sockets) socket.destroy(); } };
}
