import type { NativeApi } from '../api.ts';

export const share: NativeApi = {
  name: 'share',
  title: 'navigator.share',
  usedAs: { members: ['share', 'canShare'] },
  install: 'installShare',
  javaClass: 'ShareApi',
  swiftClass: 'ShareApi',
  permissions: [],
};
