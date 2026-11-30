import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openCodeNotifications, prepareOpenCodeSession } from '../desktop/opencode-notifications.mjs';

test('OpenCode subscribes with per-launch authentication and follows requests and turn events', async t => {
  const received = [];
  let done;
  const completed = new Promise(resolve => { done = resolve; });
  const adapter = await openCodeNotifications('/my project', 'resume', reason => {
    received.push(reason);
    if (reason === 'completed') done();
  });
  assert.ok(adapter);
  t.after(() => adapter.dispose());
  const port = Number(adapter.args.find(arg => arg.startsWith('--port='))?.split('=')[1]);
  const auth = 'Basic ' + Buffer.from(`${adapter.env.OPENCODE_SERVER_USERNAME}:${adapter.env.OPENCODE_SERVER_PASSWORD}`).toString('base64');
  const server = createServer((request, response) => {
    assert.equal(request.headers.authorization, auth);
    assert.equal(request.headers['x-opencode-directory'], '%2Fmy%20project');
    assert.equal(request.url, '/event');
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = (type, properties) => response.write(`data: ${JSON.stringify({ type, properties })}\n\n`);
    send('session.status', { sessionID: 'resume', status: { type: 'idle' } });
    send('session.status', { sessionID: 'resume', status: { type: 'busy' } });
    send('session.created', { info: { id: 'worker', parentID: 'resume' } });
    send('permission.asked', { sessionID: 'worker', id: 'ask1' });
    send('question.asked', { sessionID: 'resume', id: 'ask2' });
    send('permission.replied', { sessionID: 'worker', requestID: 'ask1' });
    send('question.replied', { sessionID: 'resume', requestID: 'ask2' });
    send('session.idle', { sessionID: 'worker' });
    send('message.updated', { sessionID: 'resume', info: { role: 'assistant', error: { name: 'MessageAbortedError' } } });
    send('session.status', { sessionID: 'resume', status: { type: 'idle' } });
    send('session.status', { sessionID: 'resume', status: { type: 'busy' } });
    send('session.status', { sessionID: 'resume', status: { type: 'idle' } });
    send('session.idle', { sessionID: 'resume' });
  });
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  adapter.start();
  const timer = setTimeout(() => done(), 2000);
  await completed;
  clearTimeout(timer);
  assert.deepEqual(received, ['approval', 'input', 'clear', 'completed']);
});

test('OpenCode starts a private server, attaches by session ID and submits the first message', { skip: process.platform === 'win32' }, async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'flycode-opencode-start-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const file = join(cwd, 'opencode');
  const nativeId = 'ses_123456789abcabcdefghijklmn';
  await writeFile(file, `#!/usr/bin/env node
const { createServer } = require('node:http');
const args = process.argv.slice(2);
const port = Number(args.find(arg => arg.startsWith('--port='))?.split('=')[1]);
if (args[0] !== 'serve' || !args.includes('--hostname=127.0.0.1') || !args.includes('--no-mdns')) process.exit(1);
const auth = 'Basic ' + Buffer.from(process.env.OPENCODE_SERVER_USERNAME + ':' + process.env.OPENCODE_SERVER_PASSWORD).toString('base64');
let stream;
createServer(async (request, response) => {
  if (request.headers.authorization !== auth) { response.writeHead(401).end(); return; }
  if (request.url === '/global/health') { response.end('{}'); return; }
  if (request.url === '/session') { response.end(JSON.stringify({ id: '${nativeId}' })); return; }
  if (request.url === '/event') {
    stream = response;
    stream.writeHead(200, { 'content-type': 'text/event-stream' });
    stream.write('data: {"type":"server.connected"}\\n\\n');
    return;
  }
  if (request.url === '/session/${nativeId}/prompt_async') {
    const parts = [];
    for await (const chunk of request) parts.push(chunk);
    if (JSON.parse(Buffer.concat(parts)).parts[0].text !== 'Open in this session') { response.writeHead(400).end(); return; }
    response.writeHead(204).end();
    for (const type of ['busy', 'idle']) {
      const event = { type: 'session.status', properties: { sessionID: '${nativeId}', status: { type } } };
      stream.write('data: ' + JSON.stringify(event) + '\\n\\n');
    }
  }
}).listen(port, '127.0.0.1');
`, { mode: 0o700 });
  const result = Promise.withResolvers();
  const adapter = await prepareOpenCodeSession({
    file, cwd, env: process.env, prompt: 'Open in this session',
    receive: reason => result.resolve(reason),
    onPromptFailure: () => result.reject(new Error('First message was not delivered')),
  });
  assert.ok(adapter);
  t.after(() => adapter.dispose());
  assert.deepEqual(adapter.args.slice(2), ['--dir', cwd, '--session', nativeId]);
  assert.equal(adapter.args[0], 'attach');
  assert.match(adapter.args[1], /^http:\/\/127\.0\.0\.1:\d+$/);
  adapter.start();
  const timeout = setTimeout(() => result.reject(new Error('No completion event')), 3000);
  try { assert.equal(await result.promise, 'completed'); }
  finally { clearTimeout(timeout); }
});
