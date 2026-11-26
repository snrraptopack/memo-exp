import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  root: import.meta.dirname,
  appType: 'custom',
  server: { host: '127.0.0.1', port: 3100, strictPort: true },
  plugins: [auwla({
    clientEntry: 'main.ts',
    serverEntry: 'server.ts',
    server: 'server',
    runtime: 'bun',
  })],
});
