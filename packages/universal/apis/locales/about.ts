import type { NativeApi } from '../api.ts';

export const locales: NativeApi = {
  name: 'locales',
  title: 'Intl and toLocaleString',
  usedAs: { global: 'Intl', pattern: /[."'`]toLocale(?:Date|Time)?String\b/ },
  install: 'installLocales',
  javaClass: 'LocalesApi',
  swiftClass: 'LocalesApi',
  permissions: [],
};
