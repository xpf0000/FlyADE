import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { agentLaunch, detectAgents, executable, loginEnvironment } from '../desktop/agents.mjs';
import { Terminals } from '../desktop/terminals.mjs';
import { terminalPathText } from '../ui/terminal-input.mjs';

test('Windows detects a global npm agent shim and skips the Unix shim beside it', {
  skip: process.platform !== 'win32',
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'FlyCode 中文 & CLI-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cmd = join(dir, 'opencode.cmd');
  await writeFile(join(dir, 'opencode'), '#!/bin/sh\n');
  await writeFile(cmd, '@echo off\r\nif "%~1"=="--version" echo 1.2.3\r\n');
  const env = { ...process.env, PATH: '"' + dir + '"', PATHEXT: '.EXE;.BAT;.CMD' };
  assert.equal(executable('opencode', env), cmd);
  const agent = (await detectAgents(env)).find(item => item.id === 'opencode');
  assert.equal(agent.available, true);
  assert.equal(agent.version, '1.2.3');
  assert.equal(agent.initialPrompt, 'draft');
  const terminals = new Terminals();
  t.after(() => terminals.stopAll());
  const ended = once(terminals, 'end');
  terminals.start({ id: 'shim', projectId: 'project', agent: 'opencode', cwd: dir,
    ...agentLaunch(cmd, ['--version'], env) });
  assert.equal((await ended)[0].exitCode, 0);
  assert.match(terminals.snapshot('shim').chunks.map(chunk => chunk.data).join(''), /1\.2\.3/);
});

test('Windows login environment contains one PATH and retains the system PowerShell directory', {
  skip: process.platform !== 'win32',
}, async () => {
  const env = await loginEnvironment();
  assert.deepEqual(Object.keys(env).filter(key => /^path$/i.test(key)), ['PATH']);
  assert.ok(env.PATH.split(';').some(path => path.toLowerCase() ===
    dirname(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')).toLowerCase()));
});

test('Windows terminals quote paths as PowerShell literal strings', () => {
  assert.equal(terminalPathText(["D:\\项目\\O'Brien & notes.txt"], 'win32'),
    "'D:\\项目\\O''Brien & notes.txt'");
});
