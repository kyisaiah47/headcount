import { defineConfig } from 'vite';

const jsx = { runtime: 'automatic', importSource: 'preact' };

export default defineConfig({
  root: 'app',
  base: './',
  oxc: { jsx },
  optimizeDeps: { rolldownOptions: { transform: { jsx } } },
  // One big file is fine here: nearly all of it is the Stellar SDK.
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 2500 },
});
