import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const apiPort = process.env.PORT ?? '4000';

export default defineConfig({
  root: resolve(import.meta.dirname, '.'),
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': `http://localhost:${apiPort}`,
      '/studio': `http://localhost:${apiPort}`,
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
