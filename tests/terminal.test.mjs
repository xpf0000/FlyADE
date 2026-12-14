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

test('macOS local terminals use login zsh even when FlyADE inherits Bash', { skip: process.platform !== 'darwin' }, () => {
  const inherited = { SHELL: '/bin/bash', LANG: 'en_US.UTF-8' };
  assert.deepEqual(shellCommand(inherited), {
    file: '/bin/zsh', args: ['-l'], env: { ...inherited, SHELL: '/bin/zsh' },
  });
  assert.equal(inherited.SHELL, '/bin/bash');
});

test('PTY exit without a code or signal records an unknown exit code as null', async () => {
  let onExit;
  const terminal = {
    pid: 42,
    _agent: { inSocket: { destroy() {} } },
    onData() {},
    onExit(callback) { onExit = callback; },
  };
  const service = new Terminals({ spawnPty: () => terminal });
  service.start({ id: 'unknown-exit', projectId: 'p', agent: 'shell' });
  const exited = once(service, 'end');
  onExit({ exitCode: undefined, signal: undefined });
  const [event] = await exited;

  assert.equal(event.exitCode, null);
  assert.equal(service.snapshot('unknown-exit').exitCode, null);
});

test('PTY supports input, resize, Unicode, replay and exit', { timeout: 7000 }, async () => {
  const service = new Terminals();
  if (windows) {
    // PowerShell queries the cursor position. In the desktop xterm answers this.
    service.on('data', ({ id, data }) => {
      if (data.includes('\x1b[6n')) service.write(id, '\x1b[1;1R');
    });
  }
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

test('a project can run multiple agents and exceed twelve active terminals', { timeout: 15000 }, async () => {
  const service = new Terminals();
  const launch = windows ? { ...shell, file: process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/q'] } : shell;
  const entries = [
    { id: 'first', projectId: 'p', agent: 'codex' },
    { id: 'second', projectId: 'p', agent: 'codex' },
    { id: 'third', projectId: 'p', agent: 'claude' },
    ...Array.from({ length: 10 }, (_, index) => ({ id: `shell-${index}`, projectId: 'p', agent: 'shell' })),
  ];
  try {
    for (const entry of entries) service.start({ ...launch, ...entry });
    assert.equal(service.running().length, 13);
    service.start({ ...launch, ...entries[0] });
    assert.equal(service.running().length, 13);
    assert.ok(entries.every(({ id }) => service.snapshot(id)?.running));
  } finally {
    const exited = !service.running().length ? Promise.resolve() : new Promise(resolve => {
      service.on('end', () => {
        if (!service.running().length) resolve();
      });
    });
    service.stopAll();
    await exited;
    for (const { id } of entries.filter(({ id }) => service.snapshot(id))) {
      assert.equal(service.snapshot(id).running, false);
      assert.equal(service.snapshot(id).stopping, false);
      assert.equal(service.snapshot(id).userStopped, true);
    }
  }
});
