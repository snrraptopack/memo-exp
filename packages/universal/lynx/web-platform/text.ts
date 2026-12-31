/**
 * `TextEncoder` and `TextDecoder` for UTF-8, the only encoding a web platform must have for
 * them. Response bodies are bytes; `response.text()`, `response.json()` and Auwla's streaming
 * reads (`@auwla/data`, `stream-frames.ts`) turn them into text with these.
 *
 * The decoder follows the Encoding Standard's UTF-8 decoder step by step, including what it does
 * with bytes that are not UTF-8 (each bad sequence becomes U+FFFD, or a `TypeError` when `fatal`),
 * and `{ stream: true }`, which keeps a character split between two chunks for the next call.
 *
 * https://encoding.spec.whatwg.org/#utf-8-decoder
 * https://encoding.spec.whatwg.org/#interface-textdecoder
 */

/** The labels the Encoding Standard gives UTF-8. Any other encoding is not available here. */
const UTF8_LABELS = new Set(['unicode-1-1-utf-8', 'unicode11utf8', 'unicode20utf8', 'utf-8', 'utf8', 'x-unicode20utf8']);

/** The character that stands for bytes that are not UTF-8, and for lone surrogates. */
const REPLACEMENT = 0xfffd;

/** The byte order mark. At the start of decoded text it is dropped, unless `ignoreBOM` keeps it. */
const BOM = 0xfeff;

/**
 * Code units are turned into a string in groups of this many, since `String.fromCharCode`
 * takes them as arguments and an engine limits how many one call may have.
 */
const STRING_GROUP = 8192;

export class TextEncoder {
  /** Always `"utf-8"`: a `TextEncoder` writes nothing else. */
  readonly encoding = 'utf-8';

  /** The UTF-8 bytes of `input`. A lone surrogate, which no character is, becomes U+FFFD. */
  encode(input = ''): Uint8Array {
    const text = String(input);
    // Each code unit takes at most three bytes; a pair of them (four bytes) takes two units.
    const bytes = new Uint8Array(text.length * 3);
    const written = writeUtf8(text, bytes).written;
    return bytes.slice(0, written);
  }

  /**
   * Write `source`'s UTF-8 bytes into `destination`, as many whole characters as fit. Returns how
   * many code units of `source` were read and how many bytes were written.
   */
  encodeInto(source: string, destination: Uint8Array): { read: number; written: number } {
    return writeUtf8(String(source), destination);
  }
}

/** Write `text` as UTF-8 into `bytes`, stopping before a character that does not fit whole. */
function writeUtf8(text: string, bytes: Uint8Array): { read: number; written: number } {
  let read = 0;
  let written = 0;

  while (read < text.length) {
    let codePoint = text.charCodeAt(read);
    let units = 1;

    if (codePoint >= 0xd800 && codePoint <= 0xdbff && read + 1 < text.length) {
      // A high surrogate followed by a low one is one character outside the Basic Multilingual Plane.
      const next = text.charCodeAt(read + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
        units = 2;
      }
    }
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      // A surrogate left over is not a character.
      codePoint = REPLACEMENT;
    }

    const size = codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    if (written + size > bytes.length) {
      break;
    }

    if (size === 1) {
      bytes[written] = codePoint;
    } else if (size === 2) {
      bytes[written] = 0xc0 | (codePoint >> 6);
      bytes[written + 1] = 0x80 | (codePoint & 0x3f);
    } else if (size === 3) {
      bytes[written] = 0xe0 | (codePoint >> 12);
      bytes[written + 1] = 0x80 | ((codePoint >> 6) & 0x3f);
      bytes[written + 2] = 0x80 | (codePoint & 0x3f);
    } else {
      bytes[written] = 0xf0 | (codePoint >> 18);
      bytes[written + 1] = 0x80 | ((codePoint >> 12) & 0x3f);
      bytes[written + 2] = 0x80 | ((codePoint >> 6) & 0x3f);
      bytes[written + 3] = 0x80 | (codePoint & 0x3f);
    }

    read += units;
    written += size;
  }

  return { read, written };
}

/**
 * The bytes at the start of `bytes` that end where a character does: all of them, or all but the one to three with which
 * a longer character begins.
 */
export function endOfCharacters(bytes: Uint8Array): number {
  for (let back = 1; back <= 3 && back <= bytes.length; back++) {
    const byte = bytes[bytes.length - back]!;
    if (byte < 0x80) {
      return bytes.length;
    }
    if (byte >= 0xc0) {
      const size = byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : 4;
      return size > back ? bytes.length - back : bytes.length;
    }
  }
  return bytes.length;
}

/** Any character that takes more than one byte, in a string whose characters are bytes. */
const LONGER = /[\x80-\xff]/;

/**
 * The text that the first `end` bytes are, or null if they are not UTF-8. The engine's own functions do all of it: each
 * byte becomes a character, `escape` writes the ones that ASCII has not as `%C3`, and `decodeURIComponent` reads those as
 * the UTF-8 that they are, or throws. Lynx only interprets what is written here, a step for each byte: that took a phone
 * more than two milliseconds for a thousand of them.
 */
function textOfUtf8(bytes: Uint8Array, end: number): string | null {
  if (typeof escape !== 'function') {
    return null;
  }
  let text = '';
  for (let from = 0; from < end;) {
    let to = Math.min(end, from + STRING_GROUP);
    if (to < end) {
      to = from + endOfCharacters(bytes.subarray(from, to));
    }
    const group = String.fromCharCode.apply(null, bytes.subarray(from, to) as unknown as number[]);
    if (LONGER.test(group)) {
      try {
        text += decodeURIComponent(escape(group));
      } catch {
        return null;
      }
    } else {
      text += group;
    }
    from = to;
  }
  return text;
}

export interface TextDecoderOptions {
  /** Throw a `TypeError` on bytes that are not UTF-8, instead of writing U+FFFD. */
  readonly fatal?: boolean;
  /** Keep a byte order mark at the start of the text, instead of dropping it. */
  readonly ignoreBOM?: boolean;
}

export interface TextDecodeOptions {
  /**
   * More bytes follow in a later call: a character the bytes end in the middle of is kept for
   * that call, instead of becoming U+FFFD.
   */
  readonly stream?: boolean;
}

export class TextDecoder {
  readonly encoding = 'utf-8';
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;

  // The decoder's state between calls with `{ stream: true }` (the Encoding Standard's names).
  /** The continuation bytes the current character still needs. */
  private bytesNeeded = 0;
  /** The continuation bytes the current character has had. */
  private bytesSeen = 0;
  /** The current character's bits so far. */
  private codePoint = 0;
  /** The lowest and highest byte the next continuation byte may be, which rules out overlong forms. */
  private lowerBoundary = 0x80;
  private upperBoundary = 0xbf;
  /** Whether the start of the text has been decoded, so a byte order mark there was handled. */
  private started = false;

  constructor(label = 'utf-8', options: TextDecoderOptions = {}) {
    if (!UTF8_LABELS.has(String(label).trim().toLowerCase())) {
      throw new RangeError(`auwla: the encoding "${label}" is not available on a native host; only UTF-8 is.`);
    }

    this.fatal = options.fatal === true;
    this.ignoreBOM = options.ignoreBOM === true;
  }

  /** The text `input`'s bytes stand for, after any bytes an earlier streaming call kept. */
  decode(input?: ArrayBuffer | ArrayBufferView, options: TextDecodeOptions = {}): string {
    const bytes = input === undefined
      ? new Uint8Array(0)
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    const stream = options.stream === true;

    const units: number[] = [];
    const parts: string[] = [];
    let index = 0;
    if (this.bytesNeeded === 0) {
      // All but a character that these bytes end in the middle of. The engine reads that in one go, if it is UTF-8.
      const whole = endOfCharacters(bytes);
      const text = whole === 0 ? '' : textOfUtf8(bytes, whole);
      if (text !== null && text !== '') {
        parts.push(!this.started && !this.ignoreBOM && text.charCodeAt(0) === BOM ? text.slice(1) : text);
        this.started = true;
        index = whole;
      }
    }
    const emit = (codePoint: number) => {
      if (!this.started) {
        // Only the text's first character can be a byte order mark to drop.
        this.started = true;
        if (codePoint === BOM && !this.ignoreBOM) {
          return;
        }
      }

      if (codePoint >= 0x10000) {
        // Outside the Basic Multilingual Plane: two code units, a surrogate pair.
        const offset = codePoint - 0x10000;
        units.push(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
      } else {
        units.push(codePoint);
      }

      if (units.length >= STRING_GROUP) {
        parts.push(String.fromCharCode(...units));
        units.length = 0;
      }
    };
    const error = () => {
      if (this.fatal) {
        this.reset();
        throw new TypeError('auwla: the bytes are not valid UTF-8.');
      }
      emit(REPLACEMENT);
    };

    while (index < bytes.length) {
      const byte = bytes[index]!;

      if (this.bytesNeeded === 0) {
        index++;
        if (byte <= 0x7f) {
          emit(byte);
        } else if (byte >= 0xc2 && byte <= 0xdf) {
          this.bytesNeeded = 1;
          this.codePoint = byte & 0x1f;
        } else if (byte >= 0xe0 && byte <= 0xef) {
          // E0 must be followed by A0..BF (no overlong form); ED by 80..9F (no surrogate).
          if (byte === 0xe0) this.lowerBoundary = 0xa0;
          if (byte === 0xed) this.upperBoundary = 0x9f;
          this.bytesNeeded = 2;
          this.codePoint = byte & 0xf;
        } else if (byte >= 0xf0 && byte <= 0xf4) {
          // F0 must be followed by 90..BF (no overlong form); F4 by 80..8F (nothing past U+10FFFF).
          if (byte === 0xf0) this.lowerBoundary = 0x90;
          if (byte === 0xf4) this.upperBoundary = 0x8f;
          this.bytesNeeded = 3;
          this.codePoint = byte & 0x7;
        } else {
          error();
        }
        continue;
      }

      if (byte < this.lowerBoundary || byte > this.upperBoundary) {
        // The character ends early. Its bytes so far are one error, and this byte starts afresh:
        // it is read again, so `index` stays.
        this.clearCharacter();
        error();
        continue;
      }

      index++;
      this.lowerBoundary = 0x80;
      this.upperBoundary = 0xbf;
      this.codePoint = (this.codePoint << 6) | (byte & 0x3f);
      this.bytesSeen++;

      if (this.bytesSeen === this.bytesNeeded) {
        const codePoint = this.codePoint;
        this.clearCharacter();
        emit(codePoint);
      }
    }

    if (!stream) {
      // The bytes are all here: a character still waiting for bytes is an error, and the next
      // call starts a new text, with its own byte order mark.
      if (this.bytesNeeded !== 0) {
        this.clearCharacter();
        error();
      }
      this.started = false;
    }

    parts.push(String.fromCharCode(...units));
    return parts.join('');
  }

  /** Forget the character in progress. */
  private clearCharacter(): void {
    this.bytesNeeded = 0;
    this.bytesSeen = 0;
    this.codePoint = 0;
    this.lowerBoundary = 0x80;
    this.upperBoundary = 0xbf;
  }

  /** Forget everything, as after a fatal error, so the decoder can be used again. */
  private reset(): void {
    this.clearCharacter();
    this.started = false;
  }
}

/** One shared encoder and decoder for this folder's own use: neither keeps state between calls. */
export const utf8Encoder = new TextEncoder();
export const utf8Decoder = new TextDecoder();
