/**
 * `crypto.randomUUID` and `crypto.getRandomValues`: random numbers nobody can guess.
 * https://developer.mozilla.org/en-US/docs/Web/API/Crypto
 *
 * They answer at once, so the page cannot ask its host for each. The host gives 32 random bytes from the
 * system as the page starts, and ChaCha20 (https://www.rfc-editor.org/rfc/rfc8439) makes as many as the
 * page needs from them, as the systems' own generators do. After each request the key is replaced with
 * bytes that were given to nobody, so what was handed out before cannot be worked out later.
 */
import { chacha20 } from '../../lynx/web-platform/chacha20';
import { DOMException } from '../../lynx/web-platform/dom-exception';
import { defineMissing } from '../../lynx/web-platform/define';

const KEY_BYTES = 32;

/** The most bytes `getRandomValues` gives at once, as on the web. */
const MOST_BYTES = 65536;

let key: Uint8Array | undefined;

if (__MAIN_THREAD__) {
  // `crypto.subtle` is not here.
  defineMissing('crypto', { getRandomValues, randomUUID });
}

/** `seed` is the host's 32 bytes, as a list of numbers. */
export function installRandom(_navigator: Record<string, unknown>, seed: unknown): void {
  key = Uint8Array.from(seed as readonly number[]);
}

function getRandomValues<Values extends ArrayBufferView>(values: Values): Values {
  if (!ArrayBuffer.isView(values) || /Float|DataView/.test(Object.prototype.toString.call(values))) {
    throw new DOMException('crypto.getRandomValues takes an array of whole numbers, such as a Uint8Array.', 'TypeMismatchError');
  }
  if (values.byteLength > MOST_BYTES) {
    throw new DOMException(`crypto.getRandomValues gives at most ${MOST_BYTES} bytes at once.`, 'QuotaExceededError');
  }
  new Uint8Array(values.buffer, values.byteOffset, values.byteLength).set(randomBytes(values.byteLength));
  return values;
}

/** Sixteen random bytes, with the six bits that say so: `3f2b8c1e-…-4…-a…-…`. */
function randomUUID(): string {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function randomBytes(count: number): Uint8Array {
  if (key === undefined) {
    throw new Error('auwla: crypto has random numbers only once the app has started, and in the app itself, not in Lynx Explorer. Call it in a component or a handler, not at the top of a module.');
  }
  const stream = chacha20(key, KEY_BYTES + count);
  key = stream.slice(0, KEY_BYTES);
  return stream.slice(KEY_BYTES);
}
