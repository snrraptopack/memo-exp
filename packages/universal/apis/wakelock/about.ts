import type { NativeApi } from '../api.ts';

export const wakelock: NativeApi = {
  name: 'wakelock',
  title: 'navigator.wakeLock',
  usedAs: { members: ['wakeLock'] },
  install: 'installWakeLock',
  javaClass: 'WakelockApi',
  swiftClass: 'WakelockApi',
  // Android lets a window keep its screen on without any.
  permissions: [],
};
