import type { NativeApi } from '../api.ts';

export const location: NativeApi = {
  name: 'location',
  title: 'navigator.geolocation',
  usedAs: { members: ['geolocation'] },
  install: 'installGeolocation',
  javaClass: 'LocationApi',
  swiftClass: 'LocationApi',
  permissions: ['ACCESS_COARSE_LOCATION'],
  permissionsWhen: [{
    name: 'ACCESS_FINE_LOCATION',
    // As an option, `{ enableHighAccuracy: true }`, or set later. Only a plain `false` says that it never is.
    pattern: /(?<![.\w$])enableHighAccuracy["'`]?\s*(?::(?!\s*(?:false\b|!1))|[,}])|enableHighAccuracy["'`]?\s*\]?\s*=(?!=|\s*(?:false\b|!1))/,
  }],
  asks: true,
  iphoneAsks: { key: 'NSLocationWhenInUseUsageDescription', otherwise: 'To show what is near you.' },
};
