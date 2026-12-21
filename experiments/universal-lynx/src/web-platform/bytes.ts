/**
 * Bytes as text, and back: the form request and response bodies take between Lynx's two threads
 * and the desktop host.
 *
 * Messages between the threads carry plain values (strings, numbers, arrays and objects), so a
 * body's bytes travel as base64 text. Neither Lynx thread has `atob` or `btoa`, and the background
 * thread has none of the web platform this folder adds to the main thread, so the conversion is
 * written out here, with nothing but `Uint8Array`.
 *
 * https://datatracker.ietf.org/doc/html/rfc4648#section-4
 */

/** The 64 characters of base64, in the order of the six-bit values they stand for. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Each character's six-bit value, by its character code. -1 marks a character base64 never uses. */
const VALUES = new Int16Array(128).fill(-1);
for (let index = 0; index < ALPHABET.length; index++) {
  VALUES[ALPHABET.charCodeAt(index)] = index;
}

/**
 * `bytes` as base64 text. Every three bytes become four characters; the last group is padded
 * with `=` when the bytes do not divide by three.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  // Characters are collected in parts and joined once: adding to one string would copy it each time.
  const parts: string[] = [];
  let index = 0;

  for (; index + 2 < bytes.length; index += 3) {
    const group = (bytes[index]! << 16) | (bytes[index + 1]! << 8) | bytes[index + 2]!;
    parts.push(
      ALPHABET[(group >> 18) & 63]!
        + ALPHABET[(group >> 12) & 63]!
        + ALPHABET[(group >> 6) & 63]!
        + ALPHABET[group & 63]!,
    );
  }

  const left = bytes.length - index;
  if (left === 1) {
    // One byte is eight bits: two characters, then two pads.
    const group = bytes[index]! << 16;
    parts.push(ALPHABET[(group >> 18) & 63]! + ALPHABET[(group >> 12) & 63]! + '==');
  } else if (left === 2) {
    // Two bytes are sixteen bits: three characters, then one pad.
    const group = (bytes[index]! << 16) | (bytes[index + 1]! << 8);
    parts.push(
      ALPHABET[(group >> 18) & 63]!
        + ALPHABET[(group >> 12) & 63]!
        + ALPHABET[(group >> 6) & 63]!
        + '=',
    );
  }

  return parts.join('');
}

/**
 * The bytes base64 `text` stands for. Throws a `TypeError` for text that is not base64, which
 * means a message was damaged on its way, not that a body was unusual.
 */
export function base64ToBytes(text: string): Uint8Array {
  // Padding only tells how many bytes the last group holds; the length below works that out.
  const end = text.endsWith('==') ? text.length - 2 : text.endsWith('=') ? text.length - 1 : text.length;
  if ((text.length % 4) !== 0) {
    throw new TypeError(`auwla: "${text.slice(0, 16)}…" is not base64: its length is not a multiple of four.`);
  }

  // Each character carries six bits; whole bytes are what the characters' bits make.
  const bytes = new Uint8Array(Math.floor((end * 6) / 8));
  let bits = 0;
  let bitCount = 0;
  let written = 0;

  for (let index = 0; index < end; index++) {
    const code = text.charCodeAt(index);
    const value = code < 128 ? VALUES[code]! : -1;
    if (value === -1) {
      throw new TypeError(`auwla: "${text[index]}" at ${index} is not a base64 character.`);
    }

    bits = (bits << 6) | value;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      bytes[written++] = (bits >> bitCount) & 255;
    }
  }

  return bytes;
}

/** `chunks` joined into one array of bytes. */
export function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const chunk of chunks) {
    length += chunk.length;
  }

  const joined = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }

  return joined;
}

/**
 * A copy of the bytes in `source`: an `ArrayBuffer`, or a view of one such as a `Uint8Array` or a
 * `DataView`. A copy, so later writes to the caller's buffer do not change a body already made.
 */
export function copyBytes(source: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (source instanceof ArrayBuffer) {
    return new Uint8Array(source.slice(0));
  }

  return new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice();
}

/** Whether `value` is an `ArrayBuffer` or a view of one, the binary bodies `fetch` accepts. */
export function isBinary(value: unknown): value is ArrayBuffer | ArrayBufferView {
  return value instanceof ArrayBuffer || ArrayBuffer.isView(value);
}
