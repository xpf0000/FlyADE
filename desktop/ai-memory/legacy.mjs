import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import { AtomicFile } from './vendor/fork/AtomicFile.mjs';

const source = { kind: 'document', agent: 'FlyCode', description: 'Saved in FlyCode local project memory.' };

const draft = (scope, title, content, pinned, request_id) => ({
  ...scope,
  type: 'note',
  topic: 'Notes',
  title,
  summary: title,
  tags: [],
  content,
  source,
  pinned: !!pinned,
  request_id,
  ...(scope.scope === 'project' ? { create_project: true } : {}),
});

const globalScope = { scope: 'global' };
const projectScope = project_path => ({ scope: 'project', project_path });
const clip = (value, length) => Array.from(String(value ?? '').trim()).slice(0, length).join('');

export async function migrateLegacyNotes(workspace, legacyDb, marker) {
  if (!legacyDb) return;
  const migrated = await access(marker).then(() => true, error => {
    if (error.code !== 'ENOENT') throw error;
    return false;
  });
  if (migrated) return;
  const collections = [
    { scope: globalScope, notes: legacyDb.notes() },
    ...legacyDb.projects().map(project => ({
      project, scope: projectScope(project.path), notes: legacyDb.notes(project.id),
    })),
  ];
  for (const { project, scope, notes } of collections) {
    for (const note of notes) {
      const result = await workspace.run(engine => engine.importLegacy(
        draft(scope, note.title, note.body, note.pinned, note.id),
        { project, updatedAt: new Date(note.updatedAt).toISOString() },
      ));
      if (!['success', 'deleted'].includes(result.outcome)) {
        throw new Error(result.error_code ?? 'legacy_memory_migration_failed');
      }
    }
  }
  // Outside the restored payload so loading an older backup cannot reimport legacy rows.
  await new AtomicFile().replace(marker, '1\n');
}

function noteData(scope, record, projectId) {
  return {
    id: record.id,
    scope: scope.scope,
    ...(projectId ? { projectId } : {}),
    title: record.title,
    body: record.content,
    pinned: record.pinned,
    updatedAt: Date.parse(record.updated_at),
  };
}

const dataOrThrow = result => {
  if (result.outcome === 'success' || result.outcome === 'partial') return result.data;
  throw new Error(result.error_code ?? 'memory_operation_failed');
};

export class LegacyMemory {
  constructor(memory) {
    this.memory = memory;
  }

  async #findProject(path) {
    if (!path) return undefined;
    const projects = dataOrThrow(await this.memory.listProjects());
    return projects.find(project => project.project_path === path);
  }

  #call(project, scope, method, args) {
    return project
      ? this.memory.callForProject(project.projectId, method, args)
      : this.memory.call(method, { ...scope, ...args });
  }

  async #preview(project, scope) {
    const result = project
      ? await this.memory.universeForProject(project.projectId, {})
      : await this.memory.universe(scope);
    if (result.error_code === 'invalid_project_path') return [];
    return dataOrThrow(result).results;
  }

  async #read(job) {
    const { project, scope, id } = job;
    const result = await this.#call(project, scope, 'get', { id });
    if (result.outcome !== 'success') return undefined;
    return noteData(scope, result.data, project?.projectId);
  }

  async #jobs(path) {
    const project = await this.#findProject(path);
    const refs = [{ scope: globalScope }];
    if (path) refs.unshift({ scope: projectScope(path), project });
    const jobs = await Promise.all(refs.map(async ref => {
      const results = await this.#preview(ref.project, ref.scope);
      return results.map(hit => ({ ...ref, id: hit.id, hit }));
    }));
    return jobs.flat();
  }

  async list(path) {
    const jobs = await this.#jobs(path);
    const notes = { project: [], global: [] };
    // Keep legacy listing reads bounded, while preserving search order.
    for (let offset = 0; offset < jobs.length; offset += 4) {
      const values = await Promise.all(jobs.slice(offset, offset + 4).map(job => this.#read(job)));
      for (const value of values) if (value) notes[value.scope].push(value);
    }
    return notes;
  }

  async contextNotes(path, scopeLabel = scope => scope === 'global' ? '全局' : '项目') {
    const jobs = (await this.#jobs(path)).sort((a, b) => Number(b.hit.pinned) - Number(a.hit.pinned));
    const notes = [];
    let remaining = 4200;
    for (const job of jobs) {
      if (remaining <= 0) break;
      const note = await this.#read(job);
      if (!note) continue;
      const block = `- [${scopeLabel(note.scope)}] ${note.title}\n  ${note.body}`;
      if (block.length > remaining) continue;
      remaining -= block.length;
      notes.push(note);
    }
    return notes;
  }

  async #record(id, path) {
    const sameProject = await this.#findProject(path);
    const refs = [{ scope: globalScope }];
    if (path) refs.push({ scope: projectScope(path), project: sameProject });
    const find = async ({ scope, project }) => {
      const result = await this.#call(project, scope, 'get', { id });
      return result.outcome === 'success' ? { scope, project, result } : undefined;
    };
    for (const ref of refs) {
      const entry = await find(ref);
      if (entry) return entry;
    }
    // Older renderer callers only supplied an ID for removal.
    if (!path) {
      const projects = dataOrThrow(await this.memory.listProjects());
      for (const project of projects) {
        const entry = await find({ scope: projectScope(project.project_path), project });
        if (entry) return entry;
      }
    }
    return undefined;
  }

  async save(path, input) {
    const previous = input.id ? await this.#record(input.id, path) : undefined;
    if (input.id && !previous) throw new Error('record_not_found');
    const title = previous ? String(input.title ?? '').trim() : clip(input.title, 90);
    const content = previous ? String(input.body ?? '') : clip(input.body, 1800);
    const pinned = !!input.pinned;
    if (!title || !content) throw new Error('invalid_input');
    const scope = previous?.scope ?? (input.scope === 'global' ? globalScope : projectScope(path));
    if (scope.scope === 'project' && !scope.project_path) throw new Error('invalid_project_path');
    if (!previous && !['project', 'global'].includes(input.scope)) throw new Error('invalid_input');
    let result;
    if (previous) {
      result = await this.#call(previous.project, scope, 'update', {
        id: input.id,
        expected_revision: previous.result.data.revision,
        changes: { title, content, pinned },
        request_id: randomUUID(),
        reason: 'Updated from the FlyCode workbench.',
      });
    } else {
      const project = scope.scope === 'project' ? await this.#findProject(path) : undefined;
      const fullDraft = draft(scope, title, content, pinned, randomUUID());
      if (project) {
        delete fullDraft.scope;
        delete fullDraft.project_path;
        delete fullDraft.create_project;
        result = await this.#call(project, scope, 'store', fullDraft);
      } else {
        result = await this.memory.call('store', fullDraft);
      }
    }
    const receipt = dataOrThrow(result);
    const project = previous?.project ?? (scope.scope === 'project' ? await this.#findProject(path) : undefined);
    const response = await this.#call(project, scope, 'get', { id: receipt.id });
    return noteData(scope, dataOrThrow(response), project?.projectId);
  }

  async remove(id, path) {
    const previous = await this.#record(id, path);
    if (!previous) return;
    dataOrThrow(await this.#call(previous.project, previous.scope, 'forget', {
      id,
      expected_revision: previous.result.data.revision,
      request_id: randomUUID(),
    }));
  }
}
