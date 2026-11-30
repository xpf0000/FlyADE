import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { MemoryFault } from '../core/validation.mjs';
export class ScopeLease {
    state;
    keep;
    active = true;
    constructor(state, keep){
        this.state = state;
        this.keep = keep;
    }
    get scope() {
        this.assertActive();
        return this.state.scope;
    }
    get generation() {
        this.assertActive();
        return `${this.state.epoch}:${this.state.revision}`;
    }
    get recovered() {
        this.assertActive();
        return !!this.state.recovered;
    }
    markRecovered() {
        this.assertActive();
        this.state.recovered = true;
    }
    get unknown() {
        this.assertActive();
        return this.state.unknown ? {
            ...this.state.unknown
        } : undefined;
    }
    assertActive() {
        if (!this.active) throw new MemoryFault('scope_lease_expired');
    }
    retain() {
        this.assertActive();
        return this.keep();
    }
    publishChange() {
        this.assertActive();
        this.state.revision++;
    }
    markUnknown(value) {
        this.assertActive();
        this.state.unknown = {
            ...value
        };
        this.publishChange();
    }
    clearUnknown() {
        this.assertActive();
        this.state.unknown = undefined;
        this.publishChange();
    }
    finish() {
        this.active = false;
    }
}
export class ScopeCoordinator {
    states = new Map();
    context = new AsyncLocalStorage();
    closing = false;
    get size() {
        return this.states.size;
    }
    state(scope) {
        let state = this.states.get(scope.key);
        if (state) {
            if (state.scope.directory !== scope.directory || state.scope.projectId !== scope.projectId) throw new MemoryFault('scope_identity_mismatch');
        } else {
            if (this.closing) throw new MemoryFault('scope_coordinator_closed');
            state = {
                scope: Object.freeze({
                    ...scope
                }),
                epoch: randomUUID(),
                revision: 0,
                references: 0,
                queued: 0,
                active: 0,
                tail: Promise.resolve()
            };
            this.states.set(scope.key, state);
        }
        return state;
    }
    reclaim(state) {
        if (!state.references && !state.queued && !state.active && !state.unknown && this.states.get(state.scope.key) === state) this.states.delete(state.scope.key);
    }
    retain(scope) {
        const state = this.state(scope);
        state.references++;
        let released = false;
        return ()=>{
            if (released) return;
            released = true;
            state.references--;
            this.reclaim(state);
        };
    }
    isIdle(key) {
        const state = this.states.get(key);
        return !state || !state.active && !state.queued && !state.unknown;
    }
    run(scope, work) {
        if (this.closing) return Promise.reject(new MemoryFault('scope_coordinator_closed'));
        const parent = this.context.getStore();
        if (parent?.has(scope.key)) return Promise.reject(new MemoryFault('nested_scope_operation'));
        const state = this.state(scope);
        state.queued++;
        const task = state.tail.then(()=>this.context.run(new Set([
                ...parent ?? [],
                scope.key
            ]), async ()=>{
                state.queued--;
                state.active++;
                const lease = new ScopeLease(state, ()=>this.retain(state.scope));
                try {
                    return await work(lease);
                } finally{
                    lease.finish();
                    state.active--;
                    this.reclaim(state);
                }
            }));
        state.tail = task.then(()=>{}, ()=>{});
        return task;
    }
    async close() {
        this.closing = true;
        await Promise.all([
            ...this.states.values()
        ].map((state)=>state.tail));
    }
}
