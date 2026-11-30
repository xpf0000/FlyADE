import { once } from 'node:events';
import { homedir } from 'node:os';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Terminals } from '../desktop/terminals.mjs';
import { shellCommand } from '../desktop/agents.mjs';

const windows = process.platform === 'win32';
const shell = {
  ...(windows ? shellCommand(process.env) : { file: '/bin/sh', args: [] }),
  cwd: homedir(),
  env: { ...process.env, LC_ALL: 'en_US.UTF-8' },
};

test('PTY supports input, resize, Unicode, replay and exit', { timeout: 7000 }, async () => {
  const service = new Terminals();
  try {
    service.start({ id: 'first', projectId: 'p', agent: 'shell', ...shell });
    service.resize('first', 100, 30);
    const exited = once(service, 'end');
    service.write('first', windows
      ? 'Write-Output ("{0} {1}" -f $Host.UI.RawUI.WindowSize.Height, $Host.UI.RawUI.WindowSize.Width); Write-Output ("项" + "目-ok"); exit 7\r'
      : "stty size; printf '项目-%s\\n' ok; exit 7\n");
    const [event] = await exited;
    assert.equal(event.exitCode, 7);
    const replay = service.snapshot('first');
    assert.match(replay.chunks.map(chunk => chunk.data).join(''), /30 100/);
    assert.match(replay.chunks.map(chunk => chunk.data).join(''), /项目-ok/);
    assert.equal(service.running().length, 0);
  } finally {
    service.stopAll();
  }
});

test('only one agent per project can run; terminals and other projects stay available', { timeout: 7000 }, async () => {
  const service = new Terminals();
  try {
    service.start({ ...shell, id: 'first', projectId: 'p', agent: 'codex' });
    assert.throws(() => service.start({ ...shell, id: 'second', projectId: 'p', agent: 'claude' }), /仍在运行/);
    service.start({ ...shell, id: 'shell', projectId: 'p', agent: 'shell' });
    service.start({ ...shell, id: 'third', projectId: 'other', agent: 'claude' });
    assert.equal(service.running().length, 3);
  } finally {
    const exited = !service.running().length ? Promise.resolve() : new Promise(resolve => {
      service.on('end', () => {
        if (!service.running().length) resolve();
      });
    });
    service.stopAll();
    await exited;
    for (const id of ['first', 'shell', 'third']) {
      assert.equal(service.snapshot(id).running, false);
      assert.equal(service.snapshot(id).stopping, false);
      assert.equal(service.snapshot(id).userStopped, true);
    }
  }
});
