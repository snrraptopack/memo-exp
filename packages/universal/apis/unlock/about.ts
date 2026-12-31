import type { NativeApi } from '../api.ts';

export const unlock: NativeApi = {
  name: 'unlock',
  title: 'unlock',
  // In `app.ts`.
  usedAs: { text: '[auwla-unlock]' },
  install: 'installUnlock',
  javaClass: 'UnlockApi',
  swiftClass: 'UnlockApi',
  // Android grants it by itself: the phone does the asking.
  permissions: ['USE_BIOMETRIC'],
  // It asks before Face ID looks for the first time. Not for a fingerprint, nor for the phone's code.
  iphoneAsks: { key: 'NSFaceIDUsageDescription', otherwise: 'To see that it is you.' },
};
