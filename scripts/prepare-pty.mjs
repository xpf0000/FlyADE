import { chmodSync, copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export default function preparePty() {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve('node-pty/package.json'));
  const prebuild = `prebuilds/${process.platform}-${process.arch}`;
  for (const dir of ['build/Release', 'build/Debug', prebuild]) {
    if (process.platform === 'darwin') {
      const helper = join(root, dir, 'spawn-helper');
      if (existsSync(helper)) chmodSync(helper, (statSync(helper).mode & 0o777) | 0o111);
    }
    if (process.platform === 'win32' && dir !== prebuild && existsSync(join(root, dir, 'conpty.node'))) {
      // Electron rebuilds the binding, and node-pty loads the DLL beside that binding.
      const target = join(root, dir, 'conpty');
      mkdirSync(target, { recursive: true });
      for (const name of ['conpty.dll', 'OpenConsole.exe']) {
        const file = join(target, name);
        if (!existsSync(file)) copyFileSync(join(root, prebuild, 'conpty', name), file);
      }
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) preparePty();
