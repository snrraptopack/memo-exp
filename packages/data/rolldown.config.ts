import { isAbsolute } from 'node:path';
import { defineConfig } from 'rolldown';

export default defineConfig({
  input: {
    index: './src/index.ts',
    internal: './src/internal.ts',
    // Imports nothing, so a server that only answers `json()` loads no runtime with its
    // development check (`@auwla/server`'s `json-check.ts`).
    'json-loss': './src/json-loss.ts',
    plugins: './src/plugins.ts',
  },
  platform: 'neutral',
  transform: { target: 'es2022' },
  // The runtime kernel must stay external: bundling a second copy would
  // duplicate module-level kernel state (active application runtime,
  // extension stores) and silently break per-runtime request isolation.
  // Bare specifiers are external; resolved ids arrive as absolute Windows
  // paths, so isAbsolute() is required instead of a leading-slash check.
  external: (id) => !id.startsWith('.') && !isAbsolute(id),
  output: {
    dir: './dist',
    format: 'esm',
    // One file per source module, as the runtime and router ship. An application's bundler
    // places whole modules in chunks, so a single shared chunk here would put the live
    // transport (`streaming.ts`, `live-multiplex.ts`) on every first page, even when only a
    // lazy route reads a live source.
    preserveModules: true,
    preserveModulesRoot: './src',
    minify: true,
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
  },
});
