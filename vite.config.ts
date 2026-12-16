import { Server } from 'node:http';
import { attachGarage } from './server/garage.ts';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [{ name: 'garage', configureServer(vite) { if (vite.httpServer instanceof Server) attachGarage(vite.httpServer); } }],
  root: 'client',
  envDir: '..',
  base: './',
  build: { outDir: '../dist', emptyOutDir: true, rollupOptions: { input: { index: 'client/index.html' } } },
  server: { host: true, port: 5173, strictPort: true, proxy: { '/ws': { target: 'ws://127.0.0.1:2567', ws: true } } },
});
