import type { NativeApi } from '../api.ts';

/** The way to an app's plugins, which are native code of its own (`src/build/native-plugins.ts`). */
export const plugins: NativeApi = {
  name: 'plugins',
  title: 'plugins',
  // The text is in `app.ts`.
  usedAs: { text: '[auwla-plugin]' },
  install: 'installPlugins',
  javaClass: 'PluginsApi',
  // Each plugin has its own.
  permissions: [],
};
