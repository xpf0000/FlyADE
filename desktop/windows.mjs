import { execFile } from 'node:child_process';
import { dirname, join, normalize } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

const systemDirectory = () => join(
  process.env.SystemRoot || process.env.windir || `${process.env.SystemDrive || 'C:'}\\Windows`,
  'System32',
);

export const systemPowerShell = () => join(systemDirectory(), 'WindowsPowerShell', 'v1.0', 'powershell.exe');
export const systemTaskkill = () => join(systemDirectory(), 'taskkill.exe');

// Adapted from FlyEnv src/shared/EnvSyncLocal.ts at a158622d (BSD 3-Clause).
const environmentScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$user = [Environment]::GetEnvironmentVariables('User')
$machine = [Environment]::GetEnvironmentVariables('Machine')
$result = @{}
foreach ($key in $machine.Keys) { $result[$key] = $machine[$key] }
foreach ($key in $user.Keys) { $result[$key] = $user[$key] }

foreach ($key in @($result.Keys)) {
  [Environment]::SetEnvironmentVariable($key, $result[$key], 'Process')
}
$result['PATH'] = (@($machine['Path'], $user['Path']) | Where-Object { $_ }) -join ';'

foreach ($key in @($result.Keys)) {
  if ($result[$key] -match '%[^%]+%') {
    $result[$key] = [Environment]::ExpandEnvironmentVariables($result[$key])
  }
}
$result | ConvertTo-Json -Compress
`;

const canonicalEnv = env => Object.fromEntries(Object.entries(env)
  .filter(([, value]) => typeof value === 'string')
  .map(([key, value]) => [key.toUpperCase(), value]));

export function windowsPathEntries(path = '') {
  return path.split(';').map(entry => entry.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
}

export async function windowsEnvironment() {
  const inherited = canonicalEnv(process.env);
  const powerShell = systemPowerShell();
  let registered = {};
  try {
    const { stdout } = await exec(powerShell, [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(environmentScript, 'utf16le').toString('base64'),
    ], {
      env: { ...inherited, PSMODULEPATH: join(dirname(powerShell), 'Modules') },
      encoding: 'utf8', windowsHide: true, timeout: 3500, maxBuffer: 1024 * 1024,
    });
    registered = canonicalEnv(JSON.parse(stdout.trim()));
  } catch {
    // An unavailable registry snapshot should not prevent local sessions from opening.
  }
  const paths = new Map();
  for (const path of [systemDirectory(), dirname(powerShell), ...windowsPathEntries(registered.PATH), ...windowsPathEntries(inherited.PATH)]) {
    const key = normalize(path).replace(/[\\/]+$/, '').toLowerCase();
    if (!paths.has(key)) paths.set(key, path);
  }
  return { ...inherited, ...registered, PATH: [...paths.values()].join(';') };
}

export function isWindowsScript(file) {
  return process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(file);
}

export function windowsScriptCommand(file, args, env) {
  // Batch launchers receive fixed options, validated IDs, and the generated settings path.
  // Initial prompts enter the terminal through its existing draft path.
  const launchArgs = args.map((arg, index) => {
    if (['--settings', '--plugin-dir'].includes(args[index - 1]) && arg === env.FLYADE_AGENT_CONFIG && !/["\r\n]/.test(arg)) {
      return '"%FLYADE_AGENT_CONFIG%"';
    }
    if (args[index - 1] === '--mcp-config' && arg === env.FLYADE_DELIVERY_MCP_CONFIG && !/["\r\n]/.test(arg)) {
      return '"%FLYADE_DELIVERY_MCP_CONFIG%"';
    }
    if (args[index - 1] === '-c' && /^mcp_servers\.flyade-delivery\.url=http:\/\/127\.0\.0\.1:\d{1,5}\/mcp$/.test(arg)
      && arg === 'mcp_servers.flyade-delivery.url=' + env.FLYADE_DELIVERY_MCP_URL) return arg;
    if (args[index - 1] === '-c' && env.FLYADE_AGENT_CONFIG
      && arg === `managed_hooks_path=${JSON.stringify(env.FLYADE_AGENT_CONFIG)}`) {
      // Muse's shim forwards through cmd and PowerShell before the native CLI reads its JSON value.
      const encoded = env.FLYADE_AGENT_CONFIG.replace(/[^0-9a-z:/_.-]/gi, character =>
        '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
      const escapedQuote = '\\'.repeat(3) + '"';
      return 'managed_hooks_path=' + escapedQuote + encoded + escapedQuote;
    }
    if (args[index - 1] === '--cd' && arg === env.FLYADE_WORKTREE_CWD && !/["\r\n]/.test(arg)) {
      return '"%FLYADE_WORKTREE_CWD%"';
    }
    if (args[index - 1] === '-c' && /^(?:openai_base_url|model_providers\.[a-zA-Z0-9_-]+\.base_url)=http:\/\/127\.0\.0\.1:\d{1,5}\/[a-f0-9-]{36}\/v1$/.test(arg)) return arg;
    if (args[0] === 'attach') {
      if (index === 1 && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(arg)) return arg;
      if (args[index - 1] === '--dir' && arg === env.FLYADE_OPENCODE_CWD && !/["\r\n]/.test(arg)) return '"%FLYADE_OPENCODE_CWD%"';
    }
    if (!/^[a-z0-9_.=\-]+$/i.test(arg)) throw new Error('Windows 批处理启动器无法接收此参数。');
    return arg;
  });
  return {
    file: join(systemDirectory(), 'cmd.exe'),
    args: `/d /s /v:off /c ""%FLYADE_AGENT_SCRIPT%"${launchArgs.length ? ' ' + launchArgs.join(' ') : ''}"`,
    env: { ...env, FLYADE_AGENT_SCRIPT: file },
  };
}
