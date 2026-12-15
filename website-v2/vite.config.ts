import { registerHooks } from 'node:module';
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';
import { docsPrebuildPlugin } from './scripts/prebuild-docs.ts';

// The workspace symlink makes the adapter resolve its optional peer from
// packages/vite (Cloudflare v1). Use this app's v2 peer for that import only.
const adapter = import.meta.resolve('@auwla/vite/cloudflare');
const peer = import.meta.resolve('@cloudflare/vite-plugin');
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@cloudflare/vite-plugin' && context.parentURL === adapter) {
      return { url: peer, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { cloudflare } = await import('@auwla/vite/cloudflare');
hook.deregister();

export default defineConfig({
  appType: 'custom',
  server: { host: '127.0.0.1', port: 4077, strictPort: true },
  // The compiler route loads the editor after initial dependency discovery.
  optimizeDeps: {
    include: [
      '@codemirror/state', '@codemirror/view', '@codemirror/commands',
      '@codemirror/autocomplete', '@codemirror/search',
      '@codemirror/language', '@codemirror/lang-javascript', '@lezer/highlight',
    ],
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
