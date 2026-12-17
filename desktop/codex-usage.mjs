import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { agentExecutable, agentLaunch } from './agents.mjs';

export function usageSummary(account, result) {
  if (account?.type !== 'chatgpt') throw Error('请先在 Codex 登录 ChatGPT 账号。');
  const limits = result.rateLimitsByLimitId?.codex || result.rateLimits;
  const windows = [limits?.primary, limits?.secondary].filter(item => Number.isFinite(item?.usedPercent))
    .map(({ usedPercent, windowDurationMins, resetsAt }) => ({
      remaining: Math.max(0, 100 - usedPercent), minutes: windowDurationMins, reset: resetsAt,
    }));
  return { email: account.email, workspace: account.workspaceName, plan: account.planType, windows };
}

// Read the native CLI's own quota only. The OAuth plan is a separate registration.
export async function codexUsage(env) {
  const file = agentExecutable({ id: 'codex', command: 'codex' }, env);
  if (!file) throw Error('未找到 Codex CLI');
  const launch = agentLaunch(file, ['app-server'], env);
  const script = typeof launch.args === 'string';
  const child = spawn(launch.file, script ? [launch.args] : launch.args, {
    env: launch.env, cwd: homedir(), windowsHide: true, windowsVerbatimArguments: script, stdio: ['pipe','pipe','ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      const fail = () => reject(Error('无法读取 Codex 用量，请检查 CLI 登录状态或稍后重试。'));
      timer = setTimeout(fail, 15000);
      child.on('error', fail);
      child.stdin.on('error', fail);
      child.on('exit', fail);
      function send(id, method, params) {
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      }
      let account;
      lines.on('line', line => {
        let data;
        try { data = JSON.parse(line); } catch { return; }
        if (data.method || !data.id) return;
        if (data.error) return fail();
        if (data.id === 1) {
          send(undefined, 'initialized');
          send(2, 'account/read', { refreshToken: false });
        } else if (data.id === 2) {
          account = data.result?.account;
          if (account?.type !== 'chatgpt') return reject(Error('请先在 Codex 登录 ChatGPT 账号。'));
          send(3, 'account/rateLimits/read', {});
        } else if (data.id === 3 && data.result && account) {
          resolve(usageSummary(account, data.result));
        }
      });
      send(1, 'initialize', { clientInfo: { name: 'flyade', title: 'FlyADE', version: '1.0' } });
    });
  } finally {
    clearTimeout(timer);
    lines.close();
    child.stdin.end();
    child.kill();
  }
}
