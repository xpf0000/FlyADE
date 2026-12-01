import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import metadata from '../package.json' with { type: 'json' };
import { agentLaunch, executable } from './agents.mjs';
import { systemTaskkill } from './windows.mjs';

// Muse's session protocol exposes the on-disk index without starting an agent turn.
export function listMuseSessions(cwd, env) {
  const file = executable('muse', env);
  if (!file) return Promise.resolve([]);
  const launch = agentLaunch(file, ['serve'], env);
  const batch = typeof launch.args === 'string';
  return new Promise(resolve => {
    const host = spawn(launch.file, batch ? [launch.args] : launch.args, {
      cwd, env: launch.env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, windowsVerbatimArguments: batch,
    });
    const lines = createInterface({ input: host.stdout, crlfDelay: Infinity });
    let sessions;
    let cleanup;
    let size = 0;
    const wait = setTimeout(() => done([]), 5000);
    function done(rows) {
      if (sessions) return;
      sessions = rows;
      clearTimeout(wait);
      host.stdin.end();
      lines.close();
      cleanup = setTimeout(() => {
        if (batch && host.pid) execFile(systemTaskkill(), ['/PID', String(host.pid), '/T', '/F'], { windowsHide: true }, () => {});
        else host.kill();
        host.stdout.destroy();
        resolve(sessions);
      }, 800);
      cleanup.unref();
    }
    const send = message => host.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    host.stdin.on('error', () => done([]));
    host.once('error', () => done([]));
    host.once('close', () => {
      clearTimeout(wait);
      clearTimeout(cleanup);
      lines.close();
      resolve(sessions ?? []);
    });
    host.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) done([]);
    });
    lines.on('line', line => {
      if (sessions) return;
      let response;
      try { response = JSON.parse(line); } catch { return; }
      if (response?.jsonrpc !== '2.0') return;
      if (response.id === 1) {
        if (!response.result) return done([]);
        send({ method: 'initialized' });
        send({ id: 2, method: 'session/list', params: { workspaceRoot: cwd, limit: 100 } });
      }
      if (response.id === 2) done(Array.isArray(response.result?.sessions) ? response.result.sessions : []);
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'flycode', version: metadata.version } } });
  });
}
