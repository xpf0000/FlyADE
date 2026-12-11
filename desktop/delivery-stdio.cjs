const { readFileSync } = require('node:fs');
const { delimiter, isAbsolute, join, relative } = require('node:path');
const { createInterface } = require('node:readline');

function connection(root) {
  if (typeof root !== 'string' || !isAbsolute(root)) return null;
  for (const folder of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(folder) || !/^session-[a-f0-9]{32}$/.test(relative(root, folder))) continue;
    try {
      const record = JSON.parse(readFileSync(join(folder, 'connection.json'), 'utf8'));
      if (/^http:\/\/127\.0\.0\.1:\d{1,5}\/mcp$/.test(record?.url) && /^[A-Za-z0-9_-]{43}$/.test(record?.token)) return record;
    } catch { /* The workbench may have already closed the session. */ }
  }
  return null;
}

const endpoint = connection(process.argv[2]);
let protocolVersion;

function respond(id, payload) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n');
}

function inactive(request) {
  switch (request.method) {
    case 'initialize':
      return { result: {
        protocolVersion: request.params?.protocolVersion ?? '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'flyade-delivery', version: '1.0.0' },
      } };
    case 'tools/list': return { result: { tools: [] } };
    case 'ping': return { result: {} };
    default: return { error: { code: -32601, message: 'No active FlyADE session.' } };
  }
}

async function forward(request, line) {
  const hasId = Object.hasOwn(request, 'id');
  if (request.method === 'server/discover') {
    if (hasId) respond(request.id, { error: { code: -32601, message: 'Use the MCP initialize handshake.' } });
    return;
  }
  if (!endpoint) {
    if (hasId) respond(request.id, inactive(request));
    return;
  }
  try {
    const response = await fetch(endpoint.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: 'Bearer ' + endpoint.token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(protocolVersion ? { 'MCP-Protocol-Version': protocolVersion } : {}),
      },
      body: line,
    });
    if (!response.ok) throw new Error('FlyADE delivery request failed (' + response.status + ').');
    if (!hasId) return;
    const message = await response.json();
    if (request.method === 'initialize') protocolVersion = message.result?.protocolVersion;
    process.stdout.write(JSON.stringify(message) + '\n');
  } catch (failure) {
    if (hasId) respond(request.id, { error: { code: -32000, message: failure.message } });
  }
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => {
  try {
    const request = JSON.parse(line);
    if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') return;
    void forward(request, line);
  } catch { respond(null, { error: { code: -32700, message: 'Invalid JSON-RPC message.' } }); }
});
