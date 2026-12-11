import { randomBytes } from 'node:crypto';
import { mkdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { mergeAgentFiles, reportedAgentPath, trackAgentFiles } from './agent-files.mjs';
import { closeLocalMcp, listenLocalMcp, localMcpUrl } from './local-mcp.mjs';

const reportTool = 'flyade_report_deliverables';
const maxFiles = 256;
const instructions = 'Before finishing a task that produces files for the user, call flyade_report_deliverables with the final files, including files outside your current project.';
const tools = [{
  name: reportTool,
  description: instructions,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['files'],
    properties: {
      files: {
        type: 'array', minItems: 1, maxItems: maxFiles,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['path'],
          properties: {
            path: { type: 'string', maxLength: 8192, description: 'Absolute path to an existing local file.' },
            description: { type: 'string', maxLength: 500, description: 'Optional explanation of what the file contains.' },
          },
        },
      },
    },
  },
}];

export function createAgentDeliveryMcp(sessionRoot) {
  const sessions = new Map();
  const cleanups = new Set();
  let server;
  let closing = false;
  return {
    async register(report, { bridge = false, path } = {}) {
      if (closing) throw new Error('Delivery MCP is closed');
      server ??= listenLocalMcp({
        name: 'flyade-delivery',
        instructions,
        tools,
        enableJsonResponse: true,
        authenticate: header => {
          if (typeof header !== 'string' || !sessions.has(header)) return null;
          return async (name, args) => {
            const receive = sessions.get(header)?.report;
            const result = name === reportTool && receive ? await receive(args) : { error: 'Tool unavailable' };
            return {
              content: [{ type: 'text', text: JSON.stringify(result) }],
              structuredContent: result,
              isError: Boolean(result.error || !result.accepted?.length),
            };
          };
        },
      }).catch(error => {
        server = undefined;
        throw error;
      });
      const listener = await server;
      if (closing) throw new Error('Delivery MCP is closed');
      const token = randomBytes(32).toString('base64url');
      const header = 'Bearer ' + token;
      const url = localMcpUrl(listener.address().port);
      const env = { FLYADE_DELIVERY_MCP_URL: url, FLYADE_DELIVERY_MCP_TOKEN: token };
      let directory;
      const dispose = () => {
        sessions.delete(header);
        if (!directory) return;
        const folder = directory;
        directory = undefined;
        const cleanup = removeConnection(folder);
        cleanups.add(cleanup);
        void cleanup.finally(() => cleanups.delete(cleanup));
      };
      try {
        if (bridge) {
          await mkdir(sessionRoot, { recursive: true, mode: 0o700 });
          const folder = join(sessionRoot, 'session-' + randomBytes(16).toString('hex'));
          await mkdir(folder, { mode: 0o700 });
          directory = folder;
          await writeFile(join(folder, 'connection.json'), JSON.stringify({ url, token }), { mode: 0o600, flag: 'wx' });
          // Some MCP clients forward only well-known environment variables to local servers.
          env.PATH = [path, folder].filter(Boolean).join(delimiter);
        }
        if (closing) throw new Error('Delivery MCP is closed');
        sessions.set(header, { report, dispose });
        return { env, dispose };
      } catch (error) {
        dispose();
        throw error;
      }
    },
    async close() {
      closing = true;
      for (const session of sessions.values()) session.dispose();
      if (server) {
        const listener = await server.catch(() => null);
        if (listener) await closeLocalMcp(listener);
      }
      await Promise.all(cleanups);
    },
  };
}

async function removeConnection(folder) {
  await rm(join(folder, 'connection.json'), { force: true }).catch(() => {});
  await rmdir(folder).catch(() => {});
}

export function createAgentDeliveryTracker(cwd, onError) {
  const watcher = trackAgentFiles(cwd, onError);
  let sequence = 0;
  let files = new Map();
  return {
    start: watcher.start,
    cancel() {
      files.clear();
      sequence++;
      watcher.cancel();
    },
    async report(args, publish = () => {}) {
      const entries = args?.files;
      if (Object.keys(args ?? {}).some(key => key !== 'files') ||
          !Array.isArray(entries) || !entries.length || entries.length > maxFiles) {
        return { error: 'Provide an array of 1 to 256 files.' };
      }
      const current = sequence;
      const candidates = await Promise.all(entries.map(async entry => {
        if (!entry || Object.keys(entry).some(key => !['path', 'description'].includes(key)) ||
            (entry.description !== undefined && (typeof entry.description !== 'string' || entry.description.length > 500))) return null;
        const path = await reportedAgentPath(entry.path);
        return path ? { path, description: entry.description?.trim() } : null;
      }));
      if (current !== sequence) return { error: 'The turn ended before the report was accepted.' };

      const accepted = new Set();
      const rejected = [];
      candidates.forEach((file, index) => {
        if (!file || (!files.has(file.path) && files.size >= maxFiles)) {
          rejected.push({ index, reason: file ? 'This turn has reached its reported file limit.' : 'Expected an existing file at an absolute path.' });
          return;
        }
        if (file.description || !files.has(file.path)) files.set(file.path, file);
        accepted.add(file.path);
      });
      if (accepted.size) publish({ ...mergeAgentFiles(cwd, [], files.values()), sequence: current, completedAt: Date.now() });
      return { accepted: [...accepted], rejected };
    },
    async finish() {
      const current = sequence++;
      const completedAt = Date.now();
      const reported = files;
      files = new Map();
      return { ...mergeAgentFiles(cwd, await watcher.finish(), reported.values()), sequence: current, completedAt };
    },
  };
}
