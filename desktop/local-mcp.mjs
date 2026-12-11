import { createServer } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const HOST = '127.0.0.1';
const ENDPOINT = '/mcp';
const BODY_LIMIT = 256 * 1024;

export const localMcpUrl = port => `http://${HOST}:${port}${ENDPOINT}`;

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

async function accept(req, res, server, { name, tools, authenticate, instructions, enableJsonResponse }) {
  if (req.headers.host !== `${HOST}:${server.address()?.port}` || req.headers.origin !== undefined) {
    return reject(res, 403);
  }
  if (req.url !== ENDPOINT) return reject(res, 404);
  const call = authenticate(req.headers.authorization);
  if (!call) return reject(res, 401);
  if (req.method !== 'POST') return reject(res, 405);

  let body;
  try {
    body = await readRequest(req);
  } catch (error) {
    const code = Number(error.message);
    return reject(res, [413, 415].includes(code) ? code : 400);
  }

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse });
  const mcp = new Server({ name, version: '1.0.0' }, { capabilities: { tools: {} }, instructions });
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  mcp.setRequestHandler(CallToolRequestSchema, ({ params }) => call(params.name, params.arguments ?? {}));
  res.once('close', () => { void mcp.close().catch(() => {}); });
  try {
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch {
    if (!res.headersSent) reject(res, 500);
    else res.end();
  }
}

export function listenLocalMcp({ port = 0, ...options }) {
  return new Promise((resolve, rejectStart) => {
    const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, (req, res) => {
      void accept(req, res, server, options).catch(() => {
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

export const closeLocalMcp = server => new Promise(resolve => {
  server.close(resolve);
  server.closeAllConnections();
});
