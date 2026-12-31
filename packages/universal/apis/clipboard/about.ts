import type { NativeApi } from '../api.ts';

export const clipboard: NativeApi = {
  name: 'clipboard',
  title: 'navigator.clipboard',
  usedAs: { members: ['clipboard'] },
  install: 'installClipboard',
  javaClass: 'ClipboardApi',
  swiftClass: 'ClipboardApi',
  permissions: [],
};
