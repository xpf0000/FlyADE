import { codexThreadProvider } from '../desktop/history.mjs';
import { startRoute } from '../desktop/codex-routing.mjs';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const home = mkdtempSync(join(tmpdir(), 'flyade-route-'));
const calls = [];
const mock = createServer(async (req, res) => {
  if (req.headers.upgrade) { res.writeHead(426); return res.end(); }
  let data = '';
  for await (const chunk of req) data += chunk;
  if (req.url !== '/original/responses') assert.equal(req.headers.authorization, 'Bearer mock');
  calls.push({ path: req.url, input: JSON.parse(data).input });
  if (req.url === '/first/responses' && calls.length > 1) {
    res.writeHead(429, {'Content-Type':'application/json'});
    return res.end(JSON.stringify({error:{code:'insufficient_quota'}}));
  }
  const events = [
    {type:'response.created',response:{id:'resp_mock'}},
    {type:'response.output_item.done',item:{type:'message',id:'msg_mock',role:'assistant',content:[{type:'output_text',text:'mock-ok'}]}},
    {type:'response.completed',response:{id:'resp_mock',status:'completed',output:[]}},
  ];
  res.writeHead(200, {'Content-Type':'text/event-stream'});
  res.end(events.map(event => 'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join(''));
});
await new Promise(resolve => mock.listen(0,'127.0.0.1',resolve));
const url = 'http://127.0.0.1:'+mock.address().port;
let approvals = 0;
const provider = process.argv[2] || 'openai';
assert.ok(['custom', 'openai'].includes(provider));
if (provider === 'custom') {
  writeFileSync(join(home, 'config.toml'), `[model_providers.custom]
name = "Original"
base_url = "${url}/original"
requires_openai_auth = true
wire_api = "responses"
`);
}
const route = await startRoute([{url:url+'/first'}, {url:url+'/second'}], ()=>'mock',
  () => ++approvals === 1, undefined, undefined, provider);
try {
  async function run(args) {
    const env = {...process.env, CODEX_HOME:home, ...route.env};
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
    const overrides = args[0] === 'resume' ? route.args : provider !== 'openai' ?
      ['-c', 'model_provider=custom'] :
      ['-c', 'openai_base_url=' + url + '/original'];
    const task = promisify(execFile)('codex',['exec',...overrides,'--skip-git-repo-check','--json',...args],
      {cwd:home,env,timeout:20000,windowsHide:true});
    task.child.stdin.end();
    const result = await task;
    console.log(result.stdout.slice(-500));
    return result.stdout;
  }
  const first = await run(['test-marker-123']);
  const id = JSON.parse(first.split('\n')[0]).thread_id;
  assert.ok(id);
  assert.equal(await codexThreadProvider({CODEX_HOME: home}, id), provider);
  const second = await run(['resume',id,'second-turn']);
  assert.equal(approvals, 1);
  assert.deepEqual(calls.map(call => call.path), ['/original/responses','/first/responses','/second/responses']);
  assert.ok(second.includes(id) && second.includes('mock-ok'));
  assert.ok(JSON.stringify(calls.at(-1)).includes('test-marker-123'));
} finally { route.dispose(); mock.close(); rmSync(home, { recursive:true, force:true, maxRetries:3 }); }
