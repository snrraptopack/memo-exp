import { defineConfig } from 'vite';
import auwla from '@auwla/vite';
import { cloudflare } from '@auwla/vite/cloudflare';
import { docsPrebuildPlugin } from './scripts/prebuild-docs';

export default defineConfig({
  appType: 'custom',
  server: {
    host: '127.0.0.1',
    port: 3080,
    strictPort: true,
  },
  plugins: [
    docsPrebuildPlugin(),
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: 'cloudflare',
    }),
    cloudflare(),
  ],
});
