import type { NativeApi } from '../api.ts';

export const letters: NativeApi = {
  name: 'letters',
  title: 'fillText',
  // Also as it is read by code that Auwla follows: `b(context, "fillText")`.
  // The text is in what draws the words of an `<svg>` (`elements/svg/desktop-words.ts`).
  usedAs: { pattern: /(?:\.|["'])(?:fillText|strokeText|measureText)\b/, text: 'desktop words in drawings' },
  install: 'installLetters',
  permissions: [],
};
