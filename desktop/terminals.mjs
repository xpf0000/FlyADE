import { EventEmitter } from 'node:events';
import { spawn } from 'node-pty';
import { terminalNotifications } from './terminal-notifications.mjs';

const BUFFER_LIMIT = 384 * 1024;
const MAX_RUNNING = 12;
const MAX_RETAINED = 20;
const windows = process.platform === 'win32';

export class Terminals extends EventEmitter {
  #items = new Map();
  #shellCount = 0;

  start({ id, projectId, agent, file, args, cwd, env, legacyBell }) {
    const existing = this.#items.get(id);
    if (existing?.process) return this.meta(existing);
    if (this.running().length >= MAX_RUNNING) throw new Error('已打开 12 个终端，请先结束一个。');
    if (agent !== 'shell' && this.running().some(item => item.projectId === projectId && item.agent !== 'shell')) {
      throw new Error('此项目已有 Agent 仍在运行，请先结束或回到原会话。');
    }
    const terminal = spawn(file, args, {
      name: 'xterm-256color', cwd, env, cols: 98, rows: 28,
      // The bundled ConPTY closes the console directly without a separate AttachConsole process.
      ...(windows ? { useConptyDll: true } : { encoding: 'utf8' }),
    });
    const title = agent === 'shell' ? `终端 ${++this.#shellCount}` : undefined;
    const entry = { id, projectId, agent, title, process: terminal, chunks: [], size: 0, seq: 0, startedAt: Date.now(), exitCode: null, stopping: false, userStopped: false };
    this.#items.delete(id);
    this.#items.set(id, entry);
    const scanNotifications = agent === 'shell' ? null : terminalNotifications(agent, (reason, managed) => {
      if (!entry.stopping) this.emit('attention', id, reason, managed);
    }, {
      reply: value => this.write(id, value), legacyBell,
    });
    terminal.onData(data => {
      const chunk = { seq: ++entry.seq, data };
      entry.chunks.push(chunk);
      entry.size += data.length;
      while (entry.size > BUFFER_LIMIT && entry.chunks.length > 1) {
        entry.size -= entry.chunks.shift().data.length;
      }
      this.emit('data', { id, ...chunk });
      scanNotifications?.(data);
    });
    terminal.onExit(({ exitCode, signal }) => {
      clearTimeout(entry.killTimer);
      if (windows) {
        // node-pty 1.1.0 leaves these handles open after a natural ConPTY exit.
        terminal._agent.inSocket.destroy();
        terminal._agent._conoutSocketWorker?.dispose();
      } else if (entry.stopping && terminal.pid > 1) {
        try { process.kill(-terminal.pid, 'SIGKILL'); } catch { /* Process group has exited. */ }
      }
      entry.process = null;
      entry.userStopped = entry.stopping;
      entry.stopping = false;
      entry.exitCode = signal ? 128 + signal : exitCode;
      for (const [key, item] of this.#items) {
        if (this.#items.size <= MAX_RETAINED) break;
        if (!item.process && key !== id) this.#items.delete(key);
      }
      this.emit('end', this.meta(entry));
    });
    return this.meta(entry);
  }

  meta(entry) {
    const { id, projectId, agent, title, startedAt, exitCode, stopping, userStopped } = entry;
    return { id, projectId, agent, title, startedAt, exitCode, stopping, userStopped, running: Boolean(entry.process) };
  }

  list() { return [...this.#items.values()].map(entry => this.meta(entry)); }

  running() { return this.list().filter(entry => entry.running); }

  discardProject(projectId) {
    for (const [id, item] of this.#items) if (item.projectId === projectId && !item.process) this.#items.delete(id);
  }

  snapshot(id) {
    const entry = this.#items.get(id);
    return entry ? { ...this.meta(entry), chunks: [...entry.chunks] } : null;
  }

  attach(id) {
    const entry = this.#items.get(id);
    if (!entry) return null;
    const replay = entry.attached === true;
    entry.attached = true;
    return { ...this.snapshot(id), replay };
  }

  write(id, data) {
    if (typeof data !== 'string' || data.length > 512 * 1024) return;
    const entry = this.#items.get(id);
    if (!entry?.stopping) entry?.process?.write(data);
  }

  resize(id, cols, rows) {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 1 || cols > 500 || rows > 300) return;
    try {
      this.#items.get(id)?.process?.resize(cols, rows);
    } catch {
      // The PTY may close before the native exit notification is delivered.
    }
  }

  stop(id) {
    const entry = this.#items.get(id);
    if (!entry?.process || entry.stopping) return;
    entry.stopping = true;
    try { entry.process.kill(); } catch { /* Exit notification may already be pending. */ }
    if (!windows) {
      entry.killTimer = setTimeout(() => {
        if (!entry.process) return;
        try { entry.process.kill('SIGKILL'); } catch { /* No remaining leader. */ }
      }, 700);
      entry.killTimer.unref();
    }
  }

  stopAll() {
    for (const entry of this.running()) this.stop(entry.id);
  }
}
