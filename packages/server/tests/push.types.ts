import { sendPush, type PushTarget } from '../src/push';

/** What a page hands its server, and what a server has in its settings, go in as they are. */
declare const subscription: PushSubscription;
void sendPush(subscription.toJSON(), { title: 'Ama needs you', navigate: '/alert/7' }, {
  keys: { publicKey: process.env.PUSH_PUBLIC_KEY, privateKey: process.env.PUSH_PRIVATE_KEY },
  contact: 'mailto:help@example.com',
});

/** As a database gives it back. */
void ({ endpoint: 'https://push.example.net/a', keys: { p256dh: 'a', auth: 'b' }, userId: 7 } satisfies PushTarget & { userId: number });

// @ts-expect-error A message without a page to open is not shown.
void sendPush(subscription.toJSON(), { title: 'Ama needs you' }, { keys: { publicKey: '', privateKey: '' }, contact: 'mailto:help@example.com' });
