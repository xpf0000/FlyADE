import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [vue(), tailwindcss()],
  oxc: { jsx: { runtime: 'automatic' } },
  build: {
    rolldownOptions: {
      input: {
        workbench: fileURLToPath(new URL('./index.html', import.meta.url)),
        capture: fileURLToPath(new URL('./capture.html', import.meta.url)),
      },
      onLog(level, log, handler) {
        if (log.code === 'MODULE_LEVEL_DIRECTIVE' && log.id?.includes('/node_modules/lucide-react/')) return;
        handler(level, log);
      },
      output: {
        codeSplitting: { groups: [{ name: 'xterm-runtime', test: /node_modules\/@xterm\/(?:xterm|addon-fit)\// }] },
      },
    },
  },
});
