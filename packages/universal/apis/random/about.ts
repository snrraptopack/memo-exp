import type { NativeApi } from '../api.ts';

export const random: NativeApi = {
  name: 'random',
  title: 'crypto',
  usedAs: { global: 'crypto' },
  install: 'installRandom',
  javaClass: 'RandomApi',
  swiftClass: 'RandomApi',
  permissions: [],
};
