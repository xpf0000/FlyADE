import { execFile } from 'node:child_process';
import { dirname, join, normalize } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

const systemDirectory = () => join(
  process.env.SystemRoot || process.env.windir || `${process.env.SystemDrive || 'C:'}\\Windows`,
  'System32',
);

export const systemPowerShell = () => join(systemDirectory(), 'WindowsPowerShell', 'v1.0', 'powershell.exe');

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
  // Batch launchers receive only fixed option names and validated session IDs.
  // Initial prompts enter the terminal through its existing draft path.
  if (args.some(arg => !/^[a-z0-9_=\-]+$/i.test(arg))) {
    throw new Error('Windows 批处理启动器无法接收此参数。');
  }
  return {
    file: join(systemDirectory(), 'cmd.exe'),
    args: `/d /s /v:off /c ""%FLYCODE_AGENT_SCRIPT%"${args.length ? ' ' + args.join(' ') : ''}"`,
    env: { ...env, FLYCODE_AGENT_SCRIPT: file },
  };
}
