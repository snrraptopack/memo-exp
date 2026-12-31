/**
 * `@auwla/server/push`: news from the server that reaches a phone or a browser while the app is closed.
 *
 *     const outcome = await sendPush(subscription, { title: 'Ama needs you', body: 'Open her alert', navigate: '/alert/7' }, {
 *       keys: { publicKey: process.env.PUSH_PUBLIC_KEY, privateKey: process.env.PUSH_PRIVATE_KEY },
 *       contact: 'mailto:help@example.com',
 *     });
 *     if (outcome === 'gone') await removeSubscription(subscription.endpoint);
 *
 * It is the web's own push (RFC 8030, 8291, 8292), with nothing but `fetch` and WebCrypto, so it runs wherever a server does. The
 * subscription is what `window.pushManager.subscribe()` gave the page, in a native app or in a browser.
 */
import { ascii, toBytes } from './bytes';
import { closedFor, MOST_BYTES } from './close';
import { publicKeyIn, signedFor, type PushKeys } from './keys';

export { createPushKeys, type PushKeys } from './keys';

/**
 * Where to send, and how to close a message for there: `subscription.toJSON()` in the page. TypeScript's own type for that has
 * nothing in it for certain, so nor has this one, and `sendPush` looks.
 */
export interface PushTarget {
  readonly endpoint?: string;
  readonly keys?: { readonly p256dh?: string; readonly auth?: string };
}

/** What the person sees, by the web's names for a notification. */
export interface PushMessage {
  readonly title: string;
  readonly body?: string;
  /** The page that a press opens: `/alert/7`. */
  readonly navigate: string;
  /** One with the same tag takes the place of the last. */
  readonly tag?: string;
  /** Whether that makes a sound again. */
  readonly renotify?: boolean;
  /** Without a sound or a buzz. */
  readonly silent?: boolean;
  /** When it happened, in milliseconds, if not now: `Date.now()`. */
  readonly timestamp?: number;
  /** Buttons beside it, each with the page it opens. */
  readonly actions?: readonly { readonly action: string; readonly title: string; readonly navigate: string }[];
  readonly lang?: string;
  readonly dir?: 'auto' | 'ltr' | 'rtl';
  /** Pictures, for a browser. A phone shows the app's own. */
  readonly icon?: string;
  readonly image?: string;
  readonly badge?: string;
  /** Something of the app's own, which nobody sees: anything JSON can write. An Android plugin finds it in `onPush`, a browser in `notification.data`. */
  readonly data?: unknown;
}

export interface PushOptions {
  /** The server's pair, whose public key the page subscribed with. A setting that may be missing (`process.env`) is said if it is. */
  readonly keys: { readonly [Key in keyof PushKeys]: string | undefined };
  /** Where the people of a push service can reach yours if something is wrong: `mailto:help@example.com`, or a page. */
  readonly contact: string;
  /** For how many seconds it is worth bringing to a phone that is off. Four weeks if left out. 0: now or never. */
  readonly ttl?: number;
  /** `high`, which it is if left out, wakes a sleeping phone. One that can wait saves its battery. */
  readonly urgency?: 'very-low' | 'low' | 'normal' | 'high';
  /** Of those with the same topic that still wait for a phone to come back, only the last arrives. At most 32 letters and digits. */
  readonly topic?: string;
  readonly signal?: AbortSignal;
}

/** The push service did not take a message. `status` is what it answered. */
export class PushError extends Error {
  override readonly name = 'PushError';

  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const FOUR_WEEKS = 28 * 24 * 60 * 60;
/** The number that says a message needs no service worker, after RFC 8030. */
const DECLARATIVE = 8030;
const SECRET_BYTES = 16;
/** How much of what a push service answers is worth repeating. */
const MOST_SAID = 300;

/**
 * Send `message` to one phone or browser. `'sent'`: its push service took it, and brings it when it can. `'gone'`: nobody is there any
 * more, as after the app was removed, so forget this subscription. Throws a `PushError` when the service refused it for another reason.
 */
export async function sendPush(target: PushTarget, message: PushMessage, options: PushOptions): Promise<'sent' | 'gone'> {
  const { keys, contact, ttl = FOUR_WEEKS, urgency = 'high', topic, signal } = options;
  if (!/^(?:mailto:|https:\/\/)./.test(contact)) {
    throw new Error('auwla: `contact` for sendPush is how a push service reaches you. Fix: Give an address such as `mailto:help@example.com`, or a page that begins with https.');
  }
  if (!message.title || !message.navigate) {
    throw new Error('auwla: sendPush needs a `title` to show and `navigate`, the page that a press opens. Without either, nothing is shown.');
  }
  const { publicKey, privateKey } = keys;
  if (!publicKey || !privateKey) {
    throw new Error(`auwla: sendPush was given no ${publicKey ? 'private' : 'public'} key. Fix: Check that the server has read its settings, such as PUSH_PRIVATE_KEY. \`bunx auwla push-keys\` makes a pair.`);
  }
  const written = ascii(JSON.stringify({ web_push: DECLARATIVE, notification: message }));
  if (written.length > MOST_BYTES) {
    throw new Error(`auwla: this push message has ${written.length} bytes, and a push service takes ${MOST_BYTES}. Fix: Send less, and have the page it opens load the rest.`);
  }

  const { endpoint, receiver, secret } = checked(target);
  const [authorization, body] = await Promise.all([signedFor(endpoint.origin, { publicKey, privateKey }, contact), closedFor(receiver, secret, written)]);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization,
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(ttl),
      urgency,
      ...(topic === undefined ? {} : { topic }),
    },
    body,
    // An address someone gave leads nowhere else.
    redirect: 'manual',
    ...(signal === undefined ? {} : { signal }),
  });
  if (response.ok) {
    await response.body?.cancel();
    return 'sent';
  }
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel();
    return 'gone';
  }
  const said = (await response.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, MOST_SAID);
  throw new PushError(`auwla: the push service at ${endpoint.host} answered ${response.status}${said === '' ? '' : `: ${said}`}.${advice(response.status)}`, response.status);
}

function advice(status: number): string {
  return status === 401 || status === 403 ? ' Fix: Send with the keys that the page subscribed with. After a change of keys, the page has to unsubscribe and subscribe again.'
    : status === 429 ? ' Fix: Send fewer to this one, or wait a while.' : '';
}

/**
 * The parts of a subscription. Whoever uses the app can send the server one, so its address must be one that a push service can have:
 * on the internet by its name, and never something beside the server that only the server can reach.
 */
function checked({ endpoint, keys }: PushTarget) {
  let address: URL | undefined;
  try {
    address = new URL(endpoint ?? '');
  } catch {
    // Said below.
  }
  const isPublic = address !== undefined && address.protocol === 'https:' && address.port === '' && address.username === ''
    && /\.[a-z][a-z\d-]*$/.test(address.hostname) && !/\.(?:local|localhost|internal|lan|home|arpa)$/.test(address.hostname);
  if (address === undefined || !isPublic) {
    throw new Error('auwla: this subscription has no address of a push service. Fix: Keep `subscription.toJSON()` as the page gives it.');
  }

  const receiver = typeof keys?.p256dh === 'string' ? publicKeyIn(keys.p256dh) : undefined;
  let secret: ReturnType<typeof toBytes> | undefined;
  try {
    secret = toBytes(keys?.auth ?? '');
  } catch {
    // Said below.
  }
  if (receiver === undefined || secret?.length !== SECRET_BYTES) {
    throw new Error('auwla: this subscription has no keys to close a message with. Fix: Keep `subscription.toJSON()` as the page gives it, not only its endpoint.');
  }
  return { endpoint: address, receiver, secret };
}
