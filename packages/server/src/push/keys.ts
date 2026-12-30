/**
 * The server's own pair of keys, by which a push service knows that a message is from who the person subscribed to (VAPID, RFC 8292).
 * One pair for the app, made once and kept: a phone or browser is subscribed to its public key, and with another it has to subscribe again.
 */
import { ascii, joined, toBytes, toText, type Bytes } from './bytes';

/** Written as in a URL (base64url), as every other tool for web push writes them. */
export interface PushKeys {
  /** The page gives this to `pushManager.subscribe` as `applicationServerKey`. Anyone may see it. */
  readonly publicKey: string;
  /** Who has this can send to everyone who subscribed. It stays on the server. */
  readonly privateKey: string;
}

const CURVE = { name: 'ECDSA', namedCurve: 'P-256' } as const;

/** A public key written out whole: a 4, then its two numbers of 32 bytes. */
export const PUBLIC_KEY_BYTES = 65;
const NUMBER_BYTES = 32;

/** For how long a push service may take one signature, in seconds. It allows a day at most. */
const VALID = 12 * 60 * 60;

/** Make a pair. `auwla push-keys` prints one, for the server's settings. */
export async function createPushKeys(): Promise<PushKeys> {
  const { privateKey } = await crypto.subtle.generateKey(CURVE, true, ['sign', 'verify']);
  const { x, y, d } = await crypto.subtle.exportKey('jwk', privateKey);
  return { publicKey: toText(joined(new Uint8Array([4]), toBytes(x!), toBytes(y!))), privateKey: d! };
}

/** A public key's bytes, or undefined for a text that is none. */
export function publicKeyIn(text: string): Bytes | undefined {
  try {
    const bytes = toBytes(text);
    return bytes.length === PUBLIC_KEY_BYTES && bytes[0] === 4 ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/** What a request to the push service at `origin` says of who sends it: the `Authorization` header. */
export async function signedFor(origin: string, { publicKey, privateKey }: PushKeys, contact: string, now = Date.now()): Promise<string> {
  const point = publicKeyIn(publicKey);
  let key: CryptoKey;
  try {
    if (point === undefined) {
      throw new Error('it is no public key.');
    }
    key = await crypto.subtle.importKey('jwk', {
      kty: 'EC',
      crv: CURVE.namedCurve,
      x: toText(point.subarray(1, 1 + NUMBER_BYTES)),
      y: toText(point.subarray(1 + NUMBER_BYTES)),
      d: privateKey,
    }, CURVE, false, ['sign']);
  } catch (error) {
    // The key itself is never said: this goes into a log.
    throw new Error('auwla: `keys` for sendPush are no pair of push keys. Fix: Make one with `bunx auwla push-keys`, and give both of its texts as they are.', { cause: error });
  }

  const claims = { aud: origin, exp: Math.floor(now / 1000) + VALID, sub: contact };
  const said = [{ typ: 'JWT', alg: 'ES256' }, claims].map((part) => toText(ascii(JSON.stringify(part)))).join('.');
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, ascii(said));
  return `vapid t=${said}.${toText(new Uint8Array(signature))}, k=${publicKey}`;
}
