import { EventEmitter } from 'node:events';
import { spawn } from 'node-pty';
import { terminalNotifications } from './terminal-notifications.mjs';

const BUFFER_LIMIT = 384 * 1024;
const MAX_RETAINED = 20;
const windows = process.platform === 'win32';

export class Terminals extends EventEmitter {
  #items = new Map();
  #shellCount = 0;
  #spawnPty;

  constructor({ spawnPty = spawn } = {}) {
    super();
    this.#spawnPty = spawnPty;
  }

  start({ id, projectId, agent, title, file, args, cwd, env, legacyBell }) {
    const existing = this.#items.get(id);
    if (existing?.process) return this.meta(existing);
    const terminal = this.#spawnPty(file, args, {
      name: 'xterm-256color', cwd, env, cols: 98, rows: 28,
      // The bundled ConPTY closes the console directly without a separate AttachConsole process.
      ...(windows ? { useConptyDll: true } : { encoding: 'utf8' }),
    });
    if (!title && agent === 'shell') title = `终端 ${++this.#shellCount}`;
    const entry = { id, projectId, agent, title, cwd, process: terminal, chunks: [], size: 0, seq: 0, startedAt: Date.now(), exitCode: null, stopping: false, userStopped: false };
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
        // The bundled ConPTY path leaves these JS handles open after a natural exit.
        terminal._agent.inSocket.destroy();
        terminal._agent._conoutSocketWorker?.dispose();
      } else if (entry.stopping && terminal.pid > 1) {
        try { process.kill(-terminal.pid, 'SIGKILL'); } catch { /* Process group has exited. */ }
      }
      entry.process = null;
      entry.userStopped = entry.stopping;
      entry.stopping = false;
      entry.exitCode = signal ? 128 + signal : (exitCode ?? null);
      const previous = [...this.#items.values()].filter(item => !item.process && item !== entry);
      for (const item of previous.slice(0, 1 - MAX_RETAINED)) this.#items.delete(item.id);
      this.emit('end', this.meta(entry));
    });
    return this.meta(entry);
  }

  meta(entry) {
    const { id, projectId, agent, title, cwd, startedAt, exitCode, stopping, userStopped } = entry;
    return { id, projectId, agent, title, cwd, startedAt, exitCode, stopping, userStopped, running: Boolean(entry.process) };
  }

  list() { return [...this.#items.values()].map(entry => this.meta(entry)); }

  running() { return this.list().filter(entry => entry.running); }

  isWritable(id) {
    const entry = this.#items.get(id);
    return Boolean(entry?.process && !entry.stopping);
  }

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
    if (this.isWritable(id)) this.#items.get(id).process.write(data);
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
