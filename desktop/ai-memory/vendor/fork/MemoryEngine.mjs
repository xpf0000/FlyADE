import { join } from 'node:path';
import { PREVIEW_BUDGETS } from '../core/limits.mjs';
import { MemoryFault, validateInput } from '../core/validation.mjs';
import { rankMetadata, searchPage } from '../core/search.mjs';
import { AtomicFile } from './AtomicFile.mjs';
import { ProjectRegistry } from './ProjectRegistry.mjs';
import { ScopeCoordinator } from './ScopeCoordinator.mjs';
import { RecordStore, memoryStoreId } from './RecordStore.mjs';
import { ScopeCache } from './ScopeCache.mjs';
import { Deletion } from './Deletion.mjs';
export const MEMORY_METHODS = [
    'search',
    'get',
    'store',
    'update',
    'forget'
];
const isMethod = (method)=>MEMORY_METHODS.includes(method);
export function memoryToolResult(method, result) {
    return {
        ...result,
        isError: ![
            'success',
            'already_deleted'
        ].includes(result.outcome) && !(method === 'search' && result.outcome === 'partial' && !!result.data)
    };
}
export class MemoryEngine {
    dataRoot;
    projects;
    coordinator = new ScopeCoordinator();
    records;
    cache;
    deletion;
    budgets;
    active = new Set();
    groupTails = new Map();
    closing = false;
    closed;
    constructor(dataRoot, options = {}){
        this.dataRoot = dataRoot;
        this.budgets = {
            ...options.budgets ?? PREVIEW_BUDGETS
        };
        this.projects = new ProjectRegistry(dataRoot, options.atomic);
        this.records = new RecordStore(this.budgets, options.atomic);
        this.cache = new ScopeCache(this.coordinator, this.records, this.budgets);
        this.deletion = new Deletion(this.records, options.deletionIO);
    }
    failure(error) {
        return error instanceof MemoryFault ? {
            outcome: error.outcome,
            error_code: error.code
        } : {
            outcome: 'failed',
            error_code: 'operation_failed'
        };
    }
    track(work) {
        if (this.closing) return Promise.resolve({
            outcome: 'failed',
            error_code: 'engine_closed'
        });
        const task = Promise.resolve().then(work).catch((error)=>this.failure(error));
        this.active.add(task);
        void task.then(()=>this.active.delete(task));
        return task;
    }
    importLegacy(raw, { project, updatedAt }) {
        return this.track(async () => {
            const input = validateInput('store', raw);
            const scope = project
                ? await this.projects.importLegacyProject(project, updatedAt)
                : await this.projects.resolve(input, { create: false });
            return this.resolvedSingle(scope, 'store', input, { updatedAt });
        });
    }
    call(method, raw) {
        let input;
        try {
            if (!isMethod(method)) throw new MemoryFault('invalid_method');
            input = validateInput(method, structuredClone(raw));
        } catch (error) {
            return Promise.resolve(this.failure(error));
        }
        return this.track(async ()=>{
            const scope = await this.projects.resolve(input, {
                create: method === 'store',
                createProject: method === 'store' && input.create_project
            });
            if (!('key' in scope)) {
                if (method !== 'search' || scope.error_code !== 'project_unregistered') return {
                    ...scope,
                    outcome: scope.outcome === 'success' ? 'failed' : scope.outcome
                };
                const search = input;
                const snapshots = search.include_global ? [
                    await this.globalSnapshot()
                ] : [];
                return searchPage(snapshots, search, this.budgets.responseBytes, {
                    unregistered: true,
                    ...scope.project_candidates ? {
                        project_candidates: scope.project_candidates
                    } : {}
                });
            }
            return this.resolved(scope, method, input);
        });
    }
    callForProject(projectId, method, raw) {
        let input;
        try {
            if (!isMethod(method)) throw new MemoryFault('invalid_method');
            if (!raw || typeof raw !== 'object' || 'scope' in raw || 'project_path' in raw) throw new MemoryFault('invalid_input');
            input = validateInput(method, {
                ...structuredClone(raw),
                scope: 'project',
                project_path: '/registered-project'
            });
        } catch (error) {
            return Promise.resolve(this.failure(error));
        }
        return this.track(async ()=>{
            const scope = await this.projects.resolveById(projectId);
            return 'key' in scope ? this.resolved(scope, method, input) : scope;
        });
    }
    universe(input) {
        return this.readUniverse(input);
    }
    universeForProject(projectId, filters) {
        return this.readUniverse(filters, projectId);
    }
    readUniverse(raw, projectId) {
        let input;
        try {
            if (!raw || typeof raw !== 'object' || Array.isArray(raw) || 'cursor' in raw || 'limit' in raw || projectId !== undefined && ('scope' in raw || 'project_path' in raw)) throw new MemoryFault('invalid_input');
            input = validateInput('search', projectId === undefined ? structuredClone(raw) : {
                ...structuredClone(raw),
                scope: 'project',
                project_path: '/registered-project'
            });
        } catch (error) {
            return Promise.resolve(this.failure(error));
        }
        return this.track(async ()=>{
            const scope = projectId === undefined ? await this.projects.resolve(input, {
                create: false
            }) : await this.projects.resolveById(projectId);
            const snapshots = [];
            let extra = {};
            if ('key' in scope) {
                snapshots.push(...await this.projectSnapshots(scope));
                if (scope.projectId && input.include_global) snapshots.push(await this.globalSnapshot());
            } else {
                if (projectId !== undefined || scope.error_code !== 'project_unregistered') return {
                    ...scope,
                    outcome: scope.outcome === 'success' ? 'failed' : scope.outcome
                };
                extra = {
                    unregistered: true,
                    ...scope.project_candidates ? {
                        project_candidates: scope.project_candidates
                    } : {}
                };
                if (input.include_global) snapshots.push(await this.globalSnapshot());
            }
            const warnings = snapshots.flatMap((snapshot)=>[
                    ...snapshot.warnings
                ]);
            return {
                outcome: warnings.length ? 'partial' : 'success',
                data: {
                    ...extra,
                    results: rankMetadata(snapshots.flatMap((snapshot)=>[
                            ...snapshot.records
                        ]), input),
                    truncated: false
                },
                ...warnings.length ? {
                    warnings: warnings.slice(0, 100)
                } : {}
            };
        });
    }
    listProjects() {
        return this.track(()=>this.projects.listProjects());
    }
    relinkProject(raw) {
        try {
            const input = structuredClone(raw);
            return this.track(()=>this.projects.relink(input));
        } catch (error) {
            return Promise.resolve(this.failure(error));
        }
    }
    inspectRecovery() {
        return this.track(async ()=>({
                outcome: 'success',
                data: await this.projects.inspectRecovery()
            }));
    }
    async prepare(lease) {
        if (lease.unknown) {
            this.cache.invalidate(lease.scope.key);
            const result = await this.records.recover(lease);
            if (result.outcome !== 'success') throw new MemoryFault('scope_commit_unknown', 'unknown');
        }
        if (lease.recovered) return [];
        const recovery = await this.deletion.recoverScope(lease);
        if (lease.unknown || recovery.outcome === 'unknown') throw new MemoryFault('scope_commit_unknown', 'unknown');
        lease.markRecovered();
        return [
            ...recovery.warnings ?? [],
            ...recovery.outcome === 'failed' ? [
                {
                    code: recovery.error_code ?? 'recovery_incomplete'
                }
            ] : []
        ];
    }
    snapshot(scope) {
        return this.coordinator.run(scope, async (lease)=>{
            const warnings = await this.prepare(lease);
            return this.cache.withSnapshot(lease, (snapshot)=>({
                    ...snapshot,
                    warnings: [
                        ...snapshot.warnings,
                        ...warnings
                    ]
                }));
        });
    }
    memberScopes(scope) {
        return scope.projectGroup?.projectIds.map((id)=>({
                key: `project:${id}`,
                directory: join(this.dataRoot, 'projects', id),
                projectId: id
            })) ?? [
            scope
        ];
    }
    async projectSnapshots(scope) {
        if (!scope.projectGroup) return [
            await this.snapshot(scope)
        ];
        const snapshots = [];
        const warnings = [];
        for (const member of this.memberScopes(scope)){
            try {
                snapshots.push(await this.snapshot(member));
            } catch (error) {
                warnings.push({
                    code: error instanceof MemoryFault ? error.code : 'merged_scope_unavailable',
                    id: member.projectId
                });
            }
        }
        if (!snapshots.length) throw new MemoryFault('merged_scopes_unavailable');
        if (warnings.length) snapshots[0] = {
            ...snapshots[0],
            warnings: [
                ...snapshots[0].warnings,
                ...warnings
            ]
        };
        return snapshots;
    }
    groupOperation(id, work) {
        const task = (this.groupTails.get(id) ?? Promise.resolve()).then(work);
        const tail = task.then(()=>{}, ()=>{});
        this.groupTails.set(id, tail);
        void tail.then(()=>{
            if (this.groupTails.get(id) === tail) this.groupTails.delete(id);
        });
        return task;
    }
    async globalSnapshot() {
        const scope = await this.projects.resolve({
            scope: 'global'
        }, {
            create: false
        });
        if (!('key' in scope)) throw new MemoryFault('scope_unavailable');
        return this.snapshot(scope);
    }
    async resolved(scope, method, input) {
        if (method === 'search') {
            const search = input;
            const snapshots = await this.projectSnapshots(scope);
            if (scope.projectId && search.include_global) snapshots.push(await this.globalSnapshot());
            return searchPage(snapshots, search, this.budgets.responseBytes);
        }
        if (!scope.projectGroup) return this.resolvedSingle(scope, method, input);
        return this.groupOperation(scope.projectGroup.id, async ()=>{
            const matches = [];
            const warnings = [];
            let unavailable = false;
            for (const member of this.memberScopes(scope)){
                const id = method === 'store' ? memoryStoreId(member.key, input.request_id) : input.id;
                try {
                    const exists = await this.coordinator.run(member, async (lease)=>{
                        warnings.push(...await this.prepare(lease));
                        return !!await this.records.readDocument(lease, id);
                    });
                    if (exists) matches.push(member);
                } catch (error) {
                    if (method !== 'get') throw error;
                    unavailable = true;
                    warnings.push({
                        code: error instanceof MemoryFault ? error.code : 'merged_scope_unavailable',
                        id: member.projectId
                    });
                }
            }
            if (matches.length > 1) return {
                outcome: 'conflict',
                error_code: method === 'store' ? 'merged_request_conflict' : 'merged_record_conflict'
            };
            if (!matches.length && unavailable) return {
                outcome: 'failed',
                error_code: 'merged_scope_unavailable',
                warnings
            };
            const result = await this.resolvedSingle(matches[0] ?? scope, method, input);
            if (warnings.length) result.warnings = [
                ...result.warnings ?? [],
                ...warnings
            ].slice(0, 100);
            return result;
        });
    }
    async resolvedSingle(scope, method, input, legacy) {
        return this.coordinator.run(scope, async (lease)=>{
            const warnings = await this.prepare(lease);
            let result;
            if (method === 'get') result = await this.records.get(lease, input);
            else if (method === 'forget') {
                const { cleanup: _cleanup, ...publicResult } = await this.deletion.forget(lease, input);
                this.cache.invalidate(scope.key);
                result = publicResult;
            } else {
                const mutation = method === 'store' ? await this.records.store(lease, input, legacy) : await this.records.update(lease, input);
                const { committed, changed: _changed, ...publicResult } = mutation;
                result = publicResult;
                if (committed) {
                    try {
                        this.cache.publish(lease, committed);
                    } catch  {
                        this.cache.invalidate(scope.key);
                        warnings.push({
                            code: 'cache_invalidated'
                        });
                    }
                } else if (result.outcome === 'unknown') this.cache.invalidate(scope.key);
            }
            if (warnings.length) result.warnings = [
                ...result.warnings ?? [],
                ...warnings
            ].slice(0, 100);
            return result;
        });
    }
    close() {
        if (!this.closed) {
            this.closing = true;
            this.closed = (async ()=>{
                await Promise.all([
                    ...this.active
                ]);
                await this.coordinator.close();
                this.cache.clear();
            })();
        }
        return this.closed;
    }
}
