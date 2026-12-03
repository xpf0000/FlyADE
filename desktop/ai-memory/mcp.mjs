import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { AtomicFile } from './vendor/fork/AtomicFile.mjs';
import { memoryToolResult } from './vendor/fork/MemoryEngine.mjs';
import definitions from './vendor/tools.json' with { type: 'json' };

const HOST = '127.0.0.1';
const ENDPOINT = '/mcp';
const BODY_LIMIT = 256 * 1024;

const tools = definitions.map(({ name, description, inputSchema, readOnly, risky }) => ({
  name, description, inputSchema,
  annotations: { readOnlyHint: readOnly, destructiveHint: risky, openWorldHint: false },
}));
const nameByMethod = new Map(definitions.map(({ name, method }) => [method, name]));
// Accept tool names used by the FlyEnv integration.
const methodByTool = new Map(definitions.flatMap(({ name, method }) => [
  [name, method], [`flyenv_memory_${method}`, method],
]));

export const memoryToolName = method => nameByMethod.get(method);

function authorize(req, token) {
  const authorization = Buffer.from(req.headers.authorization ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  return authorization.length === expected.length && timingSafeEqual(authorization, expected);
}

async function readRequest(req) {
  if (!/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type'] ?? '')) {
    throw new Error('415');
  }
  if (Number(req.headers['content-length']) > BODY_LIMIT) throw new Error('413');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new Error('413');
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

function reject(res, status) {
  if (status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
  if (status === 405) res.setHeader('Allow', 'POST');
  if (status === 413) res.setHeader('Connection', 'close');
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Request rejected' } }));
}

async function accept(req, res, server, token, call) {
  if (req.headers.host !== `${HOST}:${server.address()?.port}` || req.headers.origin !== undefined) {
    return reject(res, 403);
  }
  if (req.url !== ENDPOINT) return reject(res, 404);
  if (!authorize(req, token)) return reject(res, 401);
  if (req.method !== 'POST') return reject(res, 405);

  let body;
  try {
    body = await readRequest(req);
  } catch (error) {
    const code = Number(error.message);
    return reject(res, [413, 415].includes(code) ? code : 400);
  }

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const mcp = new Server({ name: 'flyade-memory', version: '1.0.0' }, { capabilities: { tools: {} } });
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  mcp.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const method = methodByTool.get(params.name);
    const result = method
      ? memoryToolResult(method, await call(method, params.arguments ?? {}))
      : { outcome: 'failed', error_code: 'invalid_method', isError: true };
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result,
      isError: result.isError,
    };
  });
  res.once('close', () => { void mcp.close().catch(() => {}); });
  try {
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch {
    if (!res.headersSent) reject(res, 500);
    else res.end();
  }
}

function listen(port, token, call) {
  return new Promise((resolve, rejectStart) => {
    const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, (req, res) => {
      void accept(req, res, server, token, call).catch(() => {
        if (!res.headersSent) reject(res, 500);
        else res.end();
      });
    });
    server.once('error', rejectStart);
    server.listen({ port, host: HOST, exclusive: true }, () => {
      server.removeListener('error', rejectStart);
      resolve(server);
    });
  });
}

const disconnect = server => new Promise(resolve => {
  server.close(resolve);
  server.closeAllConnections();
});

export class MemoryMcp {
  #server;
  #settings;
  #failure;
  #closed = false;
  #operation = Promise.resolve();

  constructor(path, settings, call) {
    this.path = path;
    this.#settings = settings;
    this.call = call;
  }

  static async open(path, call) {
    const raw = await readFile(path, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    const settings = raw === null ? { enabled: false, token: randomBytes(32).toString('base64url') } : JSON.parse(raw);
    if (typeof settings.enabled !== 'boolean' || !/^[a-zA-Z0-9_-]{43}$/.test(settings.token) ||
        (settings.port !== undefined && (!Number.isInteger(settings.port) || settings.port < 1024 || settings.port > 65535))) {
      throw new Error('memory_mcp_config_invalid');
    }
    const bridge = new MemoryMcp(path, settings, call);
    if (settings.enabled) await bridge.start();
    return bridge;
  }

  status() {
    return {
      running: Boolean(this.#server),
      url: this.#settings.port ? `http://${HOST}:${this.#settings.port}${ENDPOINT}` : null,
      tools: tools.map(tool => tool.name),
      ...(this.#failure ? { error_code: this.#failure } : {}),
    };
  }

  connection() {
    const { url } = this.status();
    if (!url) throw new Error('service_not_running');
    return { url, token: this.#settings.token };
  }

  #queue(fn) {
    const next = this.#operation.then(fn);
    this.#operation = next.catch(() => {});
    return next;
  }

  async #save(settings) {
    const bytes = JSON.stringify(settings);
    try {
      await new AtomicFile().replace(this.path, bytes);
    } catch (error) {
      if (error.outcome !== 'unknown' || await readFile(this.path, 'utf8').catch(() => null) !== bytes) throw error;
    }
    this.#settings = settings;
  }

  start() {
    return this.#queue(async () => {
      if (this.#server || this.#closed) return this.status();
      let server;
      try {
        server = await listen(this.#settings.port ?? 0, this.#settings.token, this.call);
        const next = { ...this.#settings, port: server.address().port, enabled: true };
        if (this.#settings.port !== next.port || this.#settings.enabled !== next.enabled) await this.#save(next);
        this.#server = server;
        this.#failure = undefined;
      } catch (error) {
        if (server) await disconnect(server);
        this.#failure = error.code === 'EADDRINUSE' ? 'memory_mcp_port_in_use' : 'memory_mcp_start_failed';
      }
      return this.status();
    });
  }

  stop() {
    return this.#queue(async () => {
      await this.#disconnect();
      try {
        if (this.#settings.enabled) await this.#save({ ...this.#settings, enabled: false });
        this.#failure = undefined;
      } catch {
        this.#failure = 'memory_mcp_stop_failed';
      }
      return this.status();
    });
  }

  async #disconnect() {
    if (!this.#server) return;
    await disconnect(this.#server);
    this.#server = undefined;
  }

  close() {
    this.#closed = true;
    return this.#queue(() => this.#disconnect());
  }
}
