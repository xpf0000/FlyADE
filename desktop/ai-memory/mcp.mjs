import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { closeLocalMcp, listenLocalMcp, localMcpUrl } from '../local-mcp.mjs';
import { AtomicFile } from './vendor/fork/AtomicFile.mjs';
import { memoryToolResult } from './vendor/fork/MemoryEngine.mjs';
import definitions from './vendor/tools.json' with { type: 'json' };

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

function authorize(header, token) {
  const authorization = Buffer.from(header ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  return authorization.length === expected.length && timingSafeEqual(authorization, expected);
}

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
      url: this.#settings.port ? localMcpUrl(this.#settings.port) : null,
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
        server = await listenLocalMcp({
          port: this.#settings.port,
          name: 'flyade-memory',
          tools,
          authenticate: header => authorize(header, this.#settings.token) ? async (name, args) => {
            const method = methodByTool.get(name);
            const result = method ? memoryToolResult(method, await this.call(method, args))
              : { outcome: 'failed', error_code: 'invalid_method', isError: true };
            return {
              content: [{ type: 'text', text: JSON.stringify(result) }],
              structuredContent: result,
              isError: result.isError,
            };
          } : null,
        });
        const next = { ...this.#settings, port: server.address().port, enabled: true };
        if (this.#settings.port !== next.port || this.#settings.enabled !== next.enabled) await this.#save(next);
        this.#server = server;
        this.#failure = undefined;
      } catch (error) {
        if (server) await closeLocalMcp(server);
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
    await closeLocalMcp(this.#server);
    this.#server = undefined;
  }

  close() {
    this.#closed = true;
    return this.#queue(() => this.#disconnect());
  }
}
