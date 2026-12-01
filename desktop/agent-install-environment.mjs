import { accessSync, constants, statSync } from 'node:fs';
import { release } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { zcodeNodeVersion } from './agent-installers.mjs';
import { executable, probeVersion } from './agents.mjs';
import { systemPowerShell } from './windows.mjs';

const windowsExtensions = { git: '.EXE', winget: '.EXE', node: '.EXE', npm: '.CMD' };

function executableFile(file) {
  if (!file || !isAbsolute(file)) return false;
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function hasGitBash(env) {
  if (env.KIMI_SHELL_PATH) return executableFile(env.KIMI_SHELL_PATH);
  const git = executable('git', { ...env, PATHEXT: '.EXE' });
  const folders = [env.ProgramFiles ?? env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.PROGRAMW6432,
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')];
  return [git && join(dirname(git), 'bash.exe'), git && join(dirname(git), '../bin/bash.exe'),
    git && join(dirname(git), '../../bin/bash.exe'), ...folders.filter(Boolean).map(path => join(path, 'Git/bin/bash.exe'))]
    .some(executableFile);
}

async function toolVersion(name, env) {
  const windows = process.platform === 'win32';
  const file = executable(name, windows ? { ...env, PATHEXT: windowsExtensions[name] } : env);
  if (!file) return null;
  try {
    return (await probeVersion(file, env, 4000)).version || null;
  } catch {
    return null;
  }
}

function versionAtLeast(version, minimum) {
  const current = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(version ?? '');
  if (!current) return false;
  const required = minimum.split('.').map(Number);
  for (const [index, component] of required.entries()) {
    const difference = Number(current[index + 1] ?? 0) - component;
    if (difference) return difference > 0;
  }
  return true;
}

export async function checkAgentInstall(id, env, {
  platform = process.platform, arch = process.arch, release: osRelease = release(),
  hasFile = executableFile, hasTool = name => Boolean(executable(name, env)),
  version = name => toolVersion(name, env), gitBash = () => hasGitBash(env),
} = {}) {
  const issues = [];
  const add = (message, ...args) => issues.push({ message, args });
  let copilotMethod;
  if (!['win32', 'darwin', 'linux'].includes(platform) || !['x64', 'arm64'].includes(arch)) {
    add('当前平台不支持此 CLI 的自动安装（{0}）。', `${platform} ${arch}`);
    return { issues };
  }

  if (platform === 'win32') {
    if (!hasFile(systemPowerShell())) add('找不到系统自带的 Windows PowerShell。');
    if (['codex', 'claude'].includes(id) && !versionAtLeast(osRelease, '10.0.17763')) add('需要 Windows 10 1809 或更新版本。');
    if (id === 'kiro' && !versionAtLeast(osRelease, '10.0.22000')) add('Kiro CLI 需要 Windows 11 或更新版本。');
    if (id === 'kimi' && !gitBash()) add('Kimi Code 需要 Git for Windows 提供的 Git Bash。若使用自定义路径，请设置 KIMI_SHELL_PATH。');
    if (id === 'copilot') {
      if (await version('winget')) copilotMethod = 'winget';
      else {
        const node = await version('node');
        if (versionAtLeast(node, '22') && await version('npm')) copilotMethod = 'npm';
        else if (node && !versionAtLeast(node, '22')) add('需要可用的 WinGet，或 Node.js 22 及以上版本和 npm。当前 Node.js 为 {0}。', node);
        else add('需要可用的 WinGet，或 Node.js 22 及以上版本和可运行的 npm。');
      }
    }
  } else {
    if (!hasFile('/bin/bash')) add('找不到安装终端所需的 {0}。', '/bin/bash');
    const tools = id === 'kiro' ? ['curl', 'unzip', platform === 'darwin' ? 'shasum' : 'sha256sum']
      : ['codex', 'pi'].includes(id) ? ['curl', 'sh', 'tar'] : id === 'claude' ? ['curl'] : ['curl', 'tar'];
    const missing = tools.filter(name => !hasTool(name));
    if (id !== 'zcode' || (missing.length && !(versionAtLeast(await version('node'), zcodeNodeVersion) && await version('npm')))) {
      for (const name of missing) add('未在 PATH 中找到 {0}。', name);
    }
    if (id === 'kimi' && !hasTool('shasum') && !hasTool('sha256sum')) add('校验 Kimi Code 安装包需要 shasum 或 sha256sum。');
    if (platform === 'darwin' && id === 'claude' && !versionAtLeast(osRelease, '22')) add('需要 macOS 13 或更新版本。');
  }
  if (id === 'zcode' && !(await version('git'))) add('无法运行 Git。请安装 Git 并确认 git --version 可用。');
  return copilotMethod ? { issues, copilotMethod } : { issues };
}
