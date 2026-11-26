import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  root: import.meta.dirname,
  appType: 'custom',
  plugins: [
    auwla({
      clientEntry: 'main.ts',
      serverEntry: 'server.ts',
      server: 'server',
    }),
  ],
});
