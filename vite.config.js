import { defineConfig } from 'vite';

export default defineConfig({
  root: 'app',
  base: './',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  // One big file is fine here: nearly all of it is the Stellar SDK.
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 2500 },
});
