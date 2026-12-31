import type { NativeApi } from '../api.ts';

export const permissions: NativeApi = {
  name: 'permissions',
  title: 'navigator.permissions',
  // The text is in `app.ts`.
  usedAs: { members: ['permissions'], text: '[auwla-permissions]' },
  install: 'installPermissions',
  javaClass: 'PermissionsApi',
  swiftClass: 'PermissionsApi',
  // It only tells of those the app has for something else.
  permissions: [],
};
