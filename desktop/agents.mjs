import { accessSync, constants, statSync } from 'node:fs';
import { access, open, readdir, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { promisify, stripVTControlCharacters } from 'node:util';
import { isWindowsScript, systemPowerShell, windowsEnvironment, windowsPathEntries, windowsScriptCommand } from './windows.mjs';

const exec = promisify(execFile);
export const agents = [
  { id: 'codex', label: 'Codex', command: 'codex', yolo: true, site: 'https://developers.openai.com/codex/cli/' },
  { id: 'claude', label: 'Claude Code', command: 'claude', yolo: true, site: 'https://code.claude.com/docs/en/quickstart' },
  { id: 'kimi', label: 'Kimi Code', command: 'kimi', yolo: true, initialPrompt: 'draft', site: 'https://moonshotai.github.io/kimi-code/' },
  { id: 'opencode', label: 'OpenCode', command: 'opencode', yolo: true, site: 'https://opencode.ai/docs/' },
  { id: 'copilot', label: 'GitHub Copilot CLI', command: 'copilot', yolo: true, initialPrompt: 'draft', site: 'https://docs.github.com/copilot/how-tos/copilot-cli' },
  { id: 'antigravity', label: 'Antigravity CLI', command: 'agy', yolo: true, site: 'https://antigravity.google/docs/cli-getting-started' },
  { id: 'zcode', label: 'ZCode', command: 'zcode', yolo: true, initialPrompt: 'draft', site: 'https://github.com/zai-org/ZCode/blob/main/apps/zcode-cli/docs/usage/01-quickstart.md' },
  { id: 'muse', label: 'Muse Code', command: 'muse', initialPrompt: 'draft', site: 'https://dev.meta.ai/docs/muse-code' },
  { id: 'pi', label: 'Pi', command: 'pi', initialPrompt: 'draft', site: 'https://pi.dev/' },
  { id: 'kiro', label: 'Kiro CLI', command: 'kiro-cli', initialPrompt: 'draft', site: 'https://kiro.dev/docs/cli/' },
];

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const openCodeId = /^ses_(?:[\da-f]{12}[\da-zA-Z]{14}|[\da-f]{64})$/;

export function validAgentNativeId(agent, id) {
  if (typeof id !== 'string') return false;
  if (agent === 'opencode') return openCodeId.test(id);
  if (agent === 'kimi') return /^(ses|session)_/.test(id) && uuid.test(id.slice(id.indexOf('_') + 1));
  if (agent === 'zcode') return /^(sess|session)_/.test(id) && uuid.test(id.slice(id.indexOf('_') + 1));
  return ['codex', 'claude', 'copilot', 'antigravity', 'muse', 'pi', 'kiro'].includes(agent) && uuid.test(id);
}

const nestedSessionVariables = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID',
  'CODEX_CI', 'CODEX_THREAD_ID', 'CODEX_MANAGED_BY_NPM', 'CODEX_SHELL', 'CODEX_INTERNAL_ORIGINATOR_OVERRIDE'];

function interactiveEnv(env) {
  const clean = { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  for (const name of nestedSessionVariables) delete clean[name];
  if (process.platform === 'win32') return clean;
  const locale = clean.LC_ALL || clean.LC_CTYPE || clean.LANG || '';
  const macFallback = process.platform === 'darwin' && /^(C|POSIX)[._-]/i.test(locale);
  if (macFallback || !/utf-?8/i.test(locale)) {
    if (clean.LC_ALL) {
      // Keep the user's locale for formatting while making the PTY's text encoding UTF-8.
      for (const category of ['LC_COLLATE', 'LC_MESSAGES', 'LC_MONETARY', 'LC_NUMERIC', 'LC_TIME']) {
        clean[category] = clean.LC_ALL;
      }
      delete clean.LC_ALL;
    }
    clean.LC_CTYPE = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
  }
  return clean;
}

export async function loginEnvironment(managedBin) {
  if (process.platform === 'win32') {
    const env = await windowsEnvironment();
    const home = env.USERPROFILE || homedir();
    const local = env.LOCALAPPDATA || join(home, 'AppData/Local');
    const paths = [managedBin, ...windowsPathEntries(env.PATH), env.CODEX_INSTALL_DIR,
      join(local, 'Programs/OpenAI/Codex/bin'), join(home, '.local/bin'),
      join(env.KIMI_INSTALL_DIR || join(home, '.kimi-code'), 'bin'), join(local, 'agy/bin'),
      join(piAgentHome(env, home), 'bin'),
      env.MUSE_INSTALL_DIR || join(local, 'Programs/muse'),
      env.PROGRAMFILES && join(env.PROGRAMFILES, 'Kiro-Cli'),
      join(local, 'Microsoft/WinGet/Links'), join(local, 'Microsoft/WindowsApps'),
      join(env.APPDATA || join(home, 'AppData/Roaming'), 'npm')];
    const uniquePaths = new Map();
    for (const path of paths.filter(path => path && isAbsolute(path))) {
      const key = path.replaceAll('/', '\\').replace(/[\\]+$/, '').toLowerCase();
      if (!uniquePaths.has(key)) uniquePaths.set(key, path);
    }
    env.PATH = [...uniquePaths.values()].join(delimiter);
    delete env.NO_COLOR;
    env.CLICOLOR ??= '1';
    return interactiveEnv(env);
  }
  const inherited = interactiveEnv(process.env);
  // Read the login shell's preference independently of the GUI launcher's terminal settings.
  delete inherited.NO_COLOR;
  const shell = inherited.SHELL || '/bin/zsh';
  if (isAbsolute(shell)) {
    try {
      const marker = '__FLYCODE_ENV__';
      const { stdout } = await exec(shell, ['-ilc', `printf '\\0${marker}\\0'; /usr/bin/env -0`], {
        env: inherited, cwd: homedir(), encoding: 'utf8', timeout: 3500, maxBuffer: 1024 * 1024,
      });
      const boundary = stdout.lastIndexOf(`\0${marker}\0`);
      if (boundary >= 0) {
        const entries = stdout.slice(boundary + marker.length + 2).split('\0')
          .filter(entry => /^[a-zA-Z_][a-zA-Z0-9_]*=/.test(entry));
        for (const entry of entries) {
          const separator = entry.indexOf('=');
          inherited[entry.slice(0, separator)] = entry.slice(separator + 1);
        }
      }
    } catch {
      // Finder may supply a minimal PATH; common install locations are included below.
    }
  }
  const extra = [
    join(homedir(), '.local/bin'), join(homedir(), '.kimi-code/bin'), join(homedir(), '.opencode/bin'),
    join(piAgentHome(inherited), 'bin'),
    join(homedir(), 'Library/PhpWebStudy/env/node/bin'),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin',
  ];
  inherited.PATH = [...new Set([managedBin, ...(inherited.PATH ?? '').split(delimiter), ...extra]
    .filter(path => path && isAbsolute(path)))].join(delimiter);
  inherited.LANG ||= 'en_US.UTF-8';
  inherited.CLICOLOR ??= '1';
  return interactiveEnv(inherited);
}

export function shellCommand(env) {
  if (process.platform === 'win32') return { file: systemPowerShell(), args: ['-NoLogo'] };
  return { file: isAbsolute(env.SHELL ?? '') ? env.SHELL : '/bin/zsh', args: ['-l'] };
}

function* executablePaths(command, env) {
  const windows = process.platform === 'win32';
  const folders = windows ? windowsPathEntries(env.PATH ?? env.Path) : (env.PATH ?? '').split(delimiter);
  const suffixes = windows ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';')
    .map(value => value.trim().toLowerCase()).filter(value => /^\.(?:com|exe|bat|cmd)$/.test(value)) : [''];
  for (const folder of folders.filter(isAbsolute)) {
    for (const suffix of suffixes) yield join(folder, command + suffix);
  }
}

export function executable(command, env) {
  for (const candidate of executablePaths(command, env)) {
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Continue through the login shell's search path.
    }
  }
  return null;
}

async function executableAsync(command, env) {
  for (const candidate of executablePaths(command, env)) {
    try {
      await access(candidate, constants.X_OK);
      if ((await stat(candidate)).isFile()) return candidate;
    } catch {
      // A missing or inaccessible PATH entry should not stop detection.
    }
  }
  return null;
}

export function agentLaunch(file, args, env) {
  return isWindowsScript(file) ? windowsScriptCommand(file, args, env) : { file, args, env };
}

export function agentExecutable(agent, env) {
  const file = executable(agent.command, env);
  if (file || agent.id !== 'zcode') return file;
  return executable(zcodeExecutableName(), env);
}

function zcodeExecutableName() {
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  return `zcode-${platform}-${process.arch}`;
}

function versionFailure(error, timeout) {
  const output = stripVTControlCharacters([error.stderr, error.stdout].filter(Boolean).join('\n')).trim().slice(0, 1000);
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return { message: '版本检测输出超过 32 KB', output };
  if (error.killed) return { message: '版本检测超过 {0} 秒', value: timeout / 1000, output };
  if (error.signal) return { message: '版本检测被信号 {0} 终止', value: error.signal, output };
  if (typeof error.code === 'number') return { message: '版本检测退出码为 {0}', value: error.code, output };
  return {
    message: '无法启动版本检测（{0}）',
    value: error.code || error.name,
    output: output || stripVTControlCharacters(error.message).slice(0, 1000),
  };
}

export async function probeVersion(file, env, timeout) {
  const launch = agentLaunch(file, ['--version'], env);
  const viaScript = typeof launch.args === 'string';
  const { stdout } = await exec(launch.file, viaScript ? [launch.args] : launch.args, {
    env: launch.env, cwd: homedir(), timeout, maxBuffer: 32768,
    windowsHide: true, windowsVerbatimArguments: viaScript,
  });
  return { version: stdout.trim().split(/\r?\n/)[0].slice(0, 120), viaScript };
}

export async function detectAgents(env) {
  const timeouts = process.platform === 'win32' ? [10000, 20000] : [3000];
  return await Promise.all(agents.map(async agent => {
    const path = await executableAsync(agent.command, env)
      ?? (agent.id === 'zcode' ? await executableAsync(zcodeExecutableName(), env) : null);
    if (!path) return { ...agent, available: false, problem: 'PATH 中找不到 {0}' };
    const probeFailures = [];
    for (const timeout of timeouts) {
      try {
        const { version, viaScript } = await probeVersion(path, env, timeout);
        return {
          ...agent, ...(viaScript ? { initialPrompt: 'draft' } : {}), available: true, version, path,
          ...(probeFailures.length ? { probeFailures } : {}),
        };
      } catch (error) {
        probeFailures.push(versionFailure(error, timeout));
      }
    }
    return { ...agent, available: false, problem: '找到可执行文件，但启动检测失败', path, probeFailures };
  }));
}

const codexOriginator = launchId => launchId ? `FlyCode-${launchId}` : 'FlyCode';

export function agentCommand(agent, { nativeId, newId, launchId, fork, resumeCwd, prompt, yolo, cwd, notifications = false } = {}) {
  if (nativeId && !validAgentNativeId(agent, nativeId)) throw new Error('请输入完整的原生会话 ID。');
  const initial = prompt ? ['--', prompt] : [];
  if (agent === 'codex') {
    const options = ['--no-alt-screen'];
    if (notifications) options.push(
      '-c', 'tui.notifications=true',
      '-c', 'tui.notification_method=osc777',
      '-c', 'tui.notification_condition=always',
    );
    if (yolo === true) options.push('--dangerously-bypass-approvals-and-sandbox');
    const override = nativeId && isAbsolute(resumeCwd ?? '') ? resumeCwd : null;
    if (override) options.push('--cd', override);
    const args = nativeId ? ['resume', ...options, nativeId] : [...options, ...initial];
    return { command: 'codex', args, env: override ? { FLYCODE_WORKTREE_CWD: override }
      : nativeId ? {} : { CODEX_INTERNAL_ORIGINATOR_OVERRIDE: codexOriginator(launchId) } };
  }
  if (agent === 'claude') {
    const args = yolo === true ? ['--dangerously-skip-permissions'] : [];
    if (nativeId) {
      args.push('--resume', nativeId);
      if (fork) {
        if (!validAgentNativeId(agent, newId)) throw new Error('请输入完整的原生会话 ID。');
        args.push('--fork-session', '--session-id', newId);
      }
    }
    else {
      if (newId && !validAgentNativeId(agent, newId)) throw new Error('请输入完整的原生会话 ID。');
      if (newId) args.push('--session-id', newId);
      args.push(...initial);
    }
    return { command: 'claude', args, env: {} };
  }
  if (agent === 'kimi') {
    const args = yolo === true ? ['--yolo'] : [];
    if (nativeId) args.push('--session', nativeId);
    // --prompt runs once and exits, with automatic tool approval.
    return { command: 'kimi', args, env: notifications ? { PI_PROGRAM_STATUS: '1' } : {}, ...(prompt && !nativeId ? { input: prompt } : {}) };
  }
  if (agent === 'opencode') {
    const args = isAbsolute(cwd ?? '') ? [cwd] : [];
    if (nativeId) args.push('--session', nativeId);
    if (prompt && !nativeId) args.push(`--prompt=${prompt}`);
    return { command: 'opencode', args, env: yolo === true ? { OPENCODE_PERMISSION: '{"*":"allow"}' } : {} };
  }
  if (agent === 'copilot') {
    const args = yolo === true ? ['--yolo'] : [];
    if (nativeId) args.push(`--resume=${nativeId}`);
    else {
      if (newId && !validAgentNativeId(agent, newId)) throw new Error('请输入完整的原生会话 ID。');
      if (newId) args.push(`--session-id=${newId}`);
    }
    // Some versions open the TUI without executing --interactive's prompt.
    return { command: 'copilot', args, env: {}, ...(prompt && !nativeId ? { input: prompt } : {}) };
  }
  if (agent === 'antigravity') {
    const args = yolo === true ? ['--dangerously-skip-permissions'] : [];
    if (nativeId) args.push('--conversation', nativeId);
    else if (prompt) args.push(`--prompt-interactive=${prompt}`);
    return { command: 'agy', args, env: notifications ? { AGY_CLI_OSC7501: 'on', AGY_CLI_OSC7501_MESSAGES: 'brief' } : {} };
  }
  if (agent === 'zcode') {
    const args = ['tui', '--mode', yolo === true ? 'yolo' : 'build'];
    if (nativeId) args.push('--resume', nativeId);
    return { command: 'zcode', args, env: {}, ...(prompt && !nativeId ? { input: prompt } : {}) };
  }
  if (agent === 'muse' || agent === 'pi' || agent === 'kiro') {
    const command = agent === 'kiro' ? 'kiro-cli' : agent;
    const args = agent === 'kiro' ? ['chat'] : [];
    if (nativeId) args.push({ muse: 'resume', pi: '--session', kiro: '--resume-id' }[agent], nativeId);
    if (agent === 'pi' && !nativeId && newId) {
      if (!validAgentNativeId(agent, newId)) throw new Error('请输入完整的原生会话 ID。');
      args.push('--session-id', newId);
    }
    return { command, args, env: {}, ...(prompt && !nativeId ? { input: prompt } : {}) };
  }
  throw new Error('请选择支持的 Agent。');
}

export function codexHome(env) {
  return env.CODEX_HOME || join(env.HOME || homedir(), '.codex');
}

export function zcodeHome(env, home = homedir()) {
  const user = process.platform === 'win32' ? env.USERPROFILE : env.HOME;
  return join(user?.trim() || home, '.zcode');
}

export function piAgentHome(env, home = homedir()) {
  return env.PI_CODING_AGENT_DIR || join(home, '.pi', 'agent');
}

export function museConfigHome(env, home = homedir()) {
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'muse');
}

function dayFolder(home, timestamp) {
  const date = new Date(timestamp);
  return join(home, 'sessions', String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'));
}

async function readMeta(file) {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!(await handle.stat()).isFile()) return null;
    const bytes = Buffer.alloc(131072);
    const { bytesRead } = await handle.read(bytes);
    const lineEnd = bytes.indexOf(10);
    if (lineEnd < 0 || lineEnd >= bytesRead) return null;
    const entry = JSON.parse(bytes.toString('utf8', 0, lineEnd));
    if (entry.type === 'session_meta') return entry.payload;
  } catch {
    // A native rollout may still be being created.
  } finally {
    await handle?.close();
  }
  return null;
}

export function isCodexSubagent(meta) {
  const identifiableChild = /sub.?agent|guardian.?review/i;
  const source = meta.source && typeof meta.source === 'object' ? Object.keys(meta.source).join(' ') : meta.source;
  return meta.parent_thread_id || identifiableChild.test(source ?? '') || identifiableChild.test(meta.thread_source ?? '');
}

export async function findCodexSession(home, cwd, startedAt, endedAt = Date.now(), { launchId, legacyEndedAt } = {}) {
  const day = 24 * 60 * 60 * 1000;
  const folders = new Set([startedAt, startedAt + day, endedAt - day, endedAt].map(time => dayFolder(home, time)));
  const matches = new Set();
  const legacyMatches = new Set();
  const originator = codexOriginator(launchId);
  for (const folder of folders) {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const candidates = entries.filter(entry => entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name));
    for (let offset = 0; offset < candidates.length; offset += 12) {
      const group = candidates.slice(offset, offset + 12);
      const records = await Promise.all(group.map(async ({ name }) => {
        const file = join(folder, name);
        if (relevantFile(file, startedAt)) return await readMeta(file);
        return null;
      }));
      for (const meta of records) {
        if (!meta || !validAgentNativeId('codex', meta.id) || meta.cwd !== cwd || isCodexSubagent(meta)) continue;
        const time = Date.parse(meta.timestamp);
        if (!(time >= startedAt && time <= endedAt)) continue;
        if (meta.originator === originator) matches.add(meta.id);
        else if (meta.originator === 'FlyCode' && time <= legacyEndedAt) legacyMatches.add(meta.id);
      }
    }
  }
  const candidates = matches.size ? matches : legacyMatches;
  return candidates.size === 1 ? [...candidates][0] : null;
}

function relevantFile(file, startedAt) {
  try {
    return statSync(file).mtimeMs >= startedAt;
  } catch {
    return false;
  }
}
