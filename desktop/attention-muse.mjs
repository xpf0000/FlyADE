import { access, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { museConfigHome } from './agents.mjs';
import { isWindowsScript } from './windows.mjs';

export async function prepareMuseAttention(folder, events, { env = process.env, version, file } = {}) {
  // Muse normally reports via OSC. Its Windows TUI can omit reports outside tmux.
  if (process.platform !== 'win32' || env.TMUX) return null;
  const [major, minor] = /(\d+)\.(\d+)\.\d+/.exec(version ?? '')?.slice(1).map(Number) ?? [];
  if (!major || (major === 1 && minor < 4)) return null;
  if (file && isWindowsScript(file)) {
    if (basename(file).toLowerCase() !== 'muse.cmd') return null;
    try { await access(join(dirname(file), '.muse-launcher.ps1')); } catch { return null; }
  }
  const settingsFile = join(museConfigHome(env, env.USERPROFILE), 'settings.json');
  let settings;
  try { settings = JSON.parse((await readFile(settingsFile, 'utf8')).replace(/^\uFEFF/, '')); }
  catch (error) { if (error.code !== 'ENOENT') return null; }
  if (settings?.managed_hooks_path || settings?.managed_hooks_env_vars?.length) return null;

  const hook = (reason, matcher) => {
    const target = events.replaceAll("'", "''");
    const script = `$ProgressPreference = 'SilentlyContinue'; Add-Content -LiteralPath '${target}' -Value '${reason}' -Encoding Ascii`;
    const command = `powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`;
    return { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command, commandWindows: command, timeout: 4 }] };
  };
  const config = join(folder, 'muse-hooks.json').replaceAll('\\', '/');
  await writeFile(config, JSON.stringify({ hooks: {
    UserPromptSubmit: [hook('clear')],
    PermissionRequest: [hook('approval')],
    PreToolUse: [hook('input', '^request_user_input$')],
    Stop: [hook('completed')],
    StopFailure: [hook('failed')],
  } }), { mode: 0o600 });
  return {
    args: ['-c', `managed_hooks_path=${JSON.stringify(config)}`],
    env: { FLYCODE_AGENT_CONFIG: config },
  };
}
