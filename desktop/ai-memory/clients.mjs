import { constants } from 'node:fs';
import { lstat, mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as TOML from '@ltd/j-toml';
import { applyEdits, modify, parse } from 'jsonc-parser';
import { AtomicFile } from './vendor/fork/AtomicFile.mjs';
import { openRegularFile } from './vendor/fork/RegularFile.mjs';

export const CLIENTS = {
  codex: 'codex',
  claude: 'claudeCode',
  kimi: 'kimi',
  opencode: 'openCode',
  copilot: 'copilotCli',
  antigravity: 'antigravity',
};

const serverName = 'flycode-memory';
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
  if (client === 'antigravity') return { serverUrl: url, headers };
  if (client === 'opencode') return { type: 'remote', url, headers };
  if (client === 'copilot') return { tools: ['*'], type: 'http', url, source: 'user', headers };
  return { type: 'http', url, headers };
}

function tomlSnippet(value, newline = '\n') {
  const header = JSON.stringify(value.http_headers.Authorization);
  return [
    `[mcp_servers."${serverName}"]`,
    `url = ${JSON.stringify(value.url)}`,
    `http_headers = { Authorization = ${header} }`,
    '',
  ].join(newline);
}

const serverField = client => client === 'opencode' ? 'mcp' : client === 'codex' ? 'mcp_servers' : 'mcpServers';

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
    const servers = own(parsed, serverField(client));
    if (servers !== undefined && !isObject(servers)) unavailable();
    return servers;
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
  if (client === 'codex') return tomlSnippet(value);
  return JSON.stringify({ [serverField(client)]: { [serverName]: value } }, null, 2);
}

export async function isMemoryClientConfigured(client, url, token, home, env) {
  try {
    const raw = await readConfig(await configPath(client, home, env));
    const servers = raw === null ? undefined : parseConfig(raw, client);
    const current = servers && own(servers, serverName);
    return current !== undefined && sameEntry(current, valueForClient(client, url, token));
  } catch {
    return false;
  }
}

export async function configureMemoryClient(client, url, token, home, env) {
  try {
    const path = await configPath(client, home, env);
    const existing = await readConfig(path);
    const raw = existing ?? (client === 'codex' ? '' : '{}\n');
    const servers = parseConfig(raw, client);
    const value = valueForClient(client, url, token);
    const current = servers && own(servers, serverName);
    if (current !== undefined) {
      if (sameEntry(current, value)) return { outcome: 'success', data: { path, changed: false } };
      return { outcome: 'conflict', error_code: 'client_config_conflict', data: { path } };
    }
    const newline = raw.includes('\r\n') ? '\r\n' : '\n';
    const next = client === 'codex'
      ? `${raw}${raw && !raw.endsWith('\n') ? newline : ''}${raw ? newline : ''}${tomlSnippet(value, newline)}`
      : applyEdits(raw, modify(raw, [serverField(client), serverName], value, {
        formattingOptions: { insertSpaces: true, tabSize: 2, eol: newline },
      }));
    const written = parseConfig(next, client);
    if (!written || !Object.hasOwn(written, serverName) || !sameEntry(written[serverName], value)) unavailable();
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    if (await readConfig(path) !== existing) return { outcome: 'conflict', error_code: 'client_config_conflict', data: { path } };
    await new AtomicFile().replace(path, next);
    return { outcome: 'success', data: { path, changed: true } };
  } catch (error) {
    return { outcome: 'failed', error_code: error.message === 'client_unsupported' ? error.message : 'client_config_unavailable' };
  }
}
