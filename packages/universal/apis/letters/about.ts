import type { NativeApi } from '../api.ts';

export const letters: NativeApi = {
  name: 'letters',
  title: 'fillText',
  // Also as it is read by code that Auwla follows: `b(context, "fillText")`.
  usedAs: { pattern: /(?:\.|["'])(?:fillText|strokeText|measureText)\b/ },
  install: 'installLetters',
  permissions: [],
};
