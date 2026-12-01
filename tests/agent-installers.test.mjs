import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agents } from '../desktop/agents.mjs';
import { agentInstallCommand } from '../desktop/agent-installers.mjs';
import { checkAgentInstall } from '../desktop/agent-install-environment.mjs';

test('each Agent has an official terminal install command', () => {
  const sources = {
    codex: 'https://chatgpt.com/codex/install.',
    claude: 'https://claude.ai/install.',
    kimi: 'https://code.kimi.com/kimi-code/install.',
    opencode: 'https://opencode.ai/',
    copilot: ['https://gh.io/copilot-install', 'winget.exe install --id GitHub.Copilot'],
    antigravity: 'https://antigravity.google/cli/install.',
    zcode: 'https://github.com/zai-org/ZCode.git',
    muse: 'https://dev.meta.ai/install.',
    pi: 'https://pi.dev/install.',
    kiro: 'https://cli.kiro.dev/install',
  };
  for (const agent of agents) {
    const source = sources[agent.id];
    const [unix, windows] = Array.isArray(source) ? source : [source, source];
    for (const [platform, source] of [['linux', unix], ['darwin', unix], ['win32', windows]]) {
      const command = agentInstallCommand(agent.id, platform, 'x64');
      const script = platform === 'win32' ? Buffer.from(command.args.at(-1), 'base64').toString('utf16le') : command.args.at(-1);
      assert.ok(script.includes(source), `${platform}: ${agent.id}`);
    }
  }
  assert.throws(() => agentInstallCommand('toString', 'win32', 'x64'));
});

test('Muse Code, Pi and Kiro CLI use the documented platform requirements', async () => {
  for (const id of ['muse', 'pi', 'kiro']) assert.ok(agents.some(agent => agent.id === id));
  const windows = { platform: 'win32', arch: 'x64', release: '10.0.19045', hasFile: () => true };
  assert.deepEqual((await checkAgentInstall('muse', {}, windows)).issues, []);
  assert.deepEqual((await checkAgentInstall('pi', {}, windows)).issues, []);
  assert.match((await checkAgentInstall('kiro', {}, windows)).issues[0].message, /Windows 11/);
  assert.deepEqual((await checkAgentInstall('kiro', {}, { ...windows, release: '10.0.22631' })).issues, []);
  const linux = { platform: 'linux', arch: 'x64', hasFile: () => true, hasTool: name => name !== 'unzip' };
  assert.deepEqual((await checkAgentInstall('kiro', {}, linux)).issues[0].args, ['unzip']);
});

test('Windows preflight checks the dependencies of each install route', async () => {
  const check = (id, versions = {}, gitBash = false) => checkAgentInstall(id, {}, {
    platform: 'win32', arch: 'x64', release: '10.0.26100', hasFile: () => true, gitBash: () => gitBash,
    version: async name => versions[name],
  });
  for (const id of ['codex', 'claude', 'opencode', 'antigravity']) {
    assert.deepEqual((await check(id)).issues, [], id);
  }
  assert.equal((await check('kimi')).issues.length, 1);
  assert.deepEqual((await check('kimi', {}, true)).issues, []);
  assert.equal((await check('zcode')).issues.length, 1);
  assert.deepEqual((await check('zcode', { git: 'git version 2.50.0' })).issues, []);
  const winget = await check('copilot', { winget: 'v1.12.0' });
  assert.deepEqual(winget, { issues: [], copilotMethod: 'winget' });
  const npm = await check('copilot', { node: 'v22.0.0', npm: '10.9.0' });
  assert.deepEqual(npm, { issues: [], copilotMethod: 'npm' });
  assert.match(Buffer.from(agentInstallCommand('copilot', 'win32', 'x64', npm).args.at(-1), 'base64').toString('utf16le'), /npm\.cmd install/);
  assert.deepEqual((await check('copilot', { node: 'v20.19.0', npm: '10.9.0' })).issues[0].args, ['v20.19.0']);
  assert.equal((await check('copilot', { node: 'v22.0.0' })).issues.length, 1);
});

test('Unix preflight checks installer tools without requiring an existing Node for ZCode', async () => {
  const available = new Set(['curl', 'tar', 'sh']);
  const context = {
    platform: 'linux', arch: 'arm64', hasFile: () => true, hasTool: name => available.has(name),
    version: async name => name === 'git' ? 'git version 2.50.0' : undefined,
  };
  assert.deepEqual((await checkAgentInstall('zcode', {}, context)).issues, []);
  available.delete('curl');
  assert.deepEqual((await checkAgentInstall('opencode', {}, context)).issues[0].args, ['curl']);
  assert.deepEqual((await checkAgentInstall('zcode', {}, context)).issues[0].args, ['curl']);
  assert.deepEqual((await checkAgentInstall('zcode', {}, {
    ...context, version: async name => ({ git: 'git version 2.50.0', node: 'v24.14.0', npm: '11.8.0' })[name],
  })).issues, []);
  available.add('curl');
  assert.deepEqual((await checkAgentInstall('antigravity', {}, context)).issues, []);
  assert.match((await checkAgentInstall('kimi', {}, context)).issues[0].message, /shasum/);
  available.add('sha256sum');
  assert.deepEqual((await checkAgentInstall('kimi', {}, context)).issues, []);
});
