import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  appType: 'custom',
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: 'node',
      // The app runs in a desktop window and on a phone too: `auwla build` also writes its
      // native bundle, `dist/native/app.bundle`, which reaches this server for its data.
      universal: true,
    }),
  ],
});
