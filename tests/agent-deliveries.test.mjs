import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resolveAgentFile } from '../desktop/agent-files.mjs';

test('agent MCP associates cross-project reports with their own session and merges the turn', async t => {
  const { createAgentDeliveryMcp, createAgentDeliveryTracker } = await import('../desktop/agent-deliveries.mjs');
  const folder = await mkdtemp(join(tmpdir(), 'flyade-deliveries-'));
  const root = await realpath(folder);
  t.after(() => rm(folder, { recursive: true, force: true }));
  const cwd = join(root, 'First Project');
  const other = join(root, '第二项目');
  await Promise.all([mkdir(cwd), mkdir(other)]);
  const local = join(cwd, 'local.md');
  const external = join(other, '报告.md');
  const secondFile = join(other, 'second.md');
  const deliveries = createAgentDeliveryMcp();
  t.after(() => deliveries.close());
  const updates = [];
  const first = createAgentDeliveryTracker(cwd);
  const second = createAgentDeliveryTracker(cwd);
  const launchA = await deliveries.register(args => first.report(args, value => updates.push(value)));
  const launchB = await deliveries.register(args => second.report(args));
  const url = launchA.env.FLYADE_DELIVERY_MCP_URL;
  const headers = { Authorization: `Bearer ${launchA.env.FLYADE_DELIVERY_MCP_TOKEN}` };
  const client = new Client({ name: 'delivery-test', version: '1.0.0' });
  const clientB = new Client({ name: 'delivery-test-b', version: '1.0.0' });
  t.after(() => Promise.all([client.close(), clientB.close()]));
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  await clientB.connect(new StreamableHTTPClientTransport(new URL(launchB.env.FLYADE_DELIVERY_MCP_URL), {
    requestInit: { headers: { Authorization: 'Bearer ' + launchB.env.FLYADE_DELIVERY_MCP_TOKEN } },
  }));
  const [{ name }] = (await client.listTools()).tools;
  assert.equal(name, 'flyade_report_deliverables');
  assert.match(client.getInstructions(), /Before finishing.*outside your current project/);
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  assert.equal((await fetch(url, { method: 'POST', headers: { ...headers, Origin: 'https://example.invalid' } })).status, 403);

  first.start();
  await Promise.all([writeFile(local, 'local'), writeFile(external, 'external'), writeFile(secondFile, 'second session')]);
  const args = { files: [{ path: external, description: '交付报告' }, { path: local }, { path: 'relative.md' }, { path: other }] };
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, false);
  assert.deepEqual(result.structuredContent.accepted, [external, local]);
  assert.equal(result.structuredContent.rejected.length, 2);
  await client.callTool({ name, arguments: { files: [{ path: external }] } });
  const secondReport = await clientB.callTool({ name, arguments: { files: [{ path: secondFile }] } });
  assert.equal(secondReport.isError, false);
  assert.equal(await resolveAgentFile(updates.at(-1), external), external);

  const delivery = await first.finish();
  assert.deepEqual(new Set(delivery.paths), new Set(['local.md', external]));
  assert.equal(delivery.reported[external].description, '交付报告');
  assert.deepEqual((await second.finish()).paths, [secondFile]);
  assert.deepEqual((await first.finish()).paths, []);
  await rename(external, join(other, 'moved.md'));
  await assert.rejects(resolveAgentFile(delivery, external), /文件已移动/);
  launchA.dispose();
  assert.equal((await fetch(url, { method: 'POST', headers })).status, 401);
  assert.notEqual(launchB.env.FLYADE_DELIVERY_MCP_TOKEN, launchA.env.FLYADE_DELIVERY_MCP_TOKEN);
});
