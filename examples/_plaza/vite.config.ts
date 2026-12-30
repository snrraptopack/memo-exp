import { defineConfig } from 'vite';
import auwla from '@auwla/vite';
import { cloudflare } from '@auwla/vite/cloudflare';

export default defineConfig({
  appType: 'custom',
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: 'cloudflare',
      universal: true,
    }),
    // Runs the server in workerd with the bindings in wrangler.jsonc.
    cloudflare(),
  ],
});
