import type { NativeApi } from '../api.ts';

export const notification: NativeApi = {
  name: 'notification',
  title: 'Notification',
  usedAs: { global: 'Notification' },
  install: 'installNotification',
  javaClass: 'NotificationApi',
  swiftClass: 'NotificationApi',
  permissions: ['POST_NOTIFICATIONS'],
  asks: true,
};
