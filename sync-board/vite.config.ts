import auwla from '@auwla/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  appType: 'custom',
  server: {
    host: '127.0.0.1',
    port: 3082,
  },
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: 'vercel-bun',
    }),
  ],
});
