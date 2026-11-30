import { randomUUID } from 'node:crypto';
import { MemoryEngine } from './MemoryEngine.mjs';
import { createMemoryBackup, recoverMemoryRestore, restoreMemoryBackup, RestoreFailure } from './memory-backup.mjs';
export class MemoryWorkspace {
    dataRoot;
    operations;
    engine;
    barrier = Promise.resolve();
    active = new Set();
    receipts = new Map();
    closing = false;
    unavailable = false;
    closed;
    constructor(dataRoot, operations){
        this.dataRoot = dataRoot;
        this.operations = operations;
        this.engine = new MemoryEngine(dataRoot);
    }
    static async open(root, operations = {}) {
        await recoverMemoryRestore(root);
        return new MemoryWorkspace(root, {
            backup: createMemoryBackup,
            restore: restoreMemoryBackup,
            ...operations
        });
    }
    run(work) {
        if (this.closing || this.unavailable) return Promise.reject(new Error(this.closing ? 'engine_closed' : 'restore_recovery_required'));
        const task = this.barrier.then(()=>{
            if (this.unavailable) throw new Error('restore_recovery_required');
            return work(this.engine);
        });
        this.active.add(task);
        void task.then(()=>this.active.delete(task), ()=>this.active.delete(task));
        return task;
    }
    relinkProject(raw) {
        let input;
        try {
            input = structuredClone(raw);
        } catch  {
            return Promise.resolve({
                outcome: 'failed',
                error_code: 'invalid_input'
            });
        }
        if (this.closing || this.unavailable) return Promise.resolve({
            outcome: 'failed',
            error_code: this.closing ? 'engine_closed' : 'restore_recovery_required'
        });
        const task = Promise.allSettled([
            this.barrier,
            ...this.active
        ]).then(()=>this.engine.relinkProject(input));
        this.barrier = task.then(()=>{}, ()=>{});
        return task;
    }
    maintain(work) {
        if (this.closing || this.unavailable) return Promise.resolve({
            outcome: 'failed',
            error_code: this.closing ? 'engine_closed' : 'restore_recovery_required'
        });
        const preceding = [
            this.barrier,
            ...this.active
        ];
        const task = Promise.allSettled(preceding).then(async ()=>{
            if (this.unavailable) return {
                outcome: 'failed',
                error_code: 'restore_recovery_required'
            };
            await this.engine.close();
            try {
                return {
                    outcome: 'success',
                    data: await work()
                };
            } catch (error) {
                return {
                    outcome: 'failed',
                    error_code: error instanceof Error && /^(backup_[a-z_]+|restore_[a-z_]+)$/.test(error.message) ? error.message : 'maintenance_failed',
                    ...error instanceof RestoreFailure && error.receipt ? {
                        data: {
                            ...error.receipt,
                            safetyBackupPath: error.receipt.path
                        }
                    } : {}
                };
            } finally{
                try {
                    await recoverMemoryRestore(this.dataRoot);
                    this.engine = new MemoryEngine(this.dataRoot);
                } catch  {
                    this.unavailable = true;
                }
            }
        });
        this.barrier = task.then(()=>{}, ()=>{});
        return task;
    }
    operation(kind, path, id) {
        if (typeof path !== 'string' || typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return Promise.resolve({
            outcome: 'failed',
            error_code: 'invalid_input'
        });
        const existing = this.receipts.get(id);
        if (existing) return existing.kind === kind && existing.path === path ? existing.promise : Promise.resolve({
            outcome: 'conflict',
            error_code: 'invalid_input'
        });
        const promise = this.maintain(()=>kind === 'backup' ? this.operations.backup(this.dataRoot, path) : this.operations.restore(this.dataRoot, path));
        const receipt = {
            kind,
            path,
            promise,
            complete: false
        };
        this.receipts.set(id, receipt);
        void promise.then(()=>{
            receipt.complete = true;
            for (const [key, value] of this.receipts)if (this.receipts.size > 100 && value.complete) this.receipts.delete(key);
        });
        return promise;
    }
    backup(parent, id = randomUUID()) {
        return this.operation('backup', parent, id);
    }
    restore(source, id = randomUUID()) {
        return this.operation('restore', source, id);
    }
    result(id) {
        return this.receipts.get(id)?.promise ?? Promise.resolve({
            outcome: 'unknown',
            error_code: 'maintenance_result_unavailable'
        });
    }
    close() {
        if (!this.closed) {
            this.closing = true;
            this.closed = Promise.allSettled([
                this.barrier,
                ...this.active
            ]).then(()=>this.engine.close());
        }
        return this.closed;
    }
}
