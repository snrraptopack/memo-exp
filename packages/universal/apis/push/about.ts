import type { NativeApi } from '../api.ts';

export const push: NativeApi = {
  name: 'push',
  title: 'window.pushManager',
  usedAs: { global: 'pushManager' },
  install: 'installPush',
  javaClass: 'PushApi',
  // What arrives is shown as a notification, which is that one's to ask the person for.
  needs: ['notification'],
  // Google's library names it. A new phone brings the messages without.
  permissions: ['com.google.android.c2dm.permission.RECEIVE'],
  // Google's part of the phone, which receives for every app.
  talksTo: ['com.google.android.gms'],
};
