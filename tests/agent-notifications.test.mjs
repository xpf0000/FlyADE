import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentNotifications } from '../desktop/agent-notifications.mjs';
import { terminalNotifications } from '../desktop/terminal-notifications.mjs';
import { agentLaunch } from '../desktop/agents.mjs';
import { systemPowerShell } from '../desktop/windows.mjs';

test('reads split OSC notifications and ignores titles, links and progress', () => {
  const received = [];
  const scan = terminalNotifications('codex', reason => received.push(reason));
  scan('Task completed\x07\x1b]0;Codex\x07\x1b]8;;https://example.com\x07\x1b]9;4;1;90\x07\x1b');
  scan(']777;notify;Codex;Approval requested');
  scan(': command\x07\x1b]777;notify;Codex;Question: choose a color\x1b');
  scan('\\\x1b]777;notify;Codex;Done\x07');
  assert.deepEqual(received, ['approval', 'input', 'completed']);
});

test('program status negotiates the protocol and tracks live requests across subagents', () => {
  const received = [];
  const answers = [];
  const scan = terminalNotifications('kimi', reason => received.push(reason), {
    reply: answer => answers.push(answer),
  });
  const status = fields => scan(`\x1b]7501;${fields}\x1b\\`);
  status('?');
  status('state=idle:app=kimi-code');
  status('state=working:app=kimi-code');
  status('state=blocked:app=kimi-code:id=worker:kind=permission');
  status('state=blocked:app=kimi-code:id=worker:kind=permission');
  status('state=blocked:app=kimi-code:kind=question');
  status('state=working:app=kimi-code');
  status('state=clear:app=kimi-code:id=worker');
  status('state=done:app=kimi-code');
  status('state=idle:app=kimi-code');
  assert.match(answers[0], /7501;\?:states=idle,working,done,blocked,error/);
  assert.deepEqual(received, ['clear', 'approval', 'input', 'approval', 'clear', 'completed']);
});

test('older Antigravity can surface an enabled bell without interpreting OSC terminators as a bell', () => {
  const received = [];
  const scan = terminalNotifications('antigravity', reason => received.push(reason), { legacyBell: true });
  scan('\x1b]0;Antigravity\x07');
  scan('\x07');
  scan('\x1b]7501;state=working:app=antigravity\x07');
  scan('\x07\x1b]7501;state=done:app=antigravity\x07');
  assert.deepEqual(received, ['update', 'clear', 'completed']);
});

test('Pi, Muse Code and Kiro report lifecycle and blocking dialogs through native program status', () => {
  for (const [agent, names] of [['pi', ['pi']], ['muse', ['muse', 'muse-code']], ['kiro', ['kiro', 'kiro-cli']]]) {
    for (const app of names) assertProgramStatus(agent, app);
  }
});

function assertProgramStatus(agent, app) {
  const received = [];
  const answers = [];
  const scan = terminalNotifications(agent, (reason, managed) => received.push([reason, managed]), {
    reply: answer => answers.push(answer),
  });
  const status = fields => scan(`\x1b]7501;${fields}:app=${app}\x1b\\`);
  scan('\x1b]7501;?\x07');
  status('state=idle');
  status('state=working');
  scan('\x1b]7501;state=blocked:app=other:kind=auth\x07');
  status('state=blocked:kind=permission');
  status('state=blocked:kind=question');
  status('state=working');
  status('state=done');
  status('state=working');
  status('state=error');
  status('state=blocked:kind=auth');
  status('state=idle');
  assert.match(answers[0], /7501;\?:states=idle,working,done,blocked,error/);
  assert.ok(answers[0].endsWith('\x07'));
  assert.deepEqual(received, ['clear', 'approval', 'input', 'clear', 'completed', 'clear', 'failed', 'auth', 'clear']
    .map(reason => [reason, true]), app);
}

test('ZCode extends existing CLI hooks and delivers attention to its own launch', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flycode-zcode-attention-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { HOME: root, USERPROFILE: root };
  const configDir = join(root, '.zcode', 'cli');
  const config = join(configDir, 'config.json');
  const customHook = { hooks: [{ type: 'command', command: 'user-command' }] };
  await mkdir(configDir, { recursive: true });
  await writeFile(config, JSON.stringify({ model: { main: 'local' }, hooks: { events: { Stop: [customHook] } } }));

  const reasons = [];
  const first = await agentNotifications('zcode', root, reason => reasons.push(reason), { env });
  assert.ok(first);
  t.after(() => first.dispose());
  const source = await readFile(config, 'utf8');
  const written = JSON.parse(source);
  assert.deepEqual(written.model, { main: 'local' });
  assert.deepEqual(written.hooks.events.Stop[0], customHook);
  assert.equal(written.hooks.events.Stop.length, 2);
  assert.equal(written.hooks.events.PreToolUse[0].matcher, '^AskUserQuestion$');

  const other = await agentNotifications('zcode', root, () => assert.fail('Events are isolated to the originating launch'), { env });
  assert.ok(other);
  t.after(() => other.dispose());
  assert.notEqual(first.env.FLYCODE_AGENT_EVENTS, other.env.FLYCODE_AGENT_EVENTS);
  assert.equal(await readFile(config, 'utf8'), source);
  await appendFile(first.env.FLYCODE_AGENT_EVENTS, 'approval\r\nunsupported\r\ninput\r\ncompleted\r\n');
  first.dispose();
  assert.deepEqual(reasons, ['approval', 'input', 'completed']);

  await writeFile(config, '{"hooks":{"enabled":false}}');
  assert.equal(await agentNotifications('zcode', root, () => {}, { env }), null);
  assert.equal(await readFile(config, 'utf8'), '{"hooks":{"enabled":false}}');
});

test('Muse Windows fallback scopes hooks to the launch and keeps existing managed hooks', {
  skip: process.platform !== 'win32',
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'flycode-muse 中文 & path-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { ...process.env, USERPROFILE: root, XDG_CONFIG_HOME: root, TMUX: '' };
  const context = { env, version: 'Muse Code 1.4.25' };
  const reasons = [];
  const adapter = await agentNotifications('muse', root, reason => reasons.push(reason), context);
  assert.ok(adapter);
  t.after(() => adapter.dispose());
  const config = adapter.env.FLYCODE_AGENT_CONFIG;
  const hooks = JSON.parse(await readFile(config, 'utf8')).hooks;
  for (const name of ['UserPromptSubmit', 'Stop', 'StopFailure']) {
    const action = hooks[name][0].hooks[0];
    const encoded = action.commandWindows.split(' ').at(-1);
    execFileSync(systemPowerShell(), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true });
  }

  const shim = join(root, 'muse.cmd');
  const check = join(root, '.muse-launcher.ps1');
  const target = join(root, 'argv.cjs');
  const forwarded = join(root, 'forwarded.json');
  await writeFile(shim, '@echo off\r\n"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -File "%~dp0.muse-launcher.ps1" %*\r\n');
  await writeFile(check, '& $env:TEST_NODE $env:TEST_SCRIPT @args\r\nexit $LASTEXITCODE\r\n');
  await writeFile(target, 'require("fs").writeFileSync(process.env.FORWARDED, JSON.stringify(process.argv.slice(2)));');
  const launch = agentLaunch(shim, [...adapter.args, 'resume'], {
    ...env, ...adapter.env, FORWARDED: forwarded, TEST_NODE: process.execPath, TEST_SCRIPT: target,
  });
  execFileSync(launch.file, [launch.args], { env: launch.env, windowsVerbatimArguments: true, windowsHide: true });
  const args = JSON.parse(await readFile(forwarded, 'utf8'));
  assert.equal(JSON.parse(args[1].slice('managed_hooks_path='.length)), config);
  assert.equal(args[2], 'resume');
  adapter.dispose();
  assert.deepEqual(reasons, ['clear', 'completed', 'failed']);

  const existing = join(root, 'muse', 'settings.json');
  await mkdir(join(root, 'muse'), { recursive: true });
  const preserved = '{"managed_hooks_path":"existing-hooks.json"}';
  await writeFile(existing, preserved);
  assert.equal(await agentNotifications('muse', root, () => {}, context), null);
  assert.equal(await readFile(existing, 'utf8'), preserved);
});

test('Claude and Copilot hooks record only fixed event kinds', { skip: process.platform === 'win32' }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'flycode-attention-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  for (const agent of ['claude', 'copilot']) {
    const received = [];
    let notify;
    const event = new Promise(resolve => { notify = resolve; });
    const adapter = await agentNotifications(agent, temp, reason => {
      received.push(reason);
      if (received.length === 2) notify();
    });
    assert.ok(adapter);
    t.after(() => adapter.dispose());
    const config = JSON.parse(await readFile(agent === 'claude' ? adapter.args[1] : join(adapter.args[1], 'hooks', 'hooks.json'), 'utf8'));
    const commands = agent === 'claude'
      ? [config.hooks.PermissionRequest[0].hooks[0].command, config.hooks.Stop[0].hooks[0].command]
      : [config.hooks.notification[0].bash, config.hooks.agentStop[0].bash];
    for (const command of commands) {
      execFileSync('/bin/sh', ['-c', command], { env: adapter.env, input: '{"message":"agent data"}' });
    }
    await Promise.race([event, new Promise((_, reject) => {
      const timeout = setTimeout(() => reject(new Error('Hook events were not delivered')), 2000);
      timeout.unref();
    })]);
    assert.deepEqual(received, ['approval', 'completed']);
    assert.equal(await readFile(adapter.env.FLYCODE_AGENT_EVENTS, 'utf8'), 'approval\ncompleted\n');
  }
});
