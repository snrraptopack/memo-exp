/**
 * Closing a message so that only the phone or browser it is for can read it, and not the push service that brings it
 * (RFC 8291, packed as RFC 8188 says). `PushSubscription.java` of `@auwla/universal` opens it on a phone.
 */
import { ascii, joined, type Bytes } from './bytes';

const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;
const SALT_BYTES = 16;

/** The size of a part, which a message says though it is only one. A push service takes no more than this in all. */
const PART_BYTES = 4096;

/** What the packing adds to a message: the salt, the size, a key with its length, the end mark, and the seal. */
const PACKING_BYTES = SALT_BYTES + 4 + 1 + 65 + 1 + 16;

/** How long a message may be. */
export const MOST_BYTES = PART_BYTES - PACKING_BYTES;

/** What is new for each message. A test gives the ones of the standard's own example. */
export interface Fresh {
  readonly salt: Bytes;
  readonly privateKey: CryptoKey;
  readonly publicKey: Bytes;
}

async function fresh(): Promise<Fresh> {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
  return {
    salt: crypto.getRandomValues(new Uint8Array(SALT_BYTES)),
    privateKey,
    publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', publicKey)),
  };
}

/** `count` bytes made from `secret` and `salt`, for the use that `info` names (HKDF). */
async function derived(secret: Bytes, salt: Bytes, info: Bytes, count: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, count * 8));
}

/** `message` closed for who has the private key of `receiver`, and `secret`: the `p256dh` and `auth` of a subscription. */
export async function closedFor(receiver: Bytes, secret: Bytes, message: Bytes, given?: Fresh): Promise<Bytes> {
  const { salt, privateKey, publicKey } = given ?? await fresh();
  const theirs = await crypto.subtle.importKey('raw', receiver, CURVE, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, privateKey, 256));
  const both = await derived(shared, secret, joined(ascii('WebPush: info\0'), receiver, publicKey), 32);
  const [key, nonce] = await Promise.all([
    derived(both, salt, ascii('Content-Encoding: aes128gcm\0'), 16),
    derived(both, salt, ascii('Content-Encoding: nonce\0'), 12),
  ]);
  const cipher = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  // The 2 marks the end of the message.
  const closed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, cipher, joined(message, new Uint8Array([2])));

  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, PART_BYTES);
  return joined(salt, size, new Uint8Array([publicKey.length]), publicKey, new Uint8Array(closed));
}
