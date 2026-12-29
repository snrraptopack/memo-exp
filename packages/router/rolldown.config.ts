import { defineConfig } from 'rolldown';

export default defineConfig({
  input: {
    index: './src/index.ts',
    internal: './src/internal.ts',
    plugins: './src/plugins.ts',
  },
  platform: 'browser',
  // Share the application kernel with compiled components; a bundled copy
  // would collect readiness in a different runtime/extension store.
  external: id => id === '@auwla/runtime' || id.startsWith('@auwla/runtime/'),
  transform: { target: 'es2022' },
  output: {
    dir: './dist',
    format: 'esm',
    preserveModules: true,
    preserveModulesRoot: './src',
    minify: true,
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
  },
});
