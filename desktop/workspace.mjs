import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { translator } from './locales/index.mjs';

const defaultTranslation = translator(null);
const resolveRealPath = process.platform === 'win32' ? realpathSync.native : realpathSync;

export function projectPath(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('请选择本地项目文件夹。');
  try {
    const canonical = resolveRealPath(path);
    if (statSync(canonical).isDirectory()) return canonical;
  } catch {
    // Paths may have moved or become inaccessible.
  }
  throw new Error('项目文件夹不可用，请重新选择目录。');
}

export function isAvailable(path) {
  try {
    return projectPath(path) === path;
  } catch {
    return false;
  }
}

function text(value, limit) {
  return typeof value === 'string' ? Array.from(value.trim()).slice(0, limit).join('') : '';
}

function projectContextDetails(project, t, cwd = project.path) {
  return [t('工作目录：{0}', cwd), project.kind && t('类型：{0}', t(project.kind)), project.description].filter(Boolean);
}

export function validNativeId(id) {
  return typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
}

const projectFields = 'id, path, name, description, version, kind, updated_at AS updatedAt';
const sessionFields = 'id, project_id AS projectId, agent, title, cwd, native_id AS nativeId, attention, exit_code AS exitCode, created_at AS createdAt, opened_at AS openedAt, ended_at AS endedAt, user_stopped AS userStopped, delivery';
const noteFields = 'id, project_id AS projectId, scope, title, body, pinned, updated_at AS updatedAt';

function sessionData(row) {
  return row && { ...row, attention: Boolean(row.attention), userStopped: Boolean(row.userStopped), delivery: JSON.parse(row.delivery) };
}

function noteData(row) {
  return { ...row, pinned: Boolean(row.pinned) };
}

export class Workspace {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get();
    if (version > 5) throw new Error('工作台数据由较新版本创建，请使用较新版本的 FlyCode。');
    if (version === 0) this.db.exec(`
      BEGIN;
      CREATE TABLE projects (
        id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
        description TEXT NOT NULL, version TEXT NOT NULL, kind TEXT NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
        agent TEXT NOT NULL, title TEXT NOT NULL, cwd TEXT NOT NULL, native_id TEXT,
        attention INTEGER NOT NULL DEFAULT 0, exit_code INTEGER,
        created_at INTEGER NOT NULL, opened_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX session_native_id ON sessions(project_id, agent, native_id) WHERE native_id IS NOT NULL;
      CREATE INDEX sessions_by_project ON sessions(project_id, opened_at DESC);
      CREATE TABLE notes (
        id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id), scope TEXT NOT NULL,
        title TEXT NOT NULL, body TEXT NOT NULL, pinned INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        CHECK ((scope = 'global' AND project_id IS NULL) OR (scope = 'project' AND project_id IS NOT NULL))
      );
      CREATE INDEX notes_by_scope ON notes(project_id, pinned DESC, updated_at DESC);
      PRAGMA user_version = 1;
      COMMIT;
    `);
    if (version < 2) this.db.exec('BEGIN; ALTER TABLE sessions ADD COLUMN ended_at INTEGER; PRAGMA user_version = 2; COMMIT;');
    if (version < 3) this.db.exec('BEGIN; ALTER TABLE sessions ADD COLUMN user_stopped INTEGER NOT NULL DEFAULT 0; PRAGMA user_version = 3; COMMIT;');
    if (version < 4) this.db.exec('BEGIN; ALTER TABLE projects ADD COLUMN removed_at INTEGER; PRAGMA user_version = 4; COMMIT;');
    if (version < 5) this.db.exec('BEGIN; ALTER TABLE sessions ADD COLUMN delivery TEXT; PRAGMA user_version = 5; COMMIT;');
  }

  close() { this.db.close(); }

  project(id) {
    const row = this.db.prepare(`SELECT ${projectFields} FROM projects WHERE id = ? AND removed_at IS NULL`).get(id);
    if (!row) throw new Error('找不到此项目。');
    return { ...row };
  }

  projects() {
    return this.db.prepare(`SELECT ${projectFields} FROM projects WHERE removed_at IS NULL ORDER BY updated_at DESC`).all();
  }

  saveProject(input) {
    const previous = input.id ? this.project(input.id) : null;
    const path = previous && input.path === previous.path ? previous.path : projectPath(input.path);
    if (this.projects().some(project => project.path === path && project.id !== previous?.id)) {
      throw new Error('这个文件夹已经添加到工作台。');
    }
    const removed = this.db.prepare(`SELECT ${projectFields} FROM projects WHERE path = ? AND removed_at IS NOT NULL`).get(path);
    // Reopening the same folder restores its existing index and project metadata.
    if (removed && !previous) {
      this.db.prepare('UPDATE projects SET removed_at = NULL, updated_at = ? WHERE id = ?').run(Date.now(), removed.id);
      return this.project(removed.id);
    }
    if (removed) throw new Error('此文件夹关联了已移除的项目，请重新添加该文件夹。');
    const row = {
      id: previous?.id ?? randomUUID(),
      path,
      name: text(input.name, 70) || basename(path) || path,
      description: text(input.description, 2400),
      version: text(input.version, 30),
      kind: text(input.kind, 30),
      now: Date.now(),
    };
    this.db.prepare(`
      INSERT INTO projects (id, path, name, description, version, kind, updated_at) VALUES ($id, $path, $name, $description, $version, $kind, $now)
      ON CONFLICT(id) DO UPDATE SET path=$path, name=$name, description=$description, version=$version, kind=$kind, updated_at=$now
    `).run(row);
    return this.project(row.id);
  }

  removeProject(id) {
    this.project(id);
    this.db.prepare('UPDATE projects SET removed_at = ? WHERE id = ?').run(Date.now(), id);
  }

  sessions() {
    return this.db.prepare(`SELECT ${sessionFields} FROM sessions WHERE project_id IN (SELECT id FROM projects WHERE removed_at IS NULL)
      ORDER BY opened_at DESC, created_at DESC`).all().map(sessionData);
  }

  session(id) {
    const row = this.db.prepare(`SELECT ${sessionFields} FROM sessions WHERE id = ?
      AND project_id IN (SELECT id FROM projects WHERE removed_at IS NULL)`).get(id);
    if (!row) throw new Error('找不到此会话。');
    return sessionData(row);
  }

  linkedNativeSession(projectId, agent, nativeId) {
    return sessionData(this.db.prepare(`SELECT ${sessionFields} FROM sessions WHERE project_id = ? AND agent = ? AND native_id = ?`)
      .get(projectId, agent, nativeId));
  }

  createSession(projectId, agent, title, nativeId = null) {
    const { path } = this.project(projectId);
    const existing = nativeId && this.linkedNativeSession(projectId, agent, nativeId);
    if (existing) return existing;
    const id = randomUUID();
    const now = Date.now();
    this.db.prepare('INSERT INTO sessions (id, project_id, agent, title, cwd, native_id, created_at, opened_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, projectId, agent, text(title, 85) || agent, path, nativeId, now, now);
    return this.session(id);
  }

  nextCodexStart(session) {
    return this.db.prepare("SELECT min(created_at) AS time FROM sessions WHERE agent = 'codex' AND cwd = ? AND created_at > ?")
      .get(session.cwd, session.createdAt).time;
  }

  updateSession(id, changes) {
    const entry = this.session(id);
    const editable = {
      title: 'title', nativeId: 'native_id', attention: 'attention', cwd: 'cwd',
      exitCode: 'exit_code', openedAt: 'opened_at', endedAt: 'ended_at', userStopped: 'user_stopped',
    };
    for (const [property, column] of Object.entries(editable)) {
      if (!Object.hasOwn(changes, property)) continue;
      let value = changes[property];
      if (property === 'title') value = text(value, 85) || entry.title;
      if (property === 'attention' || property === 'userStopped') value = value ? 1 : 0;
      if (property === 'nativeId' && value !== null && (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value))) {
        throw new Error('请输入完整的原生会话 ID。');
      }
      this.db.prepare(`UPDATE sessions SET ${column} = ? WHERE id = ?`).run(value, id);
    }
    return this.session(id);
  }

  removeSession(id) {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  saveSessionDelivery(id, delivery) {
    return this.db.prepare('UPDATE sessions SET delivery = ? WHERE id = ?').run(JSON.stringify(delivery), id).changes > 0;
  }

  notes(projectId = null) {
    return this.db.prepare(`SELECT ${noteFields} FROM notes WHERE project_id IS ? ORDER BY pinned DESC, updated_at DESC`)
      .all(projectId).map(noteData);
  }

  saveNote(input) {
    const current = input.id && this.db.prepare(`SELECT ${noteFields} FROM notes WHERE id = ?`).get(input.id);
    if (input.id && !current) throw new Error('此记忆已删除。');
    const scope = current?.scope ?? input.scope;
    if (scope !== 'global' && scope !== 'project') throw new Error('请选择记忆范围。');
    const projectId = scope === 'project' ? this.project(current?.projectId ?? input.projectId).id : null;
    const title = text(input.title, 90);
    const body = text(input.body, 1800);
    if (!title || !body) throw new Error('请填写记忆标题和内容。');
    const id = current?.id ?? randomUUID();
    this.db.prepare(`
      INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, body=excluded.body, pinned=excluded.pinned, updated_at=excluded.updated_at
    `).run(id, projectId, scope, title, body, input.pinned ? 1 : 0, Date.now());
    return noteData(this.db.prepare(`SELECT ${noteFields} FROM notes WHERE id = ?`).get(id));
  }

  removeNote(id) {
    this.db.prepare('DELETE FROM notes WHERE id = ?').run(id);
  }

  context(projectId, { memoryNotes = [], relatedProjectIds = [] } = {}, t = defaultTranslation, cwd) {
    const project = this.project(projectId);
    const candidates = [...memoryNotes].sort((a, b) => Number(b.pinned) - Number(a.pinned));
    const parts = [
      t('# 当前项目：{0}{1}', project.name, project.version ? ` · ${project.version}` : ''),
      ...projectContextDetails(project, t, cwd),
    ];
    if (relatedProjectIds.length) {
      const selected = new Set(relatedProjectIds);
      const related = this.projects().filter(item => item.id !== projectId && selected.has(item.id) && isAvailable(item.path))
        .map(item => [`### ${item.name}${item.version ? ` · ${item.version}` : ''}`, ...projectContextDetails(item, t)].join('\n\n'));
      if (related.length) parts.push(t('## 关联项目\n\n{0}', related.join('\n\n')));
    }
    const used = [];
    const notes = [];
    const omittedNotes = [];
    let remaining = 4200;
    for (const note of candidates) {
      const block = `- [${t(note.scope === 'global' ? '全局' : '项目')}] ${note.title}\n  ${note.body}`;
      if (block.length > remaining) {
        omittedNotes.push(note.title);
        continue;
      }
      remaining -= block.length;
      used.push({ id: note.id, title: note.title, scope: note.scope });
      notes.push(block);
    }
    if (notes.length) parts.push(t('## 共享记忆\n{0}', notes.join('\n')));
    return { text: parts.join('\n\n'), notes: used, omittedNotes };
  }
}
