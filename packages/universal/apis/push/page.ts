/**
 * `window.pushManager` on a phone: news from the app's server that arrives while the app is closed.
 *
 *     const subscription = await window.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: PUBLIC_KEY });
 *     await saveSubscription(subscription.toJSON());
 *
 * It is the web's own push, in the form without a service worker (https://webkit.org/blog/16535/meet-declarative-web-push/): the
 * message says by itself what to show, and the page that a press opens. The phone does both with none of the app running. Google
 * brings it, to an address that takes the web's messages (RFC 8030, 8291, 8292), so a server sends to a phone as it does to a browser,
 * and the app needs no account with anyone.
 *
 * https://www.w3.org/TR/push-api/
 */
import { callHost } from '../../lynx/host/host-calls';
import { base64ToBytes, bytesToBase64 } from '../../lynx/web-platform/bytes';
import { currentLocation } from '../../lynx/window/location';

/** What the host keeps of a subscription, but for its private key. Each key is written as in a URL (base64url). */
interface Kept {
  readonly endpoint: string;
  readonly applicationServerKey: string;
  readonly p256dh: string;
  readonly auth: string;
}

interface Options {
  readonly userVisibleOnly?: boolean;
  readonly applicationServerKey?: string | ArrayBuffer | ArrayBufferView | null;
}

/** How many bytes a public key has, and the first of them, for a point written out whole. */
const KEY_BYTES = 65;
const WHOLE_POINT = 4;

const inURL = (base64: string) => base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const bytesOf = (written: string) => base64ToBytes(written.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(written.length / 4) * 4, '='));

/** The server's public key as the host takes it, whichever way the app has it. */
function serverKey(given: Options['applicationServerKey']): string {
  let bytes: Uint8Array | undefined;
  try {
    bytes = typeof given === 'string' ? bytesOf(given)
      : ArrayBuffer.isView(given) ? new Uint8Array(given.buffer, given.byteOffset, given.byteLength)
        : given instanceof ArrayBuffer ? new Uint8Array(given) : undefined;
  } catch {
    // No base64 at all.
  }
  if (bytes?.length !== KEY_BYTES || bytes[0] !== WHOLE_POINT) {
    throw new DOMException(
      'pushManager.subscribe needs `applicationServerKey`, the public key of your server. Fix: Make a pair with `bunx auwla push-keys`, and give it PUSH_PUBLIC_KEY.',
      'InvalidAccessError',
    );
  }
  return inURL(bytesToBase64(bytes));
}

class NativePushSubscription {
  readonly expirationTime = null;
  readonly options: { readonly userVisibleOnly: true; readonly applicationServerKey: ArrayBuffer };

  constructor(private readonly kept: Kept) {
    this.options = { userVisibleOnly: true, applicationServerKey: bytesOf(kept.applicationServerKey).buffer as ArrayBuffer };
  }

  get endpoint(): string {
    return this.kept.endpoint;
  }

  getKey(name: string): ArrayBuffer | null {
    return name === 'p256dh' || name === 'auth' ? bytesOf(this.kept[name]).buffer as ArrayBuffer : null;
  }

  toJSON(): { readonly endpoint: string; readonly expirationTime: null; readonly keys: { readonly p256dh: string; readonly auth: string } } {
    const { endpoint, p256dh, auth } = this.kept;
    return { endpoint, expirationTime: null, keys: { p256dh, auth } };
  }

  /** Whether there was one to end. */
  async unsubscribe(): Promise<boolean> {
    return await callHost('push', 'unsubscribe', this.kept.endpoint) as boolean;
  }
}

export function installPush(): void {
  /** Where the app's pages are, for the host to know one of them in a message by its whole address. */
  const origin = () => currentLocation()?.origin ?? '';
  const made = (kept: unknown) => (kept === null ? null : new NativePushSubscription(kept as Kept));

  (globalThis as unknown as Record<string, unknown>).pushManager = {
    async subscribe(options: Options = {}): Promise<NativePushSubscription | null> {
      if (options.userVisibleOnly !== true) {
        throw new DOMException('pushManager.subscribe takes `userVisibleOnly: true` only: each message shows the person a notification.', 'NotAllowedError');
      }
      return made(await callHost('push', 'subscribe', { key: serverKey(options.applicationServerKey), origin: origin() }));
    },

    /** The one this phone has, or null. Its address may be another than last time, so give it to the server each time the app starts. */
    async getSubscription(): Promise<NativePushSubscription | null> {
      return made(await callHost('push', 'get', origin()));
    },

    async permissionState(): Promise<'granted' | 'denied' | 'prompt'> {
      return await callHost('push', 'permission') as 'granted' | 'denied' | 'prompt';
    },
  };
}
