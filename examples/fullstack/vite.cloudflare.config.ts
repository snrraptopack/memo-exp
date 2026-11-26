import { defineConfig } from 'vite';
import auwla from '@auwla/vite';
import { cloudflare } from '@auwla/vite/cloudflare';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    auwla({ clientEntry: 'main.ts', serverEntry: 'server.ts', server: 'server', runtime: 'cloudflare' }),
    cloudflare(),
  ],
});
