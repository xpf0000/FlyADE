import { constants } from 'node:fs';
import { lstat, mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as TOML from '@ltd/j-toml';
import { applyEdits, modify, parse } from 'jsonc-parser';
import { museConfigHome, piAgentHome, zcodeHome } from '../agents.mjs';
import { AtomicFile } from './vendor/fork/AtomicFile.mjs';
import { openRegularFile } from './vendor/fork/RegularFile.mjs';

export const CLIENTS = {
  codex: 'codex',
  claude: 'claudeCode',
  kimi: 'kimi',
  opencode: 'openCode',
  copilot: 'copilotCli',
  antigravity: 'antigravity',
  zcode: 'zcode',
  muse: 'muse',
  pi: 'pi',
  kiro: 'kiro',
};

const memoryServer = 'flyade-memory';
const utf8 = new TextDecoder('utf-8', { fatal: true });
const own = (value, key) => Object.hasOwn(value, key) ? value[key] : undefined;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const unavailable = () => { throw new Error('client_config_unavailable'); };

async function readConfig(path) {
  let file;
  try {
    file = await openRegularFile(path, constants.O_RDONLY, undefined, unavailable);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    if ((await file.stat()).size > 2 * 1024 * 1024) unavailable();
    const bytes = await file.readFile();
    if (bytes.length > 2 * 1024 * 1024) unavailable();
    return utf8.decode(bytes);
  } finally {
    await file.close();
  }
}

async function configPath(client, home, env) {
  let path;
  switch (client) {
    case 'codex': path = join(env.CODEX_HOME || join(home, '.codex'), 'config.toml'); break;
    case 'claude': path = join(env.CLAUDE_CONFIG_DIR || home, '.claude.json'); break;
    case 'kimi': path = join(env.KIMI_CODE_HOME || join(home, '.kimi-code'), 'mcp.json'); break;
    case 'antigravity': path = join(env.GEMINI_HOME || join(home, '.gemini'), 'config', 'mcp_config.json'); break;
    case 'zcode': path = join(zcodeHome(env, home), 'cli', 'config.json'); break;
    case 'muse': path = join(museConfigHome(env, home), 'settings.json'); break;
    case 'pi': path = join(piAgentHome(env, home), 'mcp.json'); break;
    case 'kiro': path = join(home, '.kiro', 'settings', 'mcp.json'); break;
    case 'copilot':
      path = join(env.COPILOT_HOME || env.COPILOT_CONFIG_DIR || join(home, '.copilot'), 'mcp-config.json');
      break;
    case 'opencode': {
      const base = env.OPENCODE_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode');
      if (env.OPENCODE_CONFIG) {
        path = env.OPENCODE_CONFIG;
        break;
      }
      const jsonc = join(base, 'opencode.jsonc');
      path = await lstat(jsonc).then(() => jsonc, error => {
        if (error.code !== 'ENOENT') throw error;
        return join(base, 'opencode.json');
      });
      break;
    }
    default: throw new Error('client_unsupported');
  }
  if (!isAbsolute(path)) unavailable();
  return path;
}

function valueForClient(client, url, token) {
  const headers = { Authorization: `Bearer ${token}` };
  if (client === 'codex') return { url, http_headers: headers };
  if (client === 'kimi') return { url, headers };
  if (client === 'muse') return { transport: 'streamable_http', mode: 'optional', url, headers };
  if (client === 'pi' || client === 'kiro') return { url, headers };
  if (client === 'antigravity') return { serverUrl: url, headers };
  if (client === 'opencode') return { type: 'remote', url, headers };
  if (client === 'copilot') return { tools: ['*'], type: 'http', url, source: 'user', headers };
  return { type: 'http', url, headers };
}

function tomlSnippet(name, value, newline = '\n') {
  const fields = Object.entries(value).map(([key, field]) => {
    const encoded = isObject(field)
      ? '{ ' + Object.entries(field).map(([name, item]) => name + ' = ' + JSON.stringify(item)).join(', ') + ' }'
      : JSON.stringify(field);
    return key + ' = ' + encoded;
  });
  return [`[mcp_servers."${name}"]`, ...fields, ''].join(newline);
}

function serverPath(client) {
  if (client === 'zcode') return ['mcp', 'servers'];
  if (client === 'opencode') return ['mcp'];
  return [['codex', 'muse'].includes(client) ? 'mcp_servers' : 'mcpServers'];
}

function emptyConfig(client) {
  if (client === 'codex') return '';
  if (client === 'muse') return '{\n  "schema_version": 1\n}\n';
  return '{}\n';
}

function parseConfig(raw, client) {
  let parsed;
  try {
    if (client === 'codex') parsed = TOML.parse(raw);
    else {
      const errors = [];
      const jsonc = client === 'opencode';
      parsed = parse(raw, errors, { allowTrailingComma: jsonc, disallowComments: !jsonc });
      if (errors.length) unavailable();
    }
    if (!isObject(parsed)) unavailable();
    const keys = serverPath(client);
    if (client === 'opencode' && isObject(parsed.mcp) && Object.hasOwn(parsed.mcp, 'servers')) keys.push('servers');
    let servers = parsed;
    for (const field of keys) {
      if (servers === undefined) break;
      if (!isObject(servers)) unavailable();
      servers = own(servers, field);
    }
    if (servers !== undefined && !isObject(servers)) unavailable();
    return { servers, keys };
  } catch {
    unavailable();
  }
}

function sameEntry(actual, expected) {
  // The TOML parser creates records with a custom prototype.
  return isDeepStrictEqual(JSON.parse(JSON.stringify(actual)), expected);
}

export function clientSnippet(client, url, token) {
  if (!Object.hasOwn(CLIENTS, client)) throw new Error('client_unsupported');
  const value = valueForClient(client, url, token);
  if (client === 'codex') return tomlSnippet(memoryServer, value);
  const servers = serverPath(client).reduceRight((entry, field) => ({ [field]: entry }), { [memoryServer]: value });
  return JSON.stringify({ ...JSON.parse(emptyConfig(client)), ...servers }, null, 2);
}

export async function isAgentServerConfigured(client, name, value, home, env) {
  try {
    const raw = await readConfig(await configPath(client, home, env));
    const servers = raw === null ? undefined : parseConfig(raw, client).servers;
    const current = servers && own(servers, name);
    return current !== undefined && sameEntry(current, value);
  } catch {
    return false;
  }
}

export async function configureAgentServer(client, name, value, home, env, { replace, onlyExisting = false } = {}) {
  try {
    const path = await configPath(client, home, env);
    const existing = await readConfig(path);
    const raw = existing ?? emptyConfig(client);
    const { servers, keys } = parseConfig(raw, client);
    const current = servers && own(servers, name);
    const conflict = () => ({ outcome: 'conflict', error_code: 'client_config_conflict', data: { path } });
    if (current !== undefined) {
      if (sameEntry(current, value)) return { outcome: 'success', data: { path, changed: false } };
      if (!replace?.(current)) return conflict();
    }
    if (onlyExisting && current === undefined) return { outcome: 'failed', error_code: 'client_config_absent' };
    const newline = raw.includes('\r\n') ? '\r\n' : '\n';
    let next;
    if (client === 'codex') {
      const snippet = tomlSnippet(name, value, newline);
      if (current === undefined) {
        next = `${raw}${raw && !raw.endsWith('\n') ? newline : ''}${raw ? newline : ''}${snippet}`;
      } else {
        const previous = tomlSnippet(name, current, newline);
        if (!raw.includes(previous)) return conflict();
        next = raw.replace(previous, () => snippet);
      }
    } else {
      next = applyEdits(raw, modify(raw, [...keys, name], value, {
        formattingOptions: { insertSpaces: true, tabSize: 2, eol: newline },
      }));
    }
    const { servers: written } = parseConfig(next, client);
    if (!written || !Object.hasOwn(written, name) || !sameEntry(written[name], value)) unavailable();
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    if (await readConfig(path) !== existing) return { outcome: 'conflict', error_code: 'client_config_conflict', data: { path } };
    await new AtomicFile().replace(path, next);
    return { outcome: 'success', data: { path, changed: true } };
  } catch (error) {
    return { outcome: 'failed', error_code: error.message === 'client_unsupported' ? error.message : 'client_config_unavailable' };
  }
}

export function isMemoryClientConfigured(client, url, token, home, env) {
  return isAgentServerConfigured(client, memoryServer, valueForClient(client, url, token), home, env);
}

export function configureMemoryClient(client, url, token, home, env) {
  return configureAgentServer(client, memoryServer, valueForClient(client, url, token), home, env);
}
