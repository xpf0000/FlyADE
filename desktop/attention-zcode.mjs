import { lstat, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { applyEdits, modify, parse } from 'jsonc-parser';
import { AtomicFile } from './ai-memory/vendor/fork/AtomicFile.mjs';
import { systemPowerShell } from './windows.mjs';

const events = [
  ['UserPromptSubmit', 'clear'],
  ['PermissionRequest', 'approval', '^(?!AskUserQuestion$).*$'],
  ['PreToolUse', 'input', '^AskUserQuestion$'],
  ['Stop', 'completed'],
];
const isObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));

function hook(reason, matcher) {
  const command = process.platform === 'win32' ? systemPowerShell() : '/bin/sh';
  const args = process.platform === 'win32'
    ? ['-NoProfile', '-NonInteractive', '-Command',
      `if ($env:FLYCODE_AGENT_EVENTS -and [IO.File]::Exists($env:FLYCODE_AGENT_EVENTS)) { Add-Content -LiteralPath $env:FLYCODE_AGENT_EVENTS -Value '${reason}' -Encoding Ascii }`]
    : ['-c', `if [ -f "$FLYCODE_AGENT_EVENTS" ]; then printf '%s\\n' '${reason}' >> "$FLYCODE_AGENT_EVENTS"; fi`];
  return { ...(matcher ? { matcher } : {}), hooks: [{ type: 'process', command, args, timeoutMs: 2000 }] };
}

function withAttentionHooks(existing) {
  const errors = [];
  const config = parse(existing, errors, { allowTrailingComma: true });
  if (errors.length || !isObject(config)) return null;
  const hooks = config.hooks;
  if (hooks !== undefined && !isObject(hooks)) return null;
  if (hooks?.enabled !== undefined && hooks.enabled !== true) return null;
  if (hooks?.events !== undefined && !isObject(hooks.events)) return null;
  const options = { formattingOptions: { insertSpaces: true, tabSize: 2, eol: existing.includes('\r\n') ? '\r\n' : '\n' } };
  let next = existing;
  for (const [name, reason, matcher] of events) {
    const current = hooks?.events?.[name];
    if (current !== undefined && !Array.isArray(current)) return null;
    const entry = hook(reason, matcher);
    if (!current?.some(group => isDeepStrictEqual(group, entry))) {
      next = applyEdits(next, modify(next, ['hooks', 'events', name, -1], entry, options));
    }
  }
  return hooks?.enabled ? next : applyEdits(next, modify(next, ['hooks', 'enabled'], true, options));
}

async function readConfig(file) {
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return null;
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '{}';
    throw error;
  }
}

export async function prepareZcodeAttention(_folder, eventFile, { env = process.env } = {}) {
  // The runtime config uses os.homedir even when ZCODE_DATA_BASE_DIR redirects other ZCode data.
  const configHome = (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir();
  if (!isAbsolute(configHome)) return null;
  const file = join(configHome, '.zcode', 'cli', 'config.json');
  const existing = await readConfig(file);
  const next = existing && withAttentionHooks(existing);
  if (!next) return null;
  if (next !== existing) {
    await mkdir(dirname(file), { recursive: true });
    const latest = await readConfig(file);
    if (latest === existing) await new AtomicFile().replace(file, next);
    else if (!latest || withAttentionHooks(latest) !== latest) return null;
  }
  return { args: [], env: { FLYCODE_AGENT_EVENTS: eventFile } };
}
