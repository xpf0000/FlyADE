import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { decodeJwt } from 'jose';
import { agentExecutable, agentLaunch } from './agents.mjs';
import { usageSummary } from './codex-usage.mjs';

export const codexBase = 'https://chatgpt.com/backend-api/codex';

export function accountIdentity(token) {
  const claims = decodeJwt(token);
  const meta = claims['https://api.openai.com/auth'];
  const workspace = meta?.chatgpt_account_id;
  const user = meta?.chatgpt_user_id || meta?.user_id || claims.sub;
  if (!workspace || !user || !claims.exp) throw Error('无法识别 ChatGPT 工作区，请重新登录。');
  return { workspace, user, expires: claims.exp * 1000 };
}

// Only the new login and its own subsequent refreshes enter this temporary home.
// No CLI session, project config or existing user login is copied.
export async function isolatedCodex(env, { auth, open, signal, refresh = false, usage = false }) {
  const file = agentExecutable({ id: 'codex', command: 'codex' }, env);
  if (!file) throw Error('未找到 Codex CLI');
  const home = await mkdtemp(join(tmpdir(), 'flyade-signin-'));
  const authFile = join(home, 'auth.json');
  const isolated = { ...env, CODEX_HOME: home };
  for (const key of Object.keys(isolated)) {
    if (/^(OPENAI_API_KEY|OPENAI_BASE_URL|CODEX_API_KEY|CODEX_ACCESS_TOKEN|CODEX_AUTH_HOME|CODEX_SQLITE_HOME)$/i.test(key)) delete isolated[key];
  }
  let child, lines, timer, exited;
  try {
    if (auth) await writeFile(authFile, auth, { mode: 0o600 });
    await writeFile(join(home, 'config.toml'), 'cli_auth_credentials_store = "file"\n');
    const launch = agentLaunch(file, ['app-server'], isolated);
    const script = typeof launch.args === 'string';
    child = spawn(launch.file, script ? [launch.args] : launch.args, {
      cwd: home, env: launch.env, windowsHide: true, windowsVerbatimArguments: script, stdio:['pipe','pipe','ignore'],
    });
    exited = new Promise(resolve => child.once('close', resolve));
    lines = createInterface({ input: child.stdout });
    const result = await new Promise((resolve, reject) => {
      const fail = () => reject(Error('Codex 登录或账号读取失败，请检查网络和 CLI 版本。'));
      const cancel = () => reject(Error('已取消 ChatGPT 登录。'));
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) return cancel();
      timer = setTimeout(() => reject(Error('Codex 请求超时，请重试。')), open ? 180000 : 35000);
      child.on('error', fail);
      child.stdin.on('error', fail);
      child.on('exit', fail);
      const send = (id, method, params) => child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params}) + '\n');
      const read = () => send(3, 'account/read', { refreshToken: refresh });
      let loginId, account, token;
      lines.on('line', line => {
        let data;
        try { data = JSON.parse(line); } catch { return; }
        if (data.method) {
          if (data.method === 'account/login/completed' && loginId && data.params?.loginId === loginId) {
            if (data.params.success) read();
            else fail();
          }
          return;
        }
        if (data.error) return fail();
        const value = data.result;
        if (data.id === 1) {
          send(undefined,'initialized');
          if (open) send(2,'account/login/start',{type:'chatgpt'});
          else read();
        } else if (data.id === 2) {
          if (!value?.loginId || !value.authUrl?.startsWith('https://auth.openai.com/')) return fail();
          loginId = value.loginId;
          Promise.resolve(open(value.authUrl)).catch(fail);
        } else if (data.id === 3) {
          account = value?.account;
          if (account?.type !== 'chatgpt') return fail();
          send(4,'getAuthStatus',{includeToken:true,refreshToken:false});
        } else if (data.id === 4) {
          if (!value?.authToken || value.authMethod !== 'chatgpt') return fail();
          token = value.authToken;
          if (usage) send(5,'account/rateLimits/read',{});
          else resolve({ account, token });
        } else if (data.id === 5) {
          resolve({ account, token, limits: value });
        }
      });
      send(1,'initialize',{clientInfo:{name:'flyade',title:'FlyADE',version:'1.0'}});
    });
    const identity = accountIdentity(result.token);
    return { ...identity, token: result.token, auth: await readFile(authFile,'utf8'),
      summary: usageSummary(result.account, result.limits || {}) };
  } finally {
    clearTimeout(timer);
    lines?.close();
    if (child) {
      child.stdin.end();
      const kill = setTimeout(() => child.kill(), 1000);
      await exited;
      clearTimeout(kill);
    }
    await rm(home, {recursive:true,force:true,maxRetries:4});
  }
}
