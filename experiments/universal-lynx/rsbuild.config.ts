import { pluginLynxConfig } from '@lynx-js/config-rsbuild-plugin';
import { pluginLynx } from '@lynx-js/rsbuild-plugin';
import { defineConfig } from '@rsbuild/core';

/** One Lynx bundle per app: `dist/counter.bundle` and `dist/todo.bundle`. */
export default defineConfig({
  environments: { lynx: {} },
  source: {
    entry: {
      counter: './src/counter-page.ts',
      todo: './src/todo-page.ts',
    },
    include: [/[\\/]node_modules[\\/]@lynx-js[\\/]lynx-runtime[\\/]/],
  },
  performance: {
    chunkSplit: { strategy: 'all-in-one' },
  },
  plugins: [
    pluginLynx({ output: { filename: { bundle: '[name].bundle' } } }),
    pluginLynxConfig({ enableEventHandleRefactor: true }),
  ],
});
