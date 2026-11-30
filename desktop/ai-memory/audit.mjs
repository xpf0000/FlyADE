import { constants } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { openRegularFile } from './vendor/fork/RegularFile.mjs';

const RETENTION = 200;
const MAX_ENTRY_BYTES = 64 * 1024;
const CREDENTIAL_KEYS = /^(?:authorization|proxy-authorization|cookie|set-cookie|password|passwd|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|client[_-]?secret|private[_-]?key|headers|content)$/i;
const CREDENTIAL_ASSIGNMENT = /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|client[_-]?secret|private[_-]?key|secret)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&]+)/giu;
const KNOWN_TOKEN = /\b(?:sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|xox[baprs]-[a-z0-9-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/gi;

export function sanitizeAudit(value, serviceToken) {
  if (typeof value === 'string') {
    const text = serviceToken ? value.replaceAll(serviceToken, '[redacted]') : value;
    return text
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/=._~-]+/giu, '$1 [redacted]')
      .replace(/(https?:\/\/)[^/@\s:]+:[^/@\s]+@/giu, '$1[redacted]@')
      .replace(/-----BEGIN [^\n-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n-]*PRIVATE KEY-----|$)/giu, '[redacted]')
      .replace(CREDENTIAL_ASSIGNMENT, '$1=[redacted]')
      .replace(KNOWN_TOKEN, '[redacted]');
  }
  if (Array.isArray(value)) return value.map(item => sanitizeAudit(item, serviceToken));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !CREDENTIAL_KEYS.test(key))
    .map(([key, item]) => [key, sanitizeAudit(item, serviceToken)]));
}

export class MemoryAuditStorage {
  static async open(path) {
    const file = await openRegularFile(path, constants.O_RDWR | constants.O_CREAT, 0o600, () => {
      throw new Error('memory_audit_unavailable');
    });
    await file.close();
    const db = new DatabaseSync(path);
    try {
      db.exec(`
        PRAGMA secure_delete = ON;
        CREATE TABLE IF NOT EXISTS calls (
          call_id INTEGER PRIMARY KEY,
          payload TEXT NOT NULL CHECK (length(CAST(payload AS BLOB)) <= ${MAX_ENTRY_BYTES})
        ) STRICT;
      `);
      return new MemoryAuditStorage(db);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  constructor(db) {
    this.db = db;
    this.insert = db.prepare('INSERT INTO calls(call_id, payload) VALUES (?, ?)');
    this.trim = db.prepare('DELETE FROM calls WHERE call_id <= ?');
  }

  recent() {
    const rows = this.db.prepare('SELECT call_id, payload FROM calls ORDER BY call_id DESC LIMIT ?').all(RETENTION);
    return rows.reverse().flatMap(({ call_id, payload }) => {
      try {
        const row = JSON.parse(payload);
        return row.call_id === call_id ? [sanitizeAudit(row)] : [];
      } catch {
        return [];
      }
    });
  }

  append(row) {
    let payload = JSON.stringify(row);
    if (Buffer.byteLength(payload) > MAX_ENTRY_BYTES) {
      const { request: _request, response: _response, ...metadata } = row;
      payload = JSON.stringify(metadata);
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.insert.run(row.call_id, payload);
      this.trim.run(row.call_id - RETENTION);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  close() { this.db.close(); }
}
