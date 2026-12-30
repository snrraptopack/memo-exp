import type { NativeApi } from '../api.ts';

export const unlock: NativeApi = {
  name: 'unlock',
  title: 'unlock',
  // In `app.ts`.
  usedAs: { text: '[auwla-unlock]' },
  install: 'installUnlock',
  javaClass: 'UnlockApi',
  // Android grants it by itself: the phone does the asking.
  permissions: ['USE_BIOMETRIC'],
};
