import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
export async function openRegularFile(path, flags, mode, invalid, io = {
    lstat,
    open
}) {
    let before;
    try {
        before = await io.lstat(path);
    } catch (error) {
        if (error.code !== 'ENOENT' || !(flags & constants.O_CREAT)) throw error;
    }
    if (before && (!before.isFile() || before.isSymbolicLink())) invalid();
    const handle = await io.open(path, flags | (constants.O_NOFOLLOW ?? 0), mode);
    try {
        const [opened, named] = await Promise.all([
            handle.stat(),
            io.lstat(path)
        ]);
        if (!opened.isFile() || !named.isFile() || named.isSymbolicLink() || opened.dev !== named.dev || opened.ino !== named.ino) invalid();
        return handle;
    } catch (error) {
        await handle.close().catch(()=>{});
        throw error;
    }
}
