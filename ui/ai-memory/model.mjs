export const memoryTypes = ['preference', 'fact', 'event', 'procedure', 'project_state', 'decision', 'observation', 'note'];

export const memoryColors = {
  preference: '#c084fc', fact: '#60a5fa', event: '#fb7185', procedure: '#34d399',
  project_state: '#fbbf24', decision: '#22d3ee', observation: '#a3e635', note: '#f472b6',
};

export function memoryNodeId(hit) {
  return `memory:${JSON.stringify([hit.scope, hit.projectId ?? '', hit.id])}`;
}

export function scopeInput(project) {
  return project ? { scope: 'project', project_path: project.path } : { scope: 'global' };
}

export async function forRecord(api, project, method, hit, input = {}) {
  const { id, scope, projectId } = hit;
  if (scope === 'project' && projectId && projectId === project?.memoryId && api.callForProject) {
    return api.callForProject(projectId, method, { ...input, id });
  }
  if (scope === 'project' && !project) throw new Error('project_not_found');
  return api[method]({ ...scopeInput(scope === 'project' ? project : null), ...input, id });
}

export function mutationInput(project, record, draft, reason, requestId) {
  if (!record) {
    const scope = scopeInput(project);
    return { method: 'store', input: { ...scope, ...draft, ...(project && { create_project: true }), request_id: requestId } };
  }
  const changes = Object.fromEntries(Object.entries(draft)
    .filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(record[key])));
  return { method: 'update', input: { expected_revision: record.revision, changes, reason, request_id: requestId } };
}
