import { access, chmod, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { systemPowerShell } from './windows.mjs';

const zcodeEntry = 'apps/zcode-cli/packages/cli/dist/zcode.cjs';
const zcodeRepo = 'https://github.com/zai-org/ZCode.git';
const zcodeTag = 'v4.0.0';
const pnpm = 'pnpm@10.33.2';
export const zcodeNodeVersion = '24.14.0';
const nodeVersion = zcodeNodeVersion;
const [minimumMajor, minimumMinor] = nodeVersion.split('.');
const checkNode = `node -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(Number(major < ${minimumMajor} || (major === ${minimumMajor} && minor < ${minimumMinor})));"`;

const nativeSources = new Map([
  ['codex', 'https://chatgpt.com/codex/install'],
  ['claude', 'https://claude.ai/install'],
  ['kimi', 'https://code.kimi.com/kimi-code/install'],
  ['antigravity', 'https://antigravity.google/cli/install'],
  ['muse', 'https://dev.meta.ai/install'],
  ['pi', 'https://pi.dev/install'],
]);

export function agentInstallCommand(id, platform = process.platform, arch = process.arch, { copilotMethod = 'winget' } = {}) {
  const windows = platform === 'win32';
  let script;
  let staged = false;
  const source = nativeSources.get(id);
  if (source) {
    script = windows ? `Invoke-RestMethod -UseBasicParsing '${source}.ps1' | Invoke-Expression`
      : `curl -fsSL ${source}.sh | ${id === 'codex' || id === 'pi' ? 'sh' : 'bash'}`;
  } else if (id === 'kiro') {
    script = windows ? "Invoke-RestMethod -UseBasicParsing 'https://cli.kiro.dev/install.ps1' | Invoke-Expression"
      : 'curl -fsSL https://cli.kiro.dev/install | bash';
  } else if (id === 'copilot') {
    script = windows ? (copilotMethod === 'npm' ? "npm.cmd install -g '@github/copilot'"
      : 'winget.exe install --id GitHub.Copilot --exact --source winget') : 'curl -fsSL https://gh.io/copilot-install | bash';
  } else if (id === 'opencode') {
    staged = windows;
    script = windows ? openCodeWindows(arch) : 'curl -fsSL https://opencode.ai/v2/install | bash';
  } else if (id === 'zcode') {
    staged = true;
    script = zcodeBuild(platform, arch);
  } else {
    throw new Error('此 Agent 没有可用的安装命令。');
  }
  if (windows) {
    const lines = `$ErrorActionPreference = 'Stop'\n${script}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\n`;
    return { file: systemPowerShell(), args: ['-NoLogo', '-EncodedCommand', Buffer.from(lines, 'utf16le').toString('base64')], staged };
  }
  return { file: '/bin/bash', args: ['-e', '-o', 'pipefail', '-c', script], staged };
}

function openCodeWindows(arch) {
  const suffix = { x64: 'x64-baseline', arm64: 'arm64' }[arch];
  if (!suffix) throw new Error('OpenCode 不提供此 Windows 架构的 CLI。');
  return `$ProgressPreference = 'SilentlyContinue'
$url = 'https://opencode.ai/update/api/latest/cli/opencode/opencode-windows-${suffix}.zip'
Write-Host "Downloading OpenCode from $url"
Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile 'opencode.zip'
Write-Host 'Extracting the OpenCode CLI'
Expand-Archive -LiteralPath 'opencode.zip' -DestinationPath 'archive'
$cli = Get-ChildItem -LiteralPath 'archive' -Filter 'opencode.exe' -File -Recurse | Select-Object -First 1
if (!$cli) { throw 'The OpenCode archive does not contain opencode.exe.' }
Move-Item -LiteralPath $cli.FullName -Destination 'opencode.exe'
& '.\\opencode.exe' --version`;
}

function zcodeBuild(platform, arch) {
  const windows = platform === 'win32';
  const target = { win32: 'win', darwin: 'darwin', linux: 'linux' }[platform];
  if (!target || !['x64', 'arm64'].includes(arch)) throw new Error('ZCode 不提供此平台的自动安装。');
  const archive = `node-v${nodeVersion}-${target}-${arch}`;
  const download = `https://nodejs.org/dist/v${nodeVersion}/${archive}`;
  const runtime = windows ? `
if (!(Get-Command git.exe -ErrorAction SilentlyContinue)) { throw 'Install Git before building ZCode.' }
$nodeReady = $false
if ((Get-Command node.exe -ErrorAction SilentlyContinue) -and (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  ${checkNode}
  $nodeReady = $LASTEXITCODE -eq 0
}
if (!$nodeReady) {
  Write-Host 'Downloading Node.js ${nodeVersion} for ZCode'
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -UseBasicParsing '${download}.zip' -OutFile 'node.zip'
  Expand-Archive -LiteralPath 'node.zip' -DestinationPath '.'
  Move-Item -LiteralPath '${archive}' -Destination 'runtime'
  Remove-Item -LiteralPath 'node.zip'
  $env:PATH = (Join-Path (Get-Location) 'runtime') + ';' + $env:PATH
}` : `
command -v git >/dev/null || { printf '%s\\n' 'Install Git before building ZCode.' >&2; exit 1; }
if ! command -v node >/dev/null || ! command -v npm >/dev/null || ! ${checkNode}; then
  printf '%s\\n' 'Downloading Node.js ${nodeVersion} for ZCode'
  curl -fsSL ${download}.tar.gz -o node.tar.gz
  tar -xzf node.tar.gz
  mv '${archive}' runtime
  rm node.tar.gz
  export PATH="$PWD/runtime/bin:$PATH"
fi`;
  const clone = `git clone --depth 1 --branch ${zcodeTag} ${windows ? '-c core.longpaths=true ' : ''}${zcodeRepo} source`;
  const npm = windows ? 'npm.cmd' : 'npm';
  const commands = ['node --version', clone, 'cd source',
    `${npm} exec --yes --package=${pnpm} -- pnpm install --frozen-lockfile`,
    `${npm} exec --yes --package=${pnpm} -- pnpm --filter '@zcode/cli...' build`,
    `node ${zcodeEntry} --version`];
  const build = windows ? commands.map(command => `${command}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }`) : commands;
  return [runtime, ...build].join('\n');
}

// Publish only after the official executable or build has passed its version check.
export async function registerInstalledAgent(id, stage, bin) {
  if (id === 'opencode') {
    await rename(join(stage, 'opencode.exe'), join(bin, 'opencode.exe'));
    return;
  }
  const windows = process.platform === 'win32';
  const name = windows ? 'zcode.cmd' : 'zcode';
  const location = `../${basename(stage)}`;
  const entry = `${location}/source/${zcodeEntry}`;
  const runtime = windows ? 'runtime/node.exe' : 'runtime/bin/node';
  const portable = await access(join(stage, runtime)).then(() => true, () => false);
  const winPath = path => `%~dp0${path.replaceAll('/', '\\')}`;
  const unixPath = path => `"$(dirname "$0")/${path}"`;
  const launcher = windows ? `@echo off\r\n${portable ? `"${winPath(`${location}/${runtime}`)}"` : 'node.exe'} "${winPath(entry)}" %*\r\n`
    : `#!/bin/sh\nexec ${portable ? unixPath(`${location}/${runtime}`) : 'node'} ${unixPath(entry)} "$@"\n`;
  const temporary = join(stage, name);
  await writeFile(temporary, launcher);
  if (!windows) await chmod(temporary, 0o755);
  await rename(temporary, join(bin, name));
}
