import type { NativeApi } from '../api.ts';

export const location: NativeApi = {
  name: 'location',
  title: 'navigator.geolocation',
  usedAs: { members: ['geolocation'] },
  install: 'installGeolocation',
  javaClass: 'LocationApi',
  permissions: ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION'],
};
