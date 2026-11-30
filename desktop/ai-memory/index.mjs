import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { MemoryAuditStorage, sanitizeAudit } from './audit.mjs';
import { clientSnippet, CLIENTS, configureMemoryClient, isMemoryClientConfigured } from './clients.mjs';
import { LegacyMemory, migrateLegacyNotes } from './legacy.mjs';
import { MemoryMcp } from './mcp.mjs';
import { validateInput } from './vendor/core/validation.mjs';
import { MEMORY_METHODS, memoryToolResult } from './vendor/fork/MemoryEngine.mjs';
import { MemoryWorkspace } from './vendor/fork/MemoryWorkspace.mjs';
import { MemoryRulesInstaller } from './vendor/fork/rules-installer.mjs';
import { PluginMCPAudit } from './vendor/PluginMCPAudit.mjs';

const failed = error_code => ({ outcome: 'failed', error_code });
const toolName = method => `flycode_memory_${method}`;
const isMutation = method => ['store', 'update', 'forget'].includes(method);

class MemoryService {
  constructor(workspace, auditStorage, { home, env, onChange, onServiceChange, confirmForget }) {
    this.workspace = workspace;
    this.home = home;
    this.env = env;
    this.onChange = onChange;
    this.onServiceChange = onServiceChange;
    this.confirmForget = confirmForget;
    this.rulesInstaller = new MemoryRulesInstaller(home, env);
    this.legacy = new LegacyMemory(this);
    this.auditStorage = auditStorage;
    this.audit = new PluginMCPAudit(auditStorage?.recent(), row => {
      return sanitizeAudit(row, this.mcp?.connection().token);
    });
    this.audit.register('ai-memory', MEMORY_METHODS.map(toolName));
    this.clientOperations = new Map();
  }

  async run(work) {
    try {
      return await this.workspace.run(work);
    } catch (error) {
      const allowed = ['engine_closed', 'restore_recovery_required'];
      return failed(allowed.includes(error.message) ? error.message : 'operation_failed');
    }
  }

  notify() {
    try { this.onChange?.(); } catch {
      // A window can close while a write is being committed.
    }
  }

  async call(method, input) {
    const result = await this.run(engine => engine.call(method, input));
    if (isMutation(method) && ['success', 'partial', 'unknown'].includes(result.outcome)) this.notify();
    return result;
  }

  async callForProject(projectId, method, input) {
    const result = await this.run(engine => engine.callForProject(projectId, method, input));
    if (isMutation(method) && ['success', 'partial', 'unknown'].includes(result.outcome)) this.notify();
    return result;
  }

  async callMcp(method, input) {
    const started = performance.now();
    let args;
    let result;
    try {
      args = validateInput(method, input);
      const approved = method !== 'forget' || !this.confirmForget || await this.confirmForget(args);
      result = approved ? await this.call(method, args) : { outcome: 'cancelled', error_code: 'cancelled' };
    } catch {
      result = failed(args ? 'operation_failed' : 'invalid_input');
    }
    const row = this.audit.log(toolName(method), {
      args,
      result: memoryToolResult(method, result),
      durationMs: performance.now() - started,
    });
    try { this.auditStorage?.append(row); } catch {
      // Memory calls remain available when their audit file cannot be written.
    }
    return result;
  }

  universe(input) { return this.run(engine => engine.universe(input)); }

  universeForProject(projectId, filters) {
    return this.run(engine => engine.universeForProject(projectId, filters));
  }

  listProjects() { return this.run(engine => engine.listProjects()); }

  inspectRecovery() { return this.run(engine => engine.inspectRecovery()); }

  async relinkProject(input) {
    const result = await this.workspace.relinkProject(input);
    if (result.outcome === 'success') this.notify();
    return result;
  }

  calls() { return this.audit.list('ai-memory').reverse(); }

  backup(path) { return this.workspace.backup(path); }

  async restoreBackup(path) {
    const result = await this.workspace.restore(path);
    if (result.outcome === 'success') this.notify();
    return result;
  }

  serviceStatus() { return this.mcp.status(); }

  async startService() {
    const status = await this.mcp.start();
    this.onServiceChange?.(status);
    return status;
  }

  async stopService() {
    const status = await this.mcp.stop();
    this.onServiceChange?.(status);
    return status;
  }

  async configuredClients(locale) {
    if (!this.serviceStatus().url) return [];
    const { url, token } = this.mcp.connection();
    const clients = Object.keys(CLIENTS);
    const rules = locale ? await this.rules(locale) : null;
    const configured = await Promise.all(clients.map(async client => {
      if (!(await isMemoryClientConfigured(client, url, token, this.home, this.env))) return false;
      return !rules || this.rulesInstaller.matches(CLIENTS[client], rules);
    }));
    return clients.filter((_, index) => configured[index]);
  }

  quickSetup(clients, locale) {
    this.setupOperation ??= this.#quickSetup(clients, locale).finally(() => { this.setupOperation = null; });
    return this.setupOperation;
  }

  async #quickSetup(clients, locale) {
    const supported = [...new Set(clients)].filter(client => Object.hasOwn(CLIENTS, client));
    if (!supported.length) return failed('memory_no_agents');
    const status = await this.startService();
    if (!status.running) return failed(status.error_code ?? 'memory_mcp_start_failed');
    const results = [];
    for (const client of supported) {
      const config = await this.configureClient(client);
      const rules = config.outcome === 'success' ? await this.installRules(client, locale) : null;
      results.push({ client, connected: config.outcome === 'success', error_code: config.error_code ?? rules?.error_code });
    }
    return { outcome: 'success', data: results };
  }

  configSnippet(client) {
    const { url, token } = this.mcp.connection();
    return clientSnippet(client, url, token);
  }

  configureClient(client) {
    if (!Object.hasOwn(CLIENTS, client)) return Promise.resolve(failed('client_unsupported'));
    if (this.clientOperations.has(client)) return this.clientOperations.get(client);
    const configure = this.#configureClient(client).finally(() => this.clientOperations.delete(client));
    this.clientOperations.set(client, configure);
    return configure;
  }

  async #configureClient(client) {
    const status = await this.startService();
    if (!status.running) return failed(status.error_code ?? 'memory_mcp_start_failed');
    const { url, token } = this.mcp.connection();
    const result = await configureMemoryClient(client, url, token, this.home, this.env);
    this.onServiceChange?.(this.serviceStatus());
    return result;
  }

  rules(locale) {
    const suffix = locale === 'zh' ? '.zh' : '';
    return readFile(new URL(`./vendor/assets/memory-rules${suffix}.md`, import.meta.url), 'utf8');
  }

  async installRules(client, locale, projectPath) {
    if (!Object.hasOwn(CLIENTS, client)) return failed('client_unsupported');
    try {
      const rules = await this.rules(locale);
      const data = await this.rulesInstaller.install(CLIENTS[client], rules, projectPath);
      if (!projectPath) this.onServiceChange?.(this.serviceStatus());
      return { outcome: 'success', data };
    } catch (error) {
      return failed(/^rules_[a-z_]+$/.test(error.message) ? error.message : 'rules_unavailable');
    }
  }

  legacyList(projectPath) { return this.legacy.list(projectPath); }

  legacySave(projectPath, input) { return this.legacy.save(projectPath, input); }

  legacyRemove(id, projectPath) { return this.legacy.remove(id, projectPath); }

  contextNotes(projectPath, scopeLabel) { return this.legacy.contextNotes(projectPath, scopeLabel); }

  close() {
    this.closing ??= (async () => {
      await this.mcp.close();
      try { await this.workspace.close(); } finally { this.auditStorage?.close(); }
    })();
    return this.closing;
  }
}

export async function createMemoryService(dataDirectory, {
  legacyDb,
  home = homedir(),
  env = process.env,
  onChange,
  onServiceChange,
  confirmForget,
} = {}) {
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const root = join(dataDirectory, 'ai-memory');
  const workspace = await MemoryWorkspace.open(root);
  let auditStorage;
  try {
    await mkdir(root, { recursive: true, mode: 0o700 });
    await migrateLegacyNotes(workspace, legacyDb, join(dataDirectory, 'ai-memory-legacy-v1'));
    auditStorage = await MemoryAuditStorage.open(join(dataDirectory, 'ai-memory-audit.sqlite')).catch(() => undefined);
    const memory = new MemoryService(workspace, auditStorage, { home, env, onChange, onServiceChange, confirmForget });
    memory.mcp = await MemoryMcp.open(join(dataDirectory, 'ai-memory-mcp.json'), (method, input) => memory.callMcp(method, input));
    return memory;
  } catch (error) {
    auditStorage?.close();
    await workspace.close();
    throw error;
  }
}
