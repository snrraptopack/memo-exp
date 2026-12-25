import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  appType: 'custom',
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: process.env.BENCH_RUNTIME === 'node' ? 'node' : 'bun',
    }),
  ],
});
