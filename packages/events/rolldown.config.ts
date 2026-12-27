import { defineConfig } from 'rolldown';

export default defineConfig({
  input: {
    index: './src/index.ts',
  },
  platform: 'browser',
  transform: { target: 'es2022' },
  output: {
    dir: './dist',
    format: 'esm',
    // Keep each modifier in its own module so application bundlers tree-shake
    // every unused modifier (debounce, throttle, flag, outside, ...).
    preserveModules: true,
    preserveModulesRoot: './src',
    minify: true,
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].js',
  },
});
