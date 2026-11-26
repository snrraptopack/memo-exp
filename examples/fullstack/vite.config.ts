/**
 * Fullstack demo — Vite config.
 *
 * One plugin owns the client graph, server graph, generated server-function
 * facade, and HMR-safe request dispatch.
 */
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  root: import.meta.dirname,
  appType: 'custom',
  plugins: [auwla({
    clientEntry: 'main.ts',
    serverEntry: 'server.ts',
    server: 'server',
    runtime: 'bun',
  })],
});
