import type { NativeApi } from '../api.ts';

export const window: NativeApi = {
  name: 'window',
  title: 'window.minimize',
  // Also as code has it that Auwla follows: `b(window, "minimize")`.
  usedAs: { pattern: /\b(?:window|globalThis|self)\s*(?:\?\.|\.|,\s*["'`])\s*(?:minimize|maximize|restore|close)\b/ },
  install: 'installWindowControls',
  // A phone's apps have no window of their own to put away.
  permissions: [],
};
