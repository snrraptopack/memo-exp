import type { NativeApi } from '../api.ts';

export const vibrate: NativeApi = {
  name: 'vibrate',
  title: 'navigator.vibrate',
  usedAs: { members: ['vibrate'] },
  install: 'installVibrate',
  javaClass: 'VibrateApi',
  swiftClass: 'VibrateApi',
  // One Android grants by itself: the person is not asked, and the store does not show it.
  permissions: ['VIBRATE'],
};
