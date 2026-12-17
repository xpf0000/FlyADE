import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { usageSummary } from '../desktop/codex-usage.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { codexBase } from '../desktop/codex-accounts.mjs';
import { providerStore, startRoute } from '../desktop/codex-routing.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'flyade-account-test-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'accounts.json');
  return providerStore(file, {
    isEncryptionAvailable: () => true, encryptString: data => Buffer.from(data), decryptString: data => data.toString(),
  });
}
const login = workspace => async () => ({ user:'u', workspace, token:'test-' + workspace, auth:'mock',
  expires: Date.now()+3600000, summary:{email:'same@example.invalid', plan:'plus'} });

test('isolated ChatGPT registrations, deduplication, and removal', async t => {
  const store = fixture(t);
  const first = (await store.addChatGPT(login('a'))).rows[1];
  await store.addChatGPT(login('b'));
  await store.addChatGPT(login('a'));
  await assert.rejects(store.addChatGPT(login('b'),null,first.id));

  const config = store.list();
  assert.equal(config.rows.length,3);
  assert.ok(!JSON.stringify(config).includes('test-a'));
  await assert.rejects(store.keyFor(first.id));
  store.save({enabled:true,rows:config.rows.filter(row => row.id !== first.id)});
  await assert.rejects(store.codexAccount(first.id));
});

test('upgrade drops legacy credentials without promoting a paid endpoint', async t => {
  const legacy = {id:'old', plan:true, secret:'obsolete', sharedWith:'account'};
  const key = {id:'key', url:'https://example.invalid', secret:Buffer.from('mock').toString('base64')};
  const account = {id:'account', codex:true,secret:'encrypted'};
  const native = {id:'native'};
  for (const first of [true,false]) {
    const dir = mkdtempSync(join(tmpdir(),'flyade-upgrade-'));
    t.after(() => rmSync(dir,{recursive:true,force:true}));
    const file = join(dir,'accounts.json');
    writeFileSync(file,JSON.stringify({enabled:true,host:'old-host',
      rows:[...(first ? [legacy,key] : [key,legacy]),account,native]}));
    const store = providerStore(file,{decryptString: data => data.toString()});
    assert.equal(store.list().enabled,!first);
    assert.deepEqual(JSON.parse(readFileSync(file,'utf8')),{enabled:!first,rows:[key,account,native]});
    assert.equal(await store.keyFor('key'),'mock');
    await assert.rejects(store.keyFor('old'));
  }
});

test('Codex login uses the selected workspace and asks before switching', async t => {
  const rows = ['a','b'].map(id => ({id,codex:true}));
  const seen = [];
  const route = await startRoute(rows,null,(from,to) => from.id === 'a' && to.id === 'b',
    async (url, options) => {
      assert.equal(url,codexBase + '/responses');
      seen.push(options.headers['chatgpt-account-id']);
      assert.equal(options.headers.authorization,'Bearer ' + seen.at(-1));
      assert.equal(Buffer.isBuffer(options.body) ? options.body.toString() : await text(options.body),'{}');
      return {status:seen.length === 1 ? 429 : 200,headers:{'content-type':'application/json'},
        body:Readable.from([Buffer.from(seen.length === 1 ? '{"error":{"code":"usage_limit_reached"}}' : 'ok')])};
    },async id => ({token:id,workspace:id}));
  t.after(() => route.dispose());
  const result = await fetch(route.base + '/responses',{method:'POST',body:'{}'});
  assert.equal(await result.text(),'ok');
  assert.deepEqual(seen,['a','b']);
});

test('API keys use the desktop transport and expose only safe network diagnostics', async t => {
  const url = 'https://example.invalid/private/v1';
  const route = await startRoute([{id:'api',url}], () => 'mock-key', null, async (endpoint, init) => {
    assert.equal(endpoint, url + '/responses');
    assert.equal(init.headers.authorization, 'Bearer mock-key');
    if (await text(init.body) === '{}') return {status:200,headers:{},body:Readable.from(['streamed'])};
    throw Error('net::ERR_PROXY_CONNECTION_FAILED ' + endpoint + ' mock-key');
  });
  t.after(() => route.dispose());
  const send = body => fetch(route.base + '/responses', {method:'POST',body});
  assert.equal(await (await send('{}')).text(), 'streamed');
  const {error} = await (await send('{"stream":true}')).json();
  assert.match(error.message, /example\.invalid.*ERR_PROXY_CONNECTION_FAILED/);
  assert.doesNotMatch(error.message, /private|mock-key/);
});

test('API probe pins the saved URL and requires completed streaming, even with HTTP 200', async t => {
  const store = fixture(t);
  const draft = {id:'new', name:'fixture', url:'https://example.invalid/v1/', key:'test-secret'};
  const model = 'fixture-model';
  await assert.rejects(store.testApi({draft:{...draft,url:'http://example.invalid'},model},null));
  const probe = (body, status = 200) => async (url, options) => {
    assert.equal(url,'https://example.invalid/v1/responses');
    assert.equal(options.headers.Authorization,'Bearer test-secret');
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body),{model,store:false,stream:true,instructions:'Reply only with OK.',input:[{role:'user',content:'Hello'}]});
    return new Response(body,{status});
  };
  const completed = 'data: {"type":"response.completed"}\n\n';
  assert.deepEqual(await store.testApi({draft,model},probe(completed)),{ok:true,status:200});
  assert.equal(store.list().rows.length,1);
  const {id} = store.save({enabled:false,rows:[draft,{id:'native'}]}).rows[0];
  const input = {id,model,draft:{...draft,url:'https://wrong.invalid'}};
  assert.equal((await store.testApi(input,probe(completed))).ok,true);
  const denied = await store.testApi(input,probe('data: {"type":"response.failed","response":{"error":{"code":"insufficient_quota","message":"test-secret"}}}\n\n'));
  assert.deepEqual(denied,{ok:false,status:200,code:'insufficient_quota'});
  assert.equal((await store.testApi(input,probe('data: {"type":"response.created"}\n\n'))).ok,false);
  assert.equal((await store.testApi(input,probe('{"error":{"code":"invalid_api_key"}}',401))).code,'invalid_api_key');
  assert.equal((await store.testApi(input,probe('{"status":"completed"}'))).code,'stream_required');
  assert.equal(store.list().enabled,false);
});

test('only expose native Codex windows, never attribute them to another app', () => {
  const summary = usageSummary({type:'chatgpt'}, {rateLimitsByLimitId:{codex:{primary:{usedPercent:36,windowDurationMins:300,resetsAt:500}}}});
  assert.deepEqual(summary.windows,[{remaining:64,minutes:300,reset:500}]);
  assert.throws(() => usageSummary({type:'apiKey'},{}));
});
