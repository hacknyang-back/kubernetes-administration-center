import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// Dev: web on 5174 (DAC uses 5173), API proxied to the KAC server.
const target = `http://127.0.0.1:${process.env.KAC_PORT || 8003}`;
export default defineConfig({
  root: resolve(import.meta.dirname),
  plugins: [react()],
  build: { outDir: resolve(import.meta.dirname, '../../dist/web'), emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: { host: '127.0.0.1', port: 5174, proxy: { '/api': { target, headers: { host: `127.0.0.1:${process.env.KAC_PORT || 8003}` } }, '/auth': target } },
});
