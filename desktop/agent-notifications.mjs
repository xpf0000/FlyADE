import { closeSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const command = reason => `printf '%s\\n' ${reason} >> "$FLYCODE_AGENT_EVENTS"`;
const writeJSON = (file, value) => writeFileSync(file, JSON.stringify(value), { mode: 0o600 });

function claudeConfig(folder) {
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
  return { flag: '--settings', path: settings };
}

function copilotConfig(folder) {
  writeJSON(join(folder, 'plugin.json'), { name: 'flycode-attention', version: '1.0.0' });
  const hookDir = join(folder, 'hooks');
  mkdirSync(hookDir);
  const hook = (reason, matcher) => ({
    type: 'command',
    ...(matcher ? { matcher } : {}),
    bash: command(reason),
    powershell: `Add-Content -LiteralPath $env:FLYCODE_AGENT_EVENTS -Value '${reason}'`,
    timeoutSec: 2,
  });
  writeJSON(join(hookDir, 'hooks.json'), { version: 1, hooks: {
    agentStop: [hook('completed')],
    userPromptSubmitted: [hook('clear')],
    notification: [hook('approval', 'permission_prompt'), hook('input', 'elicitation_dialog')],
  } });
  return { flag: '--plugin-dir', path: folder };
}

const configure = { claude: claudeConfig, copilot: copilotConfig };

export async function antigravityBellEnabled(env) {
  const root = env.GEMINI_HOME || join(env.HOME || env.USERPROFILE || homedir(), '.gemini');
  try {
    const settings = await readFile(join(root, 'antigravity-cli', 'settings.json'), 'utf8');
    return JSON.parse(settings.replace(/^\uFEFF/, '')).notifications === true;
  } catch {
    return false;
  }
}

export function agentNotifications(agent, temp, receive) {
  if (!Object.hasOwn(configure, agent)) return null;
  let folder;
  let watcher;
  const remove = () => {
    try { if (folder) rmSync(folder, { recursive: true, force: true }); }
    catch { /* Cleanup can race with a hook process exiting. */ }
  };
  try {
    folder = mkdtempSync(join(temp, 'flycode-agent-'));
    const config = configure[agent](folder);
    const events = join(folder, 'events');
    writeFileSync(events, '', { mode: 0o600 });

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
          if (/^(approval|input|completed|clear)$/.test(reason)) receive(reason);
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
      args: [config.flag, config.path],
      env: {
        FLYCODE_AGENT_EVENTS: process.platform === 'win32' ? events.replaceAll('\\', '/') : events,
        FLYCODE_AGENT_CONFIG: config.path,
      },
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
