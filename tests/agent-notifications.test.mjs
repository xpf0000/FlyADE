import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentNotifications } from '../desktop/agent-notifications.mjs';
import { terminalNotifications } from '../desktop/terminal-notifications.mjs';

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

test('Claude and Copilot hooks record only fixed event kinds', { skip: process.platform === 'win32' }, async t => {
  const temp = await mkdtemp(join(tmpdir(), 'flycode-attention-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  for (const agent of ['claude', 'copilot']) {
    const received = [];
    let notify;
    const event = new Promise(resolve => { notify = resolve; });
    const adapter = agentNotifications(agent, temp, reason => {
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
