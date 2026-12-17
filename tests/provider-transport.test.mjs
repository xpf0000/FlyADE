import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { buffer } from 'node:stream/consumers';
import { gzipSync, zstdCompressSync } from 'node:zlib';
import { startRoute } from '../desktop/codex-routing.mjs';

async function fixture(t,handler,approve) {
  const server = createServer(handler);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const rows = (approve ? ['a','b'] : ['a']).map(id => ({id,url:url+'/'+id}));
  const route = await startRoute(rows,id => id,approve);
  t.after(() => { route.dispose(); server.close(); server.closeAllConnections(); });
  return {route,server};
}

test('raw compressed bytes and protocol headers survive both hops, credentials stay isolated', async t => {
  const input = zstdCompressSync('{"stream":false,"store":true}');
  const output = gzipSync('data: test\n\n');
  const calls = [];
  const {route} = await fixture(t,async (req,res) => {
    calls.push({url:req.url,headers:req.headers,body:await buffer(req)});
    res.writeHead(200,{'content-encoding':'gzip','set-cookie':'private','x-codex-turn-state':'state',
      'x-codex-primary-used-percent':'24','content-type':'text/event-stream',etag:'catalog'});
    res.end(output);
  });
  const req = request(route.base+'/responses',{method:'POST',headers:{
    authorization:'Bearer unrelated','chatgpt-account-id':'wrong',cookie:'private','user-agent':'cli',
    originator:'source','openai-beta':'test','content-encoding':'zstd',connection:'close, x-local','x-local':'local',
  }});
  req.end(input);
  const [res] = await once(req,'response');
  assert.deepEqual(await buffer(res),output);
  assert.equal(res.headers['x-codex-turn-state'],'state');
  assert.equal(res.headers['x-codex-primary-used-percent'],'24');
  assert.equal(res.headers['set-cookie'],undefined);
  const {headers,body} = calls[0];
  assert.deepEqual(body,input);
  assert.equal(headers['content-encoding'],'zstd');
  assert.equal(headers.authorization,'Bearer a');
  assert.equal(headers.originator,'source');
  assert.equal(headers['openai-beta'],'test');
  assert.equal(headers['user-agent'],'cli');
  for (const key of ['chatgpt-account-id','cookie','x-local']) assert.equal(headers[key],undefined);
  assert.equal((await fetch(route.base+'/models?client_version=1')).headers.get('etag'),'catalog');
  await fetch(route.base+'/responses/compact',{method:'POST',body:'{}'});
  assert.equal((await fetch(route.base+'/other')).status,404);
  assert.equal((await fetch(new URL('/models',route.base))).status,401);
  assert.deepEqual(calls.map(c => c.url),['/a/responses','/a/models?client_version=1','/a/responses/compact']);
});

test('only portable quota failures can replay, using identical compressed bytes', async t => {
  let approvals = 0;
  const calls = [];
  const {route} = await fixture(t,async (req,res) => {
    calls.push([req.url,await buffer(req)]);
    if (req.url.startsWith('/b/')) return res.end('ok');
    res.writeHead(429,{'content-type':'application/json','content-encoding':'gzip'});
    res.end(gzipSync('{"error":{"code":"usage_limit_reached"}}'));
  },() => ++approvals === 1);
  const send = body => fetch(route.base+'/responses',{method:'POST',body,headers:{'content-encoding':'zstd'}});
  assert.equal((await send(zstdCompressSync('{"previous_response_id":"old"}'))).status,429);
  assert.equal(approvals,0);
  const bytes = zstdCompressSync('{"input":"hi"}');
  assert.equal(await (await send(bytes)).text(),'ok');
  assert.equal(approvals,1);
  assert.deepEqual(calls.slice(1),[['/a/responses',bytes],['/b/responses',bytes]]);
});

test('two terminals keep separate credentials and cancel active SSE streams independently',{timeout:8000},async t => {
  let closed;
  const {route,server} = await fixture(t,(req,res) => {
    req.resume();
    res.writeHead(200,{'content-type':'text/event-stream'});
    if (req.headers.authorization === 'Bearer a') {
      closed = once(res,'close');
      res.write('data: a\n\n');
    } else res.end('data: ' + req.headers.authorization + '\n\n');
  });
  const other = await startRoute([{id:'b',url:'http://127.0.0.1:'+server.address().port}],id => id);
  t.after(() => other.dispose());
  const post = target => fetch(target.base+'/responses',{method:'POST',body:'{}'});
  const [first,second] = await Promise.all([post(route),post(other)]);
  const reader = first.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value),'data: a\n\n');
  assert.equal(await second.text(),'data: Bearer b\n\n');
  await reader.cancel();
  await closed;
  route.dispose();
  assert.equal(await (await post(other)).text(),'data: Bearer b\n\n');
});

test('redirects cannot move a routed request to another endpoint',async t => {
  const {route} = await fixture(t,(req,res) => {
    res.writeHead(307,{location:'/forbidden'});
    res.end();
  });
  const response = await fetch(route.base+'/models',{redirect:'manual'});
  assert.equal(response.status,502);
  assert.equal(response.headers.get('location'),null);
});

test('WebSocket upgrade preserves handshake and early frames and closes with terminal',{timeout:5000},async t => {
  const {route,server} = await fixture(t);
  server.on('upgrade',(req,socket,head) => {
    assert.equal(req.headers.authorization,'Bearer a');
    assert.equal(req.headers['sec-websocket-key'],'test');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: result\r\n\r\nhello');
    socket.write(head);
    socket.pipe(socket);
  });
  const req = request(route.base+'/responses',{headers:{connection:'Upgrade',upgrade:'websocket','sec-websocket-key':'test'}});
  req.end();
  const [res,socket,head] = await once(req,'upgrade');
  assert.equal(res.headers['sec-websocket-accept'],'result');
  socket.write('world');
  let data = head.toString();
  while (data.length < 10) data += (await once(socket,'data'))[0];
  assert.equal(data,'helloworld');
  const closed = once(socket,'close');
  route.dispose();
  await closed;
});
