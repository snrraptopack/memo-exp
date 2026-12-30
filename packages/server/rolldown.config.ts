import { isAbsolute } from 'node:path';
import { defineConfig } from 'rolldown';

export default defineConfig({
  input: {
    internal: './src/internal.ts',
    index: './src/index.ts',
    dom: './src/dom.ts',
    'http-router': './src/http-router.ts',
    push: './src/push/index.ts',
    'ws-bun': './src/websocket/ws-bun.ts',
    'ws-node': './src/websocket/ws-node.ts',
    'ws-cloudflare': './src/websocket/ws-cloudflare.ts',
    'live-cloudflare': './src/live-cloudflare.ts',
  },
  platform: 'node',
  transform: { target: 'node24' },
  external: (id) => !id.startsWith('.') && !isAbsolute(id),
  output: {
    dir: './dist',
    format: 'esm',
    // Response helpers must not initialize an unused renderer or request host.
    preserveModules: true,
    preserveModulesRoot: './src',
    minify: true,
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
  },
});
