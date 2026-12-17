import { constants } from 'node:fs';
import { lstat, open, opendir, readdir, readlink, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { constants as zstd, createZstdDecompress } from 'node:zlib';
import { codexHome, codexOriginator, isCodexSubagent, piAgentHome, validAgentNativeId, zcodeHome } from './agents.mjs';
import { listMuseSessions } from './muse-history.mjs';

const historyLimit = 100;
const candidateLimit = 400;
const titleLimit = 120;
const openingLimit = 192 * 1024;
const indexLimit = 1024 * 1024;
const codexRolloutPattern = /^rollout-.*\.jsonl(?:\.zst)?$/;

function userHome(env) {
  return env.HOME || homedir();
}

function parseJSON(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    // A line can be incomplete while a native agent writes it.
    return undefined;
  }
}

function parseLines(raw, fromEnd = false) {
  const records = raw.trimEnd().split('\n');
  if (fromEnd) records.reverse();
  return records.map(parseJSON).filter(Boolean);
}

async function fileStat(file) {
  const stats = await lstat(file).catch(() => null);
  return stats?.isFile() ? stats : null;
}

async function directoryExists(path) {
  return (await lstat(path).catch(() => null))?.isDirectory() ?? false;
}

async function directoryEntries(path, limit) {
  if (!(await directoryExists(path))) return [];
  const entries = [];
  try {
    for await (const entry of await opendir(path)) {
      entries.push(entry);
      if (entries.length >= limit) break;
    }
  } catch {
    // A CLI can remove its local directory while FlyADE refreshes.
  }
  return entries;
}

async function readSlice(file, limit, fromEnd = false) {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stats = await handle.stat();
    if (!stats.isFile()) return null;
    const position = fromEnd ? Math.max(0, stats.size - limit) : 0;
    const bytes = Buffer.alloc(Math.min(limit, stats.size));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, position);
    let raw = bytes.toString('utf8', 0, bytesRead);
    if (position) {
      const firstNewline = raw.indexOf('\n');
      raw = firstNewline < 0 ? '' : raw.slice(firstNewline + 1);
    }
    return { raw, mtime: stats.mtimeMs, clipped: stats.size > limit };
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

async function readRollout(file) {
  if (!file.endsWith('.zst')) return readSlice(file, openingLimit);
  let handle;
  let input;
  let decoder;
  const output = Buffer.alloc(openingLimit);
  let written = 0;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stats = await handle.stat();
    if (!stats.isFile()) return null;
    input = handle.createReadStream({ autoClose: false, start: 0, end: indexLimit - 1 });
    decoder = createZstdDecompress({ params: { [zstd.ZSTD_d_windowLogMax]: 23 } });
    input.on('error', error => decoder.destroy(error));
    for await (const chunk of input.pipe(decoder)) {
      written += chunk.copy(output, written, 0, Math.min(chunk.length, openingLimit - written));
      if (written === openingLimit) break;
    }
    return { raw: output.toString('utf8', 0, written), mtime: stats.mtimeMs };
  } catch {
    return null;
  } finally {
    input?.destroy();
    decoder?.destroy();
    await handle?.close();
  }
}

function title(value) {
  if (typeof value !== 'string') return '';
  // Titles can originate from prompts. Keep display text short and remove common inline secrets and paths.
  const clean = value.slice(0, 4096)
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\b(?:sk-(?:proj-|ant-)?[\w-]{12,}|gh[pousr]_[\w-]{12,}|github_pat_[\w-]{12,}|AIza[\w-]{20,}|AKIA[0-9A-Z]{16})\b/g, '•••')
    .replace(/\b(Bearer)\s+[\w./+=-]{8,}|\b([\w-]*(?:password|passwd|secret|token|api[_-]?key)[\w-]*)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      (_match, bearer, key) => `${bearer ?? key} •••`)
    .replace(/\bfile:\/\/\/[^\s"'<>]+|(^|[\s"'`(])(?:\/[\w.@~-]+\/[^\s"'`<>]+|[A-Za-z]:[\\/][^\s"'`<>]+)/g, '$1…')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return Array.from(clean).slice(0, titleLimit).join('');
}

function timestamp(value, fallback = 0) {
  const parsed = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function entry(agent, nativeId, value, updatedAt, createdAt) {
  if (!validAgentNativeId(agent, nativeId)) return null;
  return { agent, nativeId, title: title(value) || '未命名会话', updatedAt, createdAt: timestamp(createdAt) };
}

async function matchers(cwd) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) return null;
  const canonical = await realpath(cwd).catch(() => null);
  if (!canonical || !(await directoryExists(canonical))) return null;
  const paths = new Set([cwd, canonical]);
  const link = await readlink(cwd).catch(() => null);
  const alternatives = [
    link && resolve(dirname(cwd), link),
    process.platform === 'darwin' && /^\/private\/(?:etc|tmp|var)\//.test(canonical) && canonical.slice(8),
  ];
  for (const path of alternatives) {
    if (path && await realpath(path).catch(() => null) === canonical) paths.add(path);
  }
  const cache = new Map([...paths].map(path => [path, Promise.resolve(true)]));
  return {
    paths: [...paths],
    matches(path) {
      if (typeof path !== 'string' || !isAbsolute(path)) return false;
      if (!cache.has(path)) cache.set(path, realpath(path).then(found => found === canonical, () => false));
      return cache.get(path);
    },
  };
}

function sessionFiles(entries, pattern) {
  return entries.filter(item => item.isFile() && pattern.test(item.name)).map(item => item.name).sort().reverse();
}

function codexSessionMeta(raw, newline = raw.indexOf('\n')) {
  const entry = newline < 0 ? null : parseJSON(raw.slice(0, newline));
  const meta = entry?.type === 'session_meta' && entry.payload;
  return meta && validAgentNativeId('codex', meta.id) && !isCodexSubagent(meta) ? meta : null;
}

function codexDayFolder(home, time) {
  const date = new Date(time);
  return join(home, 'sessions', String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'));
}

export async function findCodexSession(home, cwd, startedAt, endedAt = Date.now(), { launchId } = {}) {
  const day = 24 * 60 * 60 * 1000;
  const folders = new Set([startedAt, startedAt + day, endedAt - day, endedAt].map(time => codexDayFolder(home, time)));
  const originator = codexOriginator(launchId);
  const scope = await matchers(cwd);
  const matches = new Set();
  for (const folder of folders) {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const files = sessionFiles(entries, codexRolloutPattern).map(name => join(folder, name));
    const ids = await mapFiles(files, async file => {
      const stats = await fileStat(file);
      if (!stats || stats.mtimeMs < startedAt) return null;
      const opening = await readRollout(file);
      const meta = opening && codexSessionMeta(opening.raw);
      if (meta?.originator !== originator) return null;
      const time = Date.parse(meta.timestamp);
      if (!(time >= startedAt && time <= endedAt)) return null;
      return meta.cwd === cwd || await scope?.matches(meta.cwd) ? meta.id : null;
    });
    for (const id of ids) matches.add(id);
  }
  return matches.size === 1 ? [...matches][0] : null;
}

async function optionsFor(folder, names, limit) {
  return (await Promise.all(names.map(async name => {
    const file = join(folder, name);
    return { file, time: (await fileStat(file))?.mtimeMs ?? 0 };
  }))).filter(item => item.time > 0).sort((a, b) => b.time - a.time).slice(0, limit).map(item => item.file);
}

async function codexRollouts(home) {
  const sessions = join(home, 'sessions');
  const folders = [sessions];
  const years = (await directoryEntries(sessions, 80)).filter(d => d.isDirectory() && /^\d{4}$/.test(d.name));
  for (const { name: year } of years.sort((a, b) => b.name.localeCompare(a.name))) {
    const yearPath = join(sessions, year);
    const months = (await directoryEntries(yearPath, 32)).filter(d => d.isDirectory() && /^\d{2}$/.test(d.name));
    for (const { name: month } of months.sort((a, b) => b.name.localeCompare(a.name))) {
      const monthPath = join(yearPath, month);
      const days = (await directoryEntries(monthPath, 64)).filter(d => d.isDirectory() && /^\d{2}$/.test(d.name));
      for (const { name: day } of days.sort((a, b) => b.name.localeCompare(a.name))) {
        folders.push(join(monthPath, day));
      }
    }
    if (folders.length >= candidateLimit) break;
  }
  const result = [];
  for (const folder of folders.slice(0, candidateLimit)) {
    const names = new Set(sessionFiles(await directoryEntries(folder, candidateLimit), codexRolloutPattern));
    const files = [...names].filter(name => !name.endsWith('.zst') || !names.has(name.slice(0, -4)));
    for (const file of files.slice(0, candidateLimit - result.length)) result.push(join(folder, file));
    if (result.length >= candidateLimit) break;
  }
  return result;
}

function messageText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content
    .filter(part => part?.type === 'text' || part?.type === 'input_text')
    .map(part => part.text).find(part => typeof part === 'string' && part.trim()) ?? '';
  return '';
}

function realPrompt(value) {
  return typeof value === 'string' && value.trim() &&
    !/^\s*(?:<|#\s+AGENTS\.md\b|#\s+Instructions\b)/i.test(value);
}

async function mapFiles(files, parse) {
  const output = [];
  for (let offset = 0; offset < files.length; offset += 8) {
    output.push(...await Promise.all(files.slice(offset, offset + 8).map(parse)));
  }
  return output.filter(Boolean);
}

export async function codexThreadProvider(env, id) {
  const home = codexHome(env);
  // The index can differ from the original rollout after a CLI migration.
  const [row] = await readDatabase(join(home, 'state_5.sqlite'), db =>
    db.prepare('SELECT model_provider FROM threads WHERE id = ?').all(id));
  if (row?.model_provider) return row.model_provider;
  const file = (await codexRollouts(home)).find(path => path.replace(/\.zst$/, '').endsWith('-' + id + '.jsonl'));
  const opening = file && await readRollout(file);
  const meta = opening && codexSessionMeta(opening.raw);
  return meta?.id === id ? meta.model_provider : undefined;
}

async function codexIndexedRollouts(home, scope) {
  const sessions = await realpath(join(home, 'sessions')).catch(() => null);
  if (!sessions) return [];
  const wanted = scope.paths.map(() => '?').join(', ');
  const rows = await readDatabase(join(home, 'state_5.sqlite'), db => db.prepare(`
    SELECT id, rollout_path AS rolloutPath, source, substr(title, 1, 4096) AS title, updated_at AS updatedAt
    FROM threads WHERE cwd IN (${wanted}) AND archived = 0
    ORDER BY updated_at DESC LIMIT ?
  `).all(...scope.paths, historyLimit));
  return await mapFiles(rows, async row => {
    if (!validAgentNativeId('codex', row.id) || !isAbsolute(row.rolloutPath ?? '') ||
        isCodexSubagent({ source: parseJSON(row.source) ?? row.source })) return null;
    const name = basename(row.rolloutPath).replace(/\.zst$/, '');
    if (!name.startsWith('rollout-') || !name.endsWith(`-${row.id}.jsonl`)) return null;
    const folder = await realpath(dirname(row.rolloutPath)).catch(() => null);
    if (!folder) return null;
    const fromRoot = relative(sessions, folder);
    if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) return null;
    const plain = join(home, 'sessions', fromRoot, name);
    const file = await fileStat(plain) ? plain : `${plain}.zst`;
    if (file !== plain && !(await fileStat(file))) return null;
    return { ...row, file };
  });
}

async function codexHistory(env, scope) {
  const home = codexHome(env);
  const [index, indexed, scanned] = await Promise.all([
    readSlice(join(home, 'session_index.jsonl'), indexLimit, true),
    codexIndexedRollouts(home, scope),
    codexRollouts(home),
  ]);
  const names = new Map();
  for (const item of parseLines(index?.raw ?? '', true)) {
    if (validAgentNativeId('codex', item.id) && !names.has(item.id)) names.set(item.id, item);
  }
  const metadata = new Map(indexed.map(item => [item.file, item]));
  const files = new Set([...metadata.keys(), ...scanned]);
  return await mapFiles([...files], async file => {
    const opening = await readRollout(file);
    if (!opening) return null;
    const newline = opening.raw.indexOf('\n');
    const meta = codexSessionMeta(opening.raw, newline);
    if (!meta || !(await scope.matches(meta.cwd))) return null;
    const recorded = names.get(meta.id);
    const stored = metadata.get(file);
    if (stored && stored.id !== meta.id) return null;
    let display = recorded?.thread_name || meta.title || stored?.title;
    if (!display) {
      const records = parseLines(opening.raw.slice(newline + 1));
      display = records.find(item => item.type === 'event_msg' && item.payload?.type === 'user_message' &&
        realPrompt(item.payload.message))?.payload.message;
      display ||= records.filter(item => item.type === 'response_item' &&
        item.payload?.type === 'message' && item.payload.role === 'user')
        .map(item => messageText(item.payload.content)).find(realPrompt);
    }
    const indexedTime = typeof stored?.updatedAt === 'number' ? stored.updatedAt * 1000 : 0;
    return entry('codex', meta.id, display, Math.max(timestamp(recorded?.updated_at), opening.mtime, indexedTime), meta.timestamp);
  });
}

async function claudeHistory(env, scope) {
  const home = env.CLAUDE_CONFIG_DIR || join(userHome(env), '.claude');
  const projects = join(home, 'projects');
  const derived = scope.paths.map(path => path.replace(/[^a-zA-Z0-9]/g, '-'));
  const names = new Set(derived.filter(name => name.length <= 200));
  const configured = env.CLAUDE_CODE_PROJECT_DIR_NAME;
  if (env.CLAUDE_CONFIG_DIR && /^[a-zA-Z0-9_-]{1,64}$/.test(configured ?? '') &&
      !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(configured)) names.add(configured);
  const longPrefixes = derived.filter(name => name.length > 200).map(name => name.slice(0, 200));
  if (longPrefixes.length) {
    const matches = (await directoryEntries(projects, 2000)).filter(item => item.isDirectory() &&
      item.name.length > 200 && longPrefixes.some(prefix => item.name.startsWith(prefix)));
    for (const match of matches.slice(0, 16)) names.add(match.name);
  }
  const results = [];
  for (const name of names) {
    const folder = join(projects, name);
    const names = sessionFiles(await directoryEntries(folder, candidateLimit), /\.jsonl$/)
      .filter(name => validAgentNativeId('claude', name.slice(0, -6)));
    const files = await optionsFor(folder, names, candidateLimit);
    results.push(...await mapFiles(files, async file => {
      const nativeId = file.slice(file.lastIndexOf(sep) + 1, -6);
      const opening = await readSlice(file, openingLimit);
      if (!opening) return null;
      const records = parseLines(opening.raw).filter(item => item.sessionId === nativeId && !item.isSidechain);
      const meta = records.find(item => typeof item.cwd === 'string');
      if (!meta || !(await scope.matches(meta.cwd))) return null;
      const end = await readSlice(file, 32 * 1024, true);
      const tail = parseLines(end?.raw ?? '', true).filter(item => item.sessionId === nativeId && !item.isSidechain);
      const newestFirst = [...tail, ...records.toReversed()];
      const display = newestFirst.find(item => item.type === 'custom-title' && item.customTitle)?.customTitle ||
        newestFirst.find(item => item.type === 'ai-title' && item.aiTitle)?.aiTitle ||
        records.filter(item => item.type === 'user' && !item.isMeta && !item.toolUseResult)
          .map(item => messageText(item.message?.content)).find(realPrompt);
      return entry('claude', nativeId, display, opening.mtime, records.find(item => timestamp(item.timestamp))?.timestamp);
    }));
  }
  return results;
}

async function kimiHistory(env, scope) {
  const home = env.KIMI_CODE_HOME || join(userHome(env), '.kimi-code');
  const sessions = join(home, 'sessions');
  const index = await readSlice(join(home, 'session_index.jsonl'), indexLimit, true);
  if (!index || !(await directoryExists(sessions))) return [];
  const candidates = new Map();
  for (const item of parseLines(index.raw, true)) {
    const { sessionId, sessionDir, workDir } = item;
    if (!validAgentNativeId('kimi', sessionId) || typeof sessionDir !== 'string' || !isAbsolute(sessionDir) ||
        candidates.has(sessionId) || !(await scope.matches(workDir))) continue;
    const parts = relative(sessions, sessionDir).split(sep);
    if (parts.length !== 2 || parts[1] !== sessionId) continue;
    const bucket = parts[0];
    if (!/^wd_[\w.-]+$/.test(bucket) &&
        !(bucket.startsWith('wm_') && validAgentNativeId('codex', bucket.slice(3)))) continue;
    candidates.set(sessionId, [join(sessions, parts[0]), sessionDir]);
    if (candidates.size >= candidateLimit) break;
  }
  return await mapFiles([...candidates.entries()], async ([id, [bucket, dir]]) => {
    if (!(await directoryExists(bucket)) || !(await directoryExists(dir))) return null;
    const stored = await readSlice(join(dir, 'state.json'), 64 * 1024);
    const state = parseJSON(stored?.raw ?? '');
    if (!state || state.archived) return null;
    // The legacy state format stores ID and cwd only in the native index.
    const legacy = state.version === undefined && state.id === undefined && state.cwd === undefined &&
      typeof state.agents === 'object' && timestamp(state.createdAt) > 0;
    if (!legacy && (state.id !== id || !(await scope.matches(state.cwd)))) return null;
    return entry('kimi', id, state.title, timestamp(state.updatedAt, stored.mtime), state.createdAt ?? state.created_at);
  });
}

async function readDatabase(file, read) {
  if (!(await fileStat(file))) return [];
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF');
    return read(db);
  } catch {
    // Older versions can use different on-disk schemas, and an agent may briefly lock its store.
    return [];
  } finally {
    db?.close();
  }
}

async function openCodeHistory(env, scope) {
  if (env.OPENCODE_DB === ':memory:') return [];
  const home = join(env.XDG_DATA_HOME || join(userHome(env), '.local/share'), 'opencode');
  const setting = env.OPENCODE_DB || 'opencode.db';
  const file = isAbsolute(setting) ? setting : join(home, setting);
  const windows = process.platform === 'win32';
  const paths = windows ? scope.paths.map(path => path.replaceAll('\\', '/')) : scope.paths;
  const directory = windows ? "replace(directory, char(92), '/') COLLATE NOCASE" : 'directory';
  const rows = await readDatabase(file, db => {
    const columns = new Set(db.prepare('PRAGMA table_info(session)').all().map(item => item.name));
    const active = columns.has('time_archived') ? 'AND time_archived IS NULL' : '';
    const created = columns.has('time_created') ? 'time_created' : 'NULL';
    return db.prepare(`
      SELECT id, substr(title, 1, 4096) AS title, time_updated AS updatedAt, ${created} AS createdAt
      FROM session WHERE ${directory} IN (${paths.map(() => '?').join(', ')}) AND parent_id IS NULL ${active}
      ORDER BY time_updated DESC LIMIT ?
    `).all(...paths, historyLimit);
  });
  return rows.map(row => entry('opencode', row.id, row.title, timestamp(row.updatedAt), row.createdAt)).filter(Boolean);
}

async function zcodeHistory(env, scope) {
  const home = zcodeHome(env);
  const settings = await readSlice(join(home, 'cli', 'config.json'), openingLimit);
  const storedPath = parseJSON(settings?.raw ?? '')?.storage?.sessionDbPath;
  const choice = env.ZCODE_SESSION_DB_PATH || env.ZCODE_SESSION_DB || storedPath;
  if (choice === ':memory:') return [];
  const file = typeof choice !== 'string' || !choice
    ? join(home, 'cli', 'db', 'db.sqlite')
    : choice.startsWith('~/') ? join(dirname(home), choice.slice(2)) : resolve(scope.paths[0], choice);
  const windows = process.platform === 'win32';
  const paths = windows ? scope.paths.map(path => path.replaceAll('\\', '/')) : scope.paths;
  const directory = windows ? "replace(directory, char(92), '/') COLLATE NOCASE" : 'directory';
  const rows = await readDatabase(file, db => {
    const columns = new Set(db.prepare('PRAGMA table_info(session)').all().map(item => item.name));
    const inactive = ['time_archived', 'time_deleted'].filter(name => columns.has(name));
    const active = inactive.map(name => `AND ${name} IS NULL`).join(' ');
    const purging = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'session_purge'").get()
      ? 'AND NOT EXISTS (SELECT 1 FROM session_purge WHERE session_id = session.id)' : '';
    const created = columns.has('time_created') ? 'time_created' : 'NULL';
    return db.prepare(`
      SELECT id, substr(title, 1, 4096) AS title, time_updated AS updatedAt, ${created} AS createdAt
      FROM session WHERE ${directory} IN (${paths.map(() => '?').join(', ')}) AND parent_id IS NULL ${active} ${purging}
      ORDER BY time_updated DESC LIMIT ?
    `).all(...paths, historyLimit);
  });
  return rows.map(row => entry('zcode', row.id, row.title, timestamp(row.updatedAt), row.createdAt)).filter(Boolean);
}

async function copilotIndex(home, scope) {
  const placeholders = scope.paths.map(() => '?').join(', ');
  const rows = await readDatabase(join(home, 'session-store.db'), db => db.prepare(`
    SELECT s.id, coalesce(nullif(substr(s.summary, 1, 4096), ''), (
      SELECT substr(t.user_message, 1, 4096)
      FROM turns t
      WHERE t.session_id = s.id AND t.user_message <> ''
      ORDER BY t.turn_index ASC LIMIT 1
    )) AS title, s.updated_at AS updatedAt
    FROM sessions s WHERE s.cwd IN (${placeholders})
    ORDER BY s.updated_at DESC LIMIT ?
  `).all(...scope.paths, historyLimit));
  return rows.map(row => entry('copilot', row.id, row.title, timestamp(row.updatedAt))).filter(Boolean);
}

function copilotWorkspace(raw) {
  const result = {};
  for (const line of raw.split('\n')) {
    const field = /^(id|cwd|name|updated_at|created_at):[ \t]+(.*)$/.exec(line);
    if (!field) continue;
    const [, key, rawValue] = field;
    const value = rawValue.trim();
    // Copilot writes a flat YAML mapping. Only decode its single-line scalar fields.
    if (value.startsWith('"')) result[key] = parseJSON(value);
    else if (/^'(?:[^']|'')*'$/.test(value)) result[key] = value.slice(1, -1).replaceAll("''", "'");
    else if (!/^['"|>&*!]/.test(value)) result[key] = value.replace(/\s+#.*$/, '');
  }
  return result;
}

async function copilotHistory(env, scope) {
  const home = env.COPILOT_HOME || env.COPILOT_CONFIG_DIR || join(userHome(env), '.copilot');
  const index = new Map((await copilotIndex(home, scope)).map(item => [item.nativeId, item]));
  const stateDir = join(home, 'session-state');
  if (!(await directoryExists(stateDir))) return [...index.values()];
  const listed = (await directoryEntries(stateDir, candidateLimit)).filter(item =>
    item.isDirectory() && validAgentNativeId('copilot', item.name));
  const ids = new Set([...index.keys(), ...listed.map(item => item.name)]);
  return await mapFiles([...ids], async nativeId => {
    const indexed = index.get(nativeId);
    const dir = join(stateDir, nativeId);
    if (!(await directoryExists(dir))) return indexed;
    const file = await readSlice(join(dir, 'workspace.yaml'), 32 * 1024);
    if (!file || file.clipped) return indexed;
    const workspace = copilotWorkspace(file.raw);
    if (workspace.id !== nativeId || !(await scope.matches(workspace.cwd))) return null;
    const log = await readSlice(join(dir, 'events.jsonl'), openingLimit);
    if (!log) return indexed;
    const records = parseLines(log.raw);
    const start = records.find(item => item.type === 'session.start')?.data;
    if (start?.sessionId && start.sessionId !== nativeId) return null;
    if (start?.context?.cwd && !(await scope.matches(start.context.cwd))) return null;
    if (indexed && indexed.updatedAt >= timestamp(workspace.updated_at) && indexed.updatedAt >= log.mtime) {
      return { ...indexed, createdAt: timestamp(workspace.created_at) };
    }
    const first = records.find(item => item.type === 'user.message' && !item.data?.parentAgentTaskId &&
      realPrompt(item.data?.content))?.data.content;
    const updatedAt = Math.max(timestamp(workspace.updated_at, timestamp(workspace.created_at)), log.mtime, indexed?.updatedAt ?? 0);
    return entry('copilot', nativeId, workspace.name || first || indexed?.title, updatedAt, workspace.created_at);
  });
}

function firstProtoMessage(bytes) {
  if (bytes?.[0] !== 0x0a) return null;
  let size = 0;
  for (let offset = 1; offset < Math.min(bytes.length, 6); offset++) {
    const octet = bytes[offset];
    size += (octet & 0x7f) * 128 ** (offset - 1);
    if (octet < 0x80) return size <= bytes.length - offset - 1 ? bytes.subarray(offset + 1, offset + 1 + size) : null;
  }
  return null;
}

async function antigravityHistory(env, scope) {
  const folder = join(env.GEMINI_HOME || join(userHome(env), '.gemini'), 'antigravity-cli', 'conversations');
  const candidates = await directoryEntries(folder, candidateLimit * 2);
  const matches = [];
  for (const candidate of candidates.filter(item => item.isFile() && item.name.endsWith('.db')).slice(0, candidateLimit)) {
    const nativeId = candidate.name.slice(0, -3);
    if (!validAgentNativeId('antigravity', nativeId)) continue;
    const file = join(folder, candidate.name);
    const stats = await fileStat(file);
    if (!stats) continue;
    const workspace = await readDatabase(file, db => {
      const meta = db.prepare('SELECT cascade_id FROM trajectory_meta LIMIT 1').get();
      if (meta?.cascade_id !== nativeId) return null;
      const blob = db.prepare("SELECT data FROM trajectory_metadata_blob WHERE id = 'main' AND length(data) <= ?").get(openingLimit);
      // The first nested protobuf field is the workspace URI. Other URIs can name attachments.
      const uri = firstProtoMessage(firstProtoMessage(blob?.data));
      return uri ? fileURLToPath(Buffer.from(uri).toString('utf8')) : null;
    });
    if (await scope.matches(workspace)) matches.push(entry('antigravity', nativeId, nativeId, stats.mtimeMs, stats.birthtimeMs));
  }
  return matches;
}

async function museHistory(env, scope) {
  const sessions = await listMuseSessions(scope.paths[0], env);
  return (await mapFiles(sessions, async session => {
    if (!session || session.parentSessionId || session.kind === 'subagent' || !(await scope.matches(session.workspaceRoot))) return null;
    return entry('muse', session.sessionId, session.title || session.name || session.firstUserPrompt, timestamp(session.updatedAt), session.createdAt);
  })).filter(Boolean);
}

async function piHistory(env, scope) {
  const home = piAgentHome(env, userHome(env));
  const settings = parseJSON((await readSlice(join(home, 'settings.json'), openingLimit))?.raw ?? '');
  const configured = env.PI_CODING_AGENT_SESSION_DIR || settings?.sessionDir;
  const folders = typeof configured === 'string' && configured
    ? [configured.startsWith('~/') ? join(userHome(env), configured.slice(2)) : resolve(scope.paths[0], configured)]
    : scope.paths.map(path => join(home, 'sessions', `--${path.replace(/^[/\\]/, '').replace(/[/\\:]/g, '-')}--`));
  const files = (await Promise.all([...new Set(folders)].map(async folder =>
    optionsFor(folder, sessionFiles(await directoryEntries(folder, candidateLimit), /\.jsonl$/), candidateLimit)))).flat();
  return mapFiles(files, async file => {
    const contents = await readSlice(file, openingLimit);
    if (!contents) return null;
    const records = parseLines(contents.raw);
    const header = records[0];
    if (header?.type !== 'session' || !(await scope.matches(header.cwd))) return null;
    const firstUser = records.find(record => record.type === 'message' && record.message?.role === 'user')?.message?.content;
    const prompt = typeof firstUser === 'string' ? firstUser : Array.isArray(firstUser) ? firstUser.find(part => part?.type === 'text')?.text : '';
    const tail = contents.clipped ? parseLines((await readSlice(file, openingLimit, true))?.raw ?? '') : records;
    const name = tail.findLast(record => record.type === 'session_info')?.name;
    return entry('pi', header.id, name || prompt, contents.mtime, header.timestamp);
  });
}

async function kiroHistory(env, scope) {
  const folder = join(userHome(env), '.kiro', 'sessions', 'cli');
  const names = sessionFiles(await directoryEntries(folder, candidateLimit), /^[\da-f-]{36}\.json$/i);
  const files = await optionsFor(folder, names, candidateLimit);
  return mapFiles(files, async file => {
    const contents = await readSlice(file, openingLimit);
    const metadata = parseJSON(contents?.raw ?? '');
    if (!metadata || metadata.deleted_at || metadata.parent_session_id || !(await scope.matches(metadata.cwd))) return null;
    const id = basename(file, '.json');
    const storedId = metadata.session_id ?? metadata.id;
    if (storedId && storedId !== id) return null;
    return entry('kiro', id, metadata.title || metadata.name, timestamp(metadata.updated_at, contents.mtime), metadata.created_at ?? metadata.createdAt);
  });
}

const readers = new Map([
  ['codex', codexHistory],
  ['claude', claudeHistory],
  ['kimi', kimiHistory],
  ['opencode', openCodeHistory],
  ['copilot', copilotHistory],
  ['antigravity', antigravityHistory],
  ['zcode', zcodeHistory],
  ['muse', museHistory],
  ['pi', piHistory],
  ['kiro', kiroHistory],
]);

async function nativeHistory(cwd, env, agents) {
  const scope = await matchers(cwd);
  if (!scope) return [];
  const groups = await Promise.all([...new Set(agents)].map(
    agent => readers.get(agent)?.(env, scope).catch(() => []) ?? [],
  ));
  const unique = new Map();
  for (const item of groups.flat().sort((a, b) => b.updatedAt - a.updatedAt)) {
    const key = `${item.agent}:${item.nativeId}`;
    if (!unique.has(key)) unique.set(key, item);
    if (unique.size >= historyLimit) break;
  }
  return [...unique.values()];
}

export async function listNativeHistory({ cwd, env = process.env, agents = [...readers.keys()] }) {
  return (await nativeHistory(cwd, env, agents)).map(({ createdAt, ...item }) => item);
}

export async function findNativeSessionId(session, env, { before, worktree, endedAt = Date.now() } = {}) {
  const { id, agent, cwd, createdAt } = session;
  if (agent === 'codex') return findCodexSession(codexHome(env), cwd, createdAt, endedAt, { launchId: id });
  const history = await nativeHistory(cwd, env, [agent]);
  const matches = history.filter(item => {
    const time = item.createdAt || ((before || worktree) ? item.updatedAt : 0);
    return !before?.has(item.nativeId) && time >= createdAt && time <= endedAt;
  });
  return matches.length === 1 ? matches[0].nativeId : null;
}
