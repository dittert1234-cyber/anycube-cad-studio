import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const opencascadeJs = fileURLToPath(new URL('./node_modules/replicad-opencascadejs/src/replicad_single.js', import.meta.url));
const opencascadeWasm = fileURLToPath(new URL('./node_modules/replicad-opencascadejs/src/replicad_single.wasm', import.meta.url));

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: {
    alias: [
      { find: 'replicad-opencascadejs/src/replicad_single.js', replacement: opencascadeJs },
      { find: 'replicad-opencascadejs/src/replicad_single.wasm', replacement: opencascadeWasm },
    ],
  },
  build: { rollupOptions: { input: { main: 'index.html', kernel: 'kernel.html' } } }
});
