import { basename, isAbsolute, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { CLIENTS, configureAgentServer } from './ai-memory/clients.mjs';
import { MemoryRulesInstaller } from './ai-memory/vendor/fork/rules-installer.mjs';

const serverName = 'flyade-delivery';

export function deliveryRules(locale) {
  return locale === 'zh' ? [
    '# FlyADE 交付文件',
    '',
    '如果本轮生成或更新了要交付给用户的文件，并且 FlyADE 的 `flyade_report_deliverables` 工具可用，请在最终答复前调用它。一次提交完整的交付清单，包含每个文件的绝对路径和可选说明。其他项目或目录里的文件也要上报。',
    '如果工具按需加载，先按名称查找。核对回执的 `accepted` 清单是否覆盖所有交付文件。若路径被拒绝，先检查文件是否存在并修正路径，再重试一次。本轮没有交付文件时，直接答复。',
  ].join('\n') : [
    '# FlyADE delivered files',
    '',
    'If this turn creates or updates files intended for the user and the FlyADE tool `flyade_report_deliverables` is available, call it before the final answer. Send the full list in one call with absolute paths and optional descriptions, including files in other projects or folders.',
    'If tools are loaded on demand, look up the tool by name. Confirm that the returned accepted list covers all deliverables. For rejected paths, check that the files exist, correct their paths and retry once. If this turn has no deliverable files, answer directly.',
  ].join('\n');
}

export function localDeliveryBridge(executable, dataPath, resourcesPath) {
  const folder = resourcesPath ? join(resourcesPath, 'app.asar.unpacked', 'desktop') : import.meta.dirname;
  return { command: executable, args: [join(folder, 'delivery-stdio.cjs'), join(dataPath, 'delivery-sessions')] };
}

function serverConfig(client, { command, args }) {
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  const stdio = { command, args, env };
  if (client === 'opencode') return { type: 'local', command: [command, ...args], environment: env };
  if (client === 'copilot') return { type: 'local', tools: ['*'], ...stdio };
  if (client === 'muse') return { transport: 'stdio', mode: 'optional', ...stdio };
  if (client === 'kimi') return { deferred: false, ...stdio };
  if (client === 'claude' || client === 'zcode' || client === 'pi') return { type: 'stdio', ...stdio };
  return stdio;
}

function ownedBridge(client, entry, root) {
  const argv = client === 'opencode' ? entry?.command : [entry?.command, ...(Array.isArray(entry?.args) ? entry.args : [])];
  if (!Array.isArray(argv) || argv.length !== 3 || argv.some(value => typeof value !== 'string' || !isAbsolute(value))) return false;
  const [command, script, profile] = argv;
  if (basename(script) !== 'delivery-stdio.cjs' || relative(root, profile)) return false;
  return isDeepStrictEqual(JSON.parse(JSON.stringify(entry)), serverConfig(client, { command, args: [script, profile] }));
}

export function createDeliverySetup(home, env, bridge) {
  const rules = new MemoryRulesInstaller(home, env, 'delivery');
  let setup;
  const connect = (client, onlyExisting = false) => configureAgentServer(client, serverName, serverConfig(client, bridge), home, env, {
    onlyExisting, replace: entry => ownedBridge(client, entry, bridge.args[1]),
  });
  return {
    async prepareClient(client) { return (await connect(client, true)).outcome === 'success'; },
    configure(clients, locale) {
      async function install() {
        const results = [];
        for (const client of new Set(clients)) {
          if (!Object.hasOwn(CLIENTS, client)) continue;
          const result = await connect(client);
          const configPath = result.data?.path;
          if (result.outcome !== 'success') {
            results.push({ client, outcome: result.outcome, error_code: result.error_code, configPath });
            continue;
          }
          try {
            const { path: rulesPath } = await rules.install(CLIENTS[client], deliveryRules(locale));
            results.push({ client, outcome: 'success', configPath, rulesPath });
          } catch {
            results.push({ client, outcome: 'partial', error_code: 'rules_unavailable', configPath });
          }
        }
        return results;
      }
      const next = (setup ?? Promise.resolve()).catch(() => {}).then(install);
      setup = next;
      return next;
    },
  };
}
