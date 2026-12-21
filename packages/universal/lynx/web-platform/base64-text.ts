/**
 * `atob` and `btoa`: base64 for text whose characters are bytes (each from U+0000 to U+00FF),
 * as the HTML standard has them (https://html.spec.whatwg.org/multipage/webappapis.html#atob).
 * Built on this folder's own base64 (`bytes.ts`).
 */
import { base64ToBytes, bytesToBase64 } from './bytes';

/** Text of byte characters as base64. Throws `InvalidCharacterError` for a character above U+00FF. */
export function btoa(data: unknown): string {
  const text = String(data);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0xff) {
      throw new DOMException(`btoa: the character at ${i} is outside Latin-1, so it is not a byte.`, 'InvalidCharacterError');
    }
    bytes[i] = code;
  }
  return bytesToBase64(bytes);
}

/**
 * Base64 back to text of byte characters, read the forgiving way (Infra's "forgiving-base64
 * decode"): spaces, tabs and line breaks anywhere are ignored, and the padding may be left off.
 * Throws `InvalidCharacterError` for text that is still not base64.
 */
export function atob(data: unknown): string {
  let text = String(data).replace(/[\t\n\f\r ]/g, '');
  if (text.length % 4 === 0) {
    text = text.replace(/==?$/, '');
  }
  if (text.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(text)) {
    throw new DOMException('atob: the text is not valid base64.', 'InvalidCharacterError');
  }

  // `bytes.ts` reads padded base64; the bits the last character carries beyond the bytes drop.
  const padded = text + '='.repeat((4 - (text.length % 4)) % 4);
  const bytes = base64ToBytes(padded);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]!);
  return out;
}
