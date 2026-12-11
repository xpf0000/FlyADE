import { closeSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { prepareMuseAttention } from './attention-muse.mjs';
import { prepareZcodeAttention } from './attention-zcode.mjs';

const command = reason => `printf '%s\\n' ${reason} >> "$FLYADE_AGENT_EVENTS"`;
const writeJSON = (file, value) => writeFileSync(file, JSON.stringify(value), { mode: 0o600 });

function hookConfig(flag, path, events) {
  return {
    args: [flag, path],
    env: {
      FLYADE_AGENT_EVENTS: process.platform === 'win32' ? events.replaceAll('\\', '/') : events,
      FLYADE_AGENT_CONFIG: path,
    },
  };
}

function claudeConfig(folder, events, { delivery } = {}) {
  const settings = join(folder, 'settings.json');
  const hook = (reason, matcher) => ({
    ...(matcher ? { matcher } : {}),
    hooks: [{ type: 'command', command: command(reason), timeout: 2 }],
  });
  writeJSON(settings, { hooks: {
    Stop: [hook('completed')],
    UserPromptSubmit: [hook('clear')],
    PermissionRequest: [hook('approval', '^(?!AskUserQuestion$).*$')],
    PreToolUse: [hook('input', 'AskUserQuestion')],
    Notification: [hook('input', 'elicitation_dialog|elicitation_url_dialog')],
  } });
  const config = hookConfig('--settings', settings, events);
  if (delivery) {
    const mcp = join(folder, 'delivery-mcp.json');
    writeJSON(mcp, { mcpServers: { 'flyade-delivery': {
      type: 'http',
      url: '${FLYADE_DELIVERY_MCP_URL}',
      headers: { Authorization: 'Bearer ${FLYADE_DELIVERY_MCP_TOKEN}' },
    } } });
    config.args.push('--mcp-config', mcp);
    config.env.FLYADE_DELIVERY_MCP_CONFIG = mcp;
  }
  return config;
}

function copilotConfig(folder, events) {
  writeJSON(join(folder, 'plugin.json'), { name: 'flyade-attention', version: '1.0.0' });
  const hookDir = join(folder, 'hooks');
  mkdirSync(hookDir);
  const hook = (reason, matcher) => ({
    type: 'command',
    ...(matcher ? { matcher } : {}),
    bash: command(reason),
    powershell: `Add-Content -LiteralPath $env:FLYADE_AGENT_EVENTS -Value '${reason}'`,
    timeoutSec: 2,
  });
  writeJSON(join(hookDir, 'hooks.json'), { version: 1, hooks: {
    agentStop: [hook('completed')],
    userPromptSubmitted: [hook('clear')],
    notification: [hook('approval', 'permission_prompt'), hook('input', 'elicitation_dialog')],
  } });
  return hookConfig('--plugin-dir', folder, events);
}

const configure = { claude: claudeConfig, copilot: copilotConfig, zcode: prepareZcodeAttention, muse: prepareMuseAttention };

export async function antigravityBellEnabled(env) {
  const root = env.GEMINI_HOME || join(env.HOME || env.USERPROFILE || homedir(), '.gemini');
  try {
    const settings = await readFile(join(root, 'antigravity-cli', 'settings.json'), 'utf8');
    return JSON.parse(settings.replace(/^\uFEFF/, '')).notifications === true;
  } catch {
    return false;
  }
}

export async function agentNotifications(agent, temp, receive, context) {
  if (!Object.hasOwn(configure, agent)) return null;
  let folder;
  let watcher;
  const remove = () => {
    try { if (folder) rmSync(folder, { recursive: true, force: true }); }
    catch { /* Cleanup can race with a hook process exiting. */ }
  };
  try {
    folder = mkdtempSync(join(temp, 'flyade-agent-'));
    const events = join(folder, 'events');
    writeFileSync(events, '', { mode: 0o600 });
    const config = await configure[agent](folder, events, context);
    if (!config) {
      remove();
      return null;
    }

    let offset = 0;
    let partial = '';
    const read = () => {
      let file;
      try {
        const length = statSync(events).size - offset;
        if (length <= 0 || length > 8192) return;
        file = openSync(events, 'r');
        const chunk = Buffer.alloc(length);
        const bytes = readSync(file, chunk, 0, length, offset);
        offset += bytes;
        const lines = (partial + chunk.toString('ascii', 0, bytes)).split('\n');
        partial = lines.pop().slice(0, 16);
        for (const line of lines) {
          const reason = line.replace(/\r$/, '');
          if (/^(approval|input|completed|failed|clear)$/.test(reason)) receive(reason);
        }
      } catch {
        // The terminal can exit while an event is being delivered.
      } finally {
        if (file !== undefined) closeSync(file);
      }
    };
    watcher = watch(events, { persistent: false }, read);
    watcher.on('error', () => watcher.close());
    return {
      ...config,
      dispose() {
        watcher.close();
        read();
        remove();
      },
    };
  } catch {
    watcher?.close();
    remove();
    return null;
  }
}
