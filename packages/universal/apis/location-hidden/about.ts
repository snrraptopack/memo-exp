import type { NativeApi } from '../api.ts';

export const locationHidden: NativeApi = {
  name: 'location-hidden',
  title: 'watchPosition with whileHidden',
  // The option `{ whileHidden: '…' }`, or set later. This package's own page only reads it.
  usedAs: { pattern: /(?<![.\w$])whileHidden["'`]?\s*[:,}]|whileHidden["'`]?\s*\]?\s*=(?!=)/ },
  install: 'installHiddenLocation',
  javaClass: 'HiddenLocationApi',
  // The person sees a notification as long as it goes on, which is that one's to ask for.
  needs: ['location', 'notification'],
  permissions: ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'WAKE_LOCK'],
  sensitive: ['FOREGROUND_SERVICE_LOCATION'],
};
