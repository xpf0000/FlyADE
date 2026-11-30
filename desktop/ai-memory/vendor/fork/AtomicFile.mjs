import { open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
export class AtomicWriteFailure extends Error {
    outcome;
    constructor(outcome){
        super(outcome === 'unknown' ? 'commit_unknown' : 'write_failed'), this.outcome = outcome;
    }
}
export class AtomicFile {
    io;
    syncDirectories;
    constructor(io = {
        open,
        rename,
        unlink
    }, syncDirectories = process.platform !== 'win32'){
        this.io = io;
        this.syncDirectories = syncDirectories;
    }
    async replace(path, bytes, mode = 0o600) {
        const directory = dirname(path);
        const temporary = join(directory, `.memory-${basename(path)}-${randomUUID()}.tmp`);
        let handle;
        let committed = false;
        try {
            handle = await this.io.open(temporary, 'wx', mode);
            await handle.writeFile(bytes);
            await handle.sync();
            await handle.close();
            handle = undefined;
            await this.io.rename(temporary, path);
            committed = true;
            if (this.syncDirectories) {
                handle = await this.io.open(directory, 'r');
                await handle.sync();
                await handle.close();
                handle = undefined;
            }
            return 'committed';
        } catch  {
            throw new AtomicWriteFailure(committed ? 'unknown' : 'failed');
        } finally{
            await handle?.close().catch(()=>{});
            if (!committed) await this.io.unlink(temporary).catch(()=>{});
        }
    }
}
