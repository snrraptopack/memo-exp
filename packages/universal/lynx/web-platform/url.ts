/**
 * `URL` and `URLSearchParams` for Lynx's main thread, which has neither. Auwla's router reads
 * every path with `URL`, and its data layer builds every request's address with it.
 *
 * This follows the URL Standard's parser and serializer (https://url.spec.whatwg.org/): the same
 * states, the same percent-encode sets, the same host parsing (domains, IPv4 in all its forms,
 * IPv6, opaque hosts), the same setters. It is checked against the web platform tests' URL cases
 * (`tests/url.test.ts`).
 *
 * One part is smaller than the standard's: a domain with non-ASCII letters is lowercased and
 * written as Punycode (`xn--`), without Unicode's full IDNA mapping (UTS #46), whose tables alone
 * are larger than this whole file. Such a domain still parses, and an ASCII one, which is what an
 * app's server has, is exactly as in a browser. `tests/url.test.ts` lists the test cases this
 * changes.
 *
 * `URL.createObjectURL` and `revokeObjectURL` come with `Blob` (`blob-globals.ts`).
 */
import { TextDecoder } from './text';

// ---------------------------------------------------------------------------------------------
// Code points and percent-encoding
// ---------------------------------------------------------------------------------------------

/** The schemes the standard treats specially, each with its default port (`null`: none). */
const SPECIAL_SCHEMES: Readonly<Record<string, number | null>> = {
  ftp: 21,
  file: null,
  http: 80,
  https: 443,
  ws: 80,
  wss: 443,
};

function isSpecialScheme(scheme: string): boolean {
  return Object.prototype.hasOwnProperty.call(SPECIAL_SCHEMES, scheme);
}

function defaultPort(scheme: string): number | null {
  return isSpecialScheme(scheme) ? SPECIAL_SCHEMES[scheme]! : null;
}

const isASCIIDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isASCIIHexDigit = (c: number) => isASCIIDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
const isASCIIAlpha = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const isASCIIAlphanumeric = (c: number) => isASCIIAlpha(c) || isASCIIDigit(c);

/** A set of code points that must be percent-encoded, as a test on one code point. */
type EncodeSet = (c: number) => boolean;

const C0_CONTROL_SET: EncodeSet = (c) => c < 0x20 || c > 0x7e;
const FRAGMENT_SET: EncodeSet = (c) => C0_CONTROL_SET(c) || c === 0x20 || c === 0x22 || c === 0x3c || c === 0x3e || c === 0x60;
const QUERY_SET: EncodeSet = (c) => C0_CONTROL_SET(c) || c === 0x20 || c === 0x22 || c === 0x23 || c === 0x3c || c === 0x3e;
const SPECIAL_QUERY_SET: EncodeSet = (c) => QUERY_SET(c) || c === 0x27;
const PATH_SET: EncodeSet = (c) => QUERY_SET(c) || c === 0x3f || c === 0x5e || c === 0x60 || c === 0x7b || c === 0x7d;
const USERINFO_SET: EncodeSet = (c) =>
  PATH_SET(c) || c === 0x2f || c === 0x3a || c === 0x3b || c === 0x3d || c === 0x40 || (c >= 0x5b && c <= 0x5d) || c === 0x7c;
const COMPONENT_SET: EncodeSet = (c) => USERINFO_SET(c) || (c >= 0x24 && c <= 0x26) || c === 0x2b || c === 0x2c;
const FORM_SET: EncodeSet = (c) => COMPONENT_SET(c) || c === 0x21 || (c >= 0x27 && c <= 0x29) || c === 0x7e;

/** The UTF-8 bytes of one code point. */
function utf8Bytes(c: number): number[] {
  if (c < 0x80) return [c];
  if (c < 0x800) return [0xc0 | (c >> 6), 0x80 | (c & 0x3f)];
  if (c < 0x10000) return [0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)];
  return [0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)];
}

function hexByte(byte: number): string {
  return `%${byte < 0x10 ? '0' : ''}${byte.toString(16).toUpperCase()}`;
}

/** One code point, percent-encoded when `set` holds it. A lone surrogate is encoded as U+FFFD. */
function encodeCodePoint(c: number, set: EncodeSet, spaceAsPlus = false): string {
  if (spaceAsPlus && c === 0x20) return '+';
  if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
  if (!set(c)) return String.fromCodePoint(c);
  return utf8Bytes(c).map(hexByte).join('');
}

/** A whole string, percent-encoded with `set`. */
function encodeString(text: string, set: EncodeSet, spaceAsPlus = false): string {
  let out = '';
  for (const char of text) out += encodeCodePoint(char.codePointAt(0)!, set, spaceAsPlus);
  return out;
}

/** The bytes a string stands for, `%XX` decoded and everything else as UTF-8. */
function percentDecode(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) bytes.push(...utf8Bytes(char.codePointAt(0)!));
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]!;
    if (byte === 0x25 && i + 2 < bytes.length && isASCIIHexDigit(bytes[i + 1]!) && isASCIIHexDigit(bytes[i + 2]!)) {
      out.push(parseInt(String.fromCharCode(bytes[i + 1]!, bytes[i + 2]!), 16));
      i += 2;
    } else {
      out.push(byte);
    }
  }
  return new Uint8Array(out);
}

/** UTF-8 to text, with U+FFFD for bytes that are not UTF-8 (the standard's "UTF-8 decode without BOM"). */
const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });

// ---------------------------------------------------------------------------------------------
// Hosts
// ---------------------------------------------------------------------------------------------

/** A parsed host: a domain or opaque host as text, an IPv4 address as a number, IPv6 as 8 pieces. */
type Host = string | number | readonly number[];

const FORBIDDEN_HOST = new Set([0x00, 0x09, 0x0a, 0x0d, 0x20, 0x23, 0x2f, 0x3a, 0x3c, 0x3e, 0x3f, 0x40, 0x5b, 0x5c, 0x5d, 0x5e, 0x7c]);
const isForbiddenHost = (c: number) => FORBIDDEN_HOST.has(c);
const isForbiddenDomain = (c: number) => isForbiddenHost(c) || (c >= 0x00 && c <= 0x1f) || c === 0x25 || c === 0x7f;

/** Parse a host (the standard's "host parser"). `null` means failure. */
function parseHost(input: string, isOpaque: boolean): Host | null {
  if (input.startsWith('[')) {
    if (!input.endsWith(']')) return null;
    return parseIPv6(input.slice(1, -1));
  }

  if (isOpaque) {
    for (const char of input) {
      if (isForbiddenHost(char.codePointAt(0)!)) return null;
    }
    return encodeString(input, C0_CONTROL_SET);
  }

  const domain = utf8.decode(percentDecode(input));
  const asciiDomain = domainToASCII(domain);
  if (asciiDomain === null || asciiDomain === '') return null;
  for (let i = 0; i < asciiDomain.length; i++) {
    if (isForbiddenDomain(asciiDomain.charCodeAt(i))) return null;
  }

  if (endsInANumber(asciiDomain)) return parseIPv4(asciiDomain);
  return asciiDomain;
}

/**
 * A domain as ASCII: mapped, lowercased, and with each label that is not ASCII written as
 * Punycode. This is where the standard runs Unicode's IDNA mapping (UTS #46); here it is the
 * small part of it in `mapDomain` (see the top of the file).
 */
function domainToASCII(domain: string): string | null {
  const mapped = mapDomain(domain);
  if (mapped === null) return null;
  const labels = mapped.toLowerCase().split('.');
  const out: string[] = [];
  for (const label of labels) {
    if (/^[\x00-\x7f]*$/.test(label)) {
      // An ASCII label that claims to be Punycode must decode as Punycode.
      if (label.startsWith('xn--') && punycodeDecode(label.slice(4)) === null) return null;
      out.push(label);
    } else {
      const encoded = punycodeEncode(label);
      if (encoded === null) return null;
      out.push(`xn--${encoded}`);
    }
  }
  return out.join('.');
}

/**
 * The part of UTS #46's mapping a domain gets here: the full-width forms of ASCII become ASCII
 * (as in `Ｇｏ.com` or `０Ｘｃ０．０２５０．０１`), Unicode's other dots become dots, spaces become
 * a space (which a host cannot hold), invisible characters IDNA ignores are dropped, and what IDNA
 * never allows (C1 controls, noncharacters, U+FFFD) fails the domain. `null` means failure.
 */
function mapDomain(domain: string): string | null {
  let out = '';
  for (const char of domain) {
    const c = char.codePointAt(0)!;
    if (c >= 0xff01 && c <= 0xff5e) {
      // Full-width ASCII, U+FF01 to U+FF5E, sits 0xFEE0 above ASCII.
      out += String.fromCharCode(c - 0xfee0);
    } else if (c === 0x3002 || c === 0xff61) {
      out += '.';
    } else if (c === 0x00a0 || c === 0x3000) {
      out += ' ';
    } else if (c === 0x00ad || c === 0x034f || (c >= 0x180b && c <= 0x180f) || c === 0x200b || c === 0x2060 || (c >= 0xfe00 && c <= 0xfe0f) || c === 0xfeff) {
      // Ignored by IDNA: soft hyphen, joiners and variation selectors that change nothing.
    } else if ((c >= 0x80 && c <= 0x9f) || (c >= 0xfdd0 && c <= 0xfdef) || (c & 0xfffe) === 0xfffe || c === 0xfffd) {
      return null;
    } else {
      out += char;
    }
  }
  return out;
}

/** Whether a domain's last label is a number, which makes the whole host an IPv4 address. */
function endsInANumber(input: string): boolean {
  const parts = input.split('.');
  if (parts[parts.length - 1] === '') {
    if (parts.length === 1) return false;
    parts.pop();
  }
  const last = parts[parts.length - 1]!;
  if (last !== '' && /^[0-9]+$/.test(last)) return true;
  return parseIPv4Number(last) !== null;
}

/** One part of an IPv4 address: decimal, octal (leading 0) or hexadecimal (0x). */
function parseIPv4Number(input: string): number | null {
  if (input === '') return null;
  let radix = 10;
  if (input.length >= 2 && (input.startsWith('0x') || input.startsWith('0X'))) {
    radix = 16;
    input = input.slice(2);
  } else if (input.length >= 2 && input.startsWith('0')) {
    radix = 8;
    input = input.slice(1);
  }
  if (input === '') return 0;
  const digits = radix === 10 ? /^[0-9]+$/ : radix === 16 ? /^[0-9a-fA-F]+$/ : /^[0-7]+$/;
  if (!digits.test(input)) return null;
  return parseInt(input, radix);
}

/** An IPv4 address, as its 32-bit number. Each part but the last is a byte; the last fills the rest. */
function parseIPv4(input: string): number | null {
  const parts = input.split('.');
  if (parts[parts.length - 1] === '' && parts.length > 1) parts.pop();
  if (parts.length > 4) return null;

  const numbers: number[] = [];
  for (const part of parts) {
    const number = parseIPv4Number(part);
    if (number === null) return null;
    numbers.push(number);
  }
  for (let i = 0; i < numbers.length - 1; i++) {
    if (numbers[i]! > 255) return null;
  }
  if (numbers[numbers.length - 1]! >= 256 ** (5 - numbers.length)) return null;

  let address = numbers[numbers.length - 1]!;
  for (let i = 0; i < numbers.length - 1; i++) {
    address += numbers[i]! * 256 ** (3 - i);
  }
  return address;
}

/** An IPv6 address, as its eight 16-bit pieces (the standard's "IPv6 parser"). */
function parseIPv6(input: string): number[] | null {
  const address = [0, 0, 0, 0, 0, 0, 0, 0];
  let pieceIndex = 0;
  let compress: number | null = null;
  let pointer = 0;
  const at = (i: number) => (i < input.length ? input.charCodeAt(i) : -1);

  if (at(pointer) === 0x3a) {
    if (at(pointer + 1) !== 0x3a) return null;
    pointer += 2;
    pieceIndex++;
    compress = pieceIndex;
  }

  while (at(pointer) !== -1) {
    if (pieceIndex === 8) return null;
    if (at(pointer) === 0x3a) {
      if (compress !== null) return null;
      pointer++;
      pieceIndex++;
      compress = pieceIndex;
      continue;
    }

    let value = 0;
    let length = 0;
    while (length < 4 && isASCIIHexDigit(at(pointer))) {
      value = value * 0x10 + parseInt(input[pointer]!, 16);
      pointer++;
      length++;
    }

    if (at(pointer) === 0x2e) {
      // An IPv4 address in the last two pieces, as in ::ffff:192.168.0.1.
      if (length === 0) return null;
      pointer -= length;
      if (pieceIndex > 6) return null;
      let numbersSeen = 0;
      while (at(pointer) !== -1) {
        let ipv4Piece: number | null = null;
        if (numbersSeen > 0) {
          if (at(pointer) === 0x2e && numbersSeen < 4) pointer++;
          else return null;
        }
        if (!isASCIIDigit(at(pointer))) return null;
        while (isASCIIDigit(at(pointer))) {
          const number = at(pointer) - 0x30;
          if (ipv4Piece === null) ipv4Piece = number;
          else if (ipv4Piece === 0) return null;
          else ipv4Piece = ipv4Piece * 10 + number;
          if (ipv4Piece > 255) return null;
          pointer++;
        }
        address[pieceIndex] = address[pieceIndex]! * 0x100 + ipv4Piece!;
        numbersSeen++;
        if (numbersSeen === 2 || numbersSeen === 4) pieceIndex++;
      }
      if (numbersSeen !== 4) return null;
      break;
    } else if (at(pointer) === 0x3a) {
      pointer++;
      if (at(pointer) === -1) return null;
    } else if (at(pointer) !== -1) {
      return null;
    }

    address[pieceIndex] = value;
    pieceIndex++;
  }

  if (compress !== null) {
    let swaps = pieceIndex - compress;
    pieceIndex = 7;
    while (pieceIndex !== 0 && swaps > 0) {
      const swapWith = compress + swaps - 1;
      [address[pieceIndex], address[swapWith]] = [address[swapWith]!, address[pieceIndex]!];
      pieceIndex--;
      swaps--;
    }
  } else if (pieceIndex !== 8) {
    return null;
  }
  return address;
}

/** A host as text: IPv4 dotted, IPv6 in brackets with its longest run of zeros compressed. */
function serializeHost(host: Host): string {
  if (typeof host === 'number') {
    const parts: number[] = [];
    let n = host;
    for (let i = 0; i < 4; i++) {
      parts.unshift(n % 256);
      n = Math.floor(n / 256);
    }
    return parts.join('.');
  }
  if (typeof host === 'string') return host;

  // The first longest run of two or more zero pieces is written as "::".
  let compress = -1;
  let longest = 1;
  for (let i = 0; i < 8; ) {
    if (host[i] !== 0) {
      i++;
      continue;
    }
    let end = i;
    while (end < 8 && host[end] === 0) end++;
    if (end - i > longest) {
      longest = end - i;
      compress = i;
    }
    i = end;
  }

  let out = '[';
  let ignoreZero = false;
  for (let i = 0; i < 8; i++) {
    if (ignoreZero && host[i] === 0) continue;
    ignoreZero = false;
    if (compress === i) {
      out += i === 0 ? '::' : ':';
      ignoreZero = true;
      continue;
    }
    out += host[i]!.toString(16);
    if (i !== 7) out += ':';
  }
  return `${out}]`;
}

// Punycode (RFC 3492), for domain labels that are not ASCII.

const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 128;

function adaptBias(delta: number, points: number, first: boolean): number {
  delta = first ? Math.floor(delta / DAMP) : delta >> 1;
  delta += Math.floor(delta / points);
  let k = 0;
  while (delta > ((BASE - T_MIN) * T_MAX) >> 1) {
    delta = Math.floor(delta / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * delta) / (delta + SKEW));
}

const digitChar = (d: number) => String.fromCharCode(d < 26 ? d + 97 : d + 22);

/** A label's Punycode, without the "xn--". */
function punycodeEncode(label: string): string | null {
  const points = Array.from(label, (char) => char.codePointAt(0)!);
  let out = points.filter((c) => c < 0x80).map((c) => String.fromCharCode(c)).join('');
  const basic = out.length;
  let handled = basic;
  if (basic > 0) out += '-';

  let n = INITIAL_N;
  let delta = 0;
  let bias = INITIAL_BIAS;
  while (handled < points.length) {
    let m = Infinity;
    for (const c of points) if (c >= n && c < m) m = c;
    delta += (m - n) * (handled + 1);
    if (!Number.isSafeInteger(delta)) return null;
    n = m;
    for (const c of points) {
      if (c < n) delta++;
      if (c === n) {
        let q = delta;
        for (let k = BASE; ; k += BASE) {
          const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
          if (q < t) break;
          out += digitChar(t + ((q - t) % (BASE - t)));
          q = Math.floor((q - t) / (BASE - t));
        }
        out += digitChar(q);
        bias = adaptBias(delta, handled + 1, handled === basic);
        delta = 0;
        handled++;
      }
    }
    delta++;
    n++;
  }
  return out;
}

/** A label's text from its Punycode, or `null` when it is not valid Punycode. */
function punycodeDecode(input: string): string | null {
  const output: number[] = [];
  const separator = input.lastIndexOf('-');
  for (let i = 0; i < Math.max(separator, 0); i++) {
    const c = input.charCodeAt(i);
    if (c >= 0x80) return null;
    output.push(c);
  }

  let n = INITIAL_N;
  let bias = INITIAL_BIAS;
  let i = 0;
  for (let index = separator > 0 ? separator + 1 : 0; index < input.length; ) {
    const oldI = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (index >= input.length) return null;
      const c = input.charCodeAt(index++);
      const digit = c - 48 < 10 ? c - 22 : c - 65 < 26 ? c - 65 : c - 97 < 26 ? c - 97 : BASE;
      if (digit >= BASE) return null;
      i += digit * w;
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (digit < t) break;
      w *= BASE - t;
      if (!Number.isSafeInteger(i) || !Number.isSafeInteger(w)) return null;
    }
    bias = adaptBias(i - oldI, output.length + 1, oldI === 0);
    n += Math.floor(i / (output.length + 1));
    i %= output.length + 1;
    if (n > 0x10ffff) return null;
    output.splice(i++, 0, n);
  }
  return String.fromCodePoint(...output);
}

// ---------------------------------------------------------------------------------------------
// The URL record and its parser
// ---------------------------------------------------------------------------------------------

/** A URL's parts, as the standard keeps them. */
interface URLRecord {
  scheme: string;
  username: string;
  password: string;
  host: Host | null;
  port: number | null;
  /** The path's segments; or, for a URL like `mailto:a@b`, one opaque string. */
  path: string[] | string;
  query: string | null;
  fragment: string | null;
}

type State =
  | 'scheme start' | 'scheme' | 'no scheme' | 'special relative or authority' | 'path or authority'
  | 'relative' | 'relative slash' | 'special authority slashes' | 'special authority ignore slashes'
  | 'authority' | 'host' | 'hostname' | 'port' | 'file' | 'file slash' | 'file host'
  | 'path start' | 'path' | 'opaque path' | 'query' | 'fragment';

/** Returned by the parser when a setter's change is refused (the URL stays as it was). */
const UNCHANGED = Symbol('unchanged');

const EOF = -1;

function isWindowsDriveLetter(text: string, normalizedOnly = false): boolean {
  return text.length === 2 && isASCIIAlpha(text.charCodeAt(0)) && (text[1] === ':' || (!normalizedOnly && text[1] === '|'));
}

/** Whether `points` from `i` start with a Windows drive letter, as in `C:/`. */
function startsWithWindowsDriveLetter(points: readonly number[], i: number): boolean {
  if (points.length - i < 2) return false;
  if (!isASCIIAlpha(points[i]!) || (points[i + 1] !== 0x3a && points[i + 1] !== 0x7c)) return false;
  if (points.length - i === 2) return true;
  const after = points[i + 2];
  return after === 0x2f || after === 0x5c || after === 0x3f || after === 0x23;
}

const isSingleDot = (segment: string) => segment === '.' || segment.toLowerCase() === '%2e';
const isDoubleDot = (segment: string) => {
  const lower = segment.toLowerCase();
  return lower === '..' || lower === '.%2e' || lower === '%2e.' || lower === '%2e%2e';
};

/** Remove the path's last segment, keeping a file URL's drive letter. */
function shortenPath(url: URLRecord): void {
  const path = url.path as string[];
  if (url.scheme === 'file' && path.length === 1 && isWindowsDriveLetter(path[0]!, true)) return;
  path.pop();
}

function includesCredentials(url: URLRecord): boolean {
  return url.username !== '' || url.password !== '';
}

function cannotHaveUsernamePasswordPort(url: URLRecord): boolean {
  return url.host === null || url.host === '' || url.scheme === 'file';
}

/**
 * The standard's "basic URL parser". Given `url` and `stateOverride`, it changes that URL in
 * place, as a setter does, and returns `UNCHANGED` where the standard returns without a change.
 * `null` means failure.
 */
function parseURL(
  input: string,
  base: URLRecord | null = null,
  url: URLRecord | null = null,
  stateOverride: State | null = null,
): URLRecord | null | typeof UNCHANGED {
  if (url === null) {
    url = { scheme: '', username: '', password: '', host: null, port: null, path: [], query: null, fragment: null };
    // Leading and trailing C0 controls and spaces are not part of the URL.
    input = input.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '');
  }
  // Tabs and newlines are ignored anywhere.
  input = input.replace(/[\t\n\r]/g, '');

  const points = Array.from(input, (char) => char.codePointAt(0)!);
  let state: State = stateOverride ?? 'scheme start';
  let buffer = '';
  let atSignSeen = false;
  let insideBrackets = false;
  let passwordTokenSeen = false;

  for (let pointer = 0; ; pointer++) {
    const c = pointer < points.length ? points[pointer]! : EOF;
    const char = c === EOF ? '' : String.fromCodePoint(c);
    const remaining = (offset: number) => (pointer + offset < points.length ? points[pointer + offset]! : EOF);

    switch (state) {
      case 'scheme start':
        if (isASCIIAlpha(c)) {
          buffer += char.toLowerCase();
          state = 'scheme';
        } else if (stateOverride === null) {
          state = 'no scheme';
          pointer--;
        } else {
          return null;
        }
        break;

      case 'scheme':
        if (isASCIIAlphanumeric(c) || c === 0x2b || c === 0x2d || c === 0x2e) {
          buffer += char.toLowerCase();
        } else if (c === 0x3a) {
          if (stateOverride !== null) {
            if (isSpecialScheme(url.scheme) !== isSpecialScheme(buffer)) return UNCHANGED;
            if ((includesCredentials(url) || url.port !== null) && buffer === 'file') return UNCHANGED;
            if (url.scheme === 'file' && url.host === '') return UNCHANGED;
          }
          url.scheme = buffer;
          if (stateOverride !== null) {
            if (url.port === defaultPort(url.scheme)) url.port = null;
            return UNCHANGED;
          }
          buffer = '';
          if (url.scheme === 'file') {
            state = 'file';
          } else if (isSpecialScheme(url.scheme) && base !== null && base.scheme === url.scheme) {
            state = 'special relative or authority';
          } else if (isSpecialScheme(url.scheme)) {
            state = 'special authority slashes';
          } else if (remaining(1) === 0x2f) {
            state = 'path or authority';
            pointer++;
          } else {
            url.path = '';
            state = 'opaque path';
          }
        } else if (stateOverride === null) {
          buffer = '';
          state = 'no scheme';
          pointer = -1;
        } else {
          return null;
        }
        break;

      case 'no scheme':
        if (base === null || (typeof base.path === 'string' && c !== 0x23)) {
          return null;
        } else if (typeof base.path === 'string' && c === 0x23) {
          url.scheme = base.scheme;
          url.path = base.path;
          url.query = base.query;
          url.fragment = '';
          state = 'fragment';
        } else if (base.scheme !== 'file') {
          state = 'relative';
          pointer--;
        } else {
          state = 'file';
          pointer--;
        }
        break;

      case 'special relative or authority':
        if (c === 0x2f && remaining(1) === 0x2f) {
          state = 'special authority ignore slashes';
          pointer++;
        } else {
          state = 'relative';
          pointer--;
        }
        break;

      case 'path or authority':
        if (c === 0x2f) {
          state = 'authority';
        } else {
          state = 'path';
          pointer--;
        }
        break;

      case 'relative':
        url.scheme = base!.scheme;
        if (c === 0x2f) {
          state = 'relative slash';
        } else if (isSpecialScheme(url.scheme) && c === 0x5c) {
          state = 'relative slash';
        } else {
          url.username = base!.username;
          url.password = base!.password;
          url.host = base!.host;
          url.port = base!.port;
          url.path = [...(base!.path as string[])];
          url.query = base!.query;
          if (c === 0x3f) {
            url.query = '';
            state = 'query';
          } else if (c === 0x23) {
            url.fragment = '';
            state = 'fragment';
          } else if (c !== EOF) {
            url.query = null;
            shortenPath(url);
            state = 'path';
            pointer--;
          }
        }
        break;

      case 'relative slash':
        if (isSpecialScheme(url.scheme) && (c === 0x2f || c === 0x5c)) {
          state = 'special authority ignore slashes';
        } else if (c === 0x2f) {
          state = 'authority';
        } else {
          url.username = base!.username;
          url.password = base!.password;
          url.host = base!.host;
          url.port = base!.port;
          state = 'path';
          pointer--;
        }
        break;

      case 'special authority slashes':
        if (c === 0x2f && remaining(1) === 0x2f) {
          state = 'special authority ignore slashes';
          pointer++;
        } else {
          state = 'special authority ignore slashes';
          pointer--;
        }
        break;

      case 'special authority ignore slashes':
        if (c !== 0x2f && c !== 0x5c) {
          state = 'authority';
          pointer--;
        }
        break;

      case 'authority':
        if (c === 0x40) {
          if (atSignSeen) buffer = `%40${buffer}`;
          atSignSeen = true;
          for (const bufferChar of buffer) {
            const code = bufferChar.codePointAt(0)!;
            if (code === 0x3a && !passwordTokenSeen) {
              passwordTokenSeen = true;
              continue;
            }
            const encoded = encodeCodePoint(code, USERINFO_SET);
            if (passwordTokenSeen) url.password += encoded;
            else url.username += encoded;
          }
          buffer = '';
        } else if (c === EOF || c === 0x2f || c === 0x3f || c === 0x23 || (isSpecialScheme(url.scheme) && c === 0x5c)) {
          if (atSignSeen && buffer === '') return null;
          pointer -= Array.from(buffer).length + 1;
          buffer = '';
          state = 'host';
        } else {
          buffer += char;
        }
        break;

      case 'host':
      case 'hostname':
        if (stateOverride !== null && url.scheme === 'file') {
          pointer--;
          state = 'file host';
        } else if (c === 0x3a && !insideBrackets) {
          if (buffer === '') return null;
          if (stateOverride === 'hostname') return UNCHANGED;
          const host = parseHost(buffer, !isSpecialScheme(url.scheme));
          if (host === null) return null;
          url.host = host;
          buffer = '';
          state = 'port';
        } else if (c === EOF || c === 0x2f || c === 0x3f || c === 0x23 || (isSpecialScheme(url.scheme) && c === 0x5c)) {
          pointer--;
          if (isSpecialScheme(url.scheme) && buffer === '') return null;
          if (stateOverride !== null && buffer === '' && (includesCredentials(url) || url.port !== null)) return UNCHANGED;
          const host = parseHost(buffer, !isSpecialScheme(url.scheme));
          if (host === null) return null;
          url.host = host;
          buffer = '';
          state = 'path start';
          if (stateOverride !== null) return UNCHANGED;
        } else {
          if (c === 0x5b) insideBrackets = true;
          if (c === 0x5d) insideBrackets = false;
          buffer += char;
        }
        break;

      case 'port':
        if (isASCIIDigit(c)) {
          buffer += char;
        } else if (c === EOF || c === 0x2f || c === 0x3f || c === 0x23 || (isSpecialScheme(url.scheme) && c === 0x5c) || stateOverride !== null) {
          if (buffer !== '') {
            const port = parseInt(buffer, 10);
            if (port > 65535) return null;
            url.port = port === defaultPort(url.scheme) ? null : port;
            buffer = '';
            if (stateOverride !== null) return UNCHANGED;
          }
          if (stateOverride !== null) return null;
          state = 'path start';
          pointer--;
        } else {
          return null;
        }
        break;

      case 'file':
        url.scheme = 'file';
        url.host = '';
        if (c === 0x2f || c === 0x5c) {
          state = 'file slash';
        } else if (base !== null && base.scheme === 'file') {
          url.host = base.host;
          url.path = [...(base.path as string[])];
          url.query = base.query;
          if (c === 0x3f) {
            url.query = '';
            state = 'query';
          } else if (c === 0x23) {
            url.fragment = '';
            state = 'fragment';
          } else if (c !== EOF) {
            url.query = null;
            if (!startsWithWindowsDriveLetter(points, pointer)) {
              shortenPath(url);
            } else {
              url.path = [];
            }
            state = 'path';
            pointer--;
          }
        } else {
          state = 'path';
          pointer--;
        }
        break;

      case 'file slash':
        if (c === 0x2f || c === 0x5c) {
          state = 'file host';
        } else {
          if (base !== null && base.scheme === 'file') {
            url.host = base.host;
            const basePath = base.path as string[];
            if (!startsWithWindowsDriveLetter(points, pointer) && basePath.length > 0 && isWindowsDriveLetter(basePath[0]!, true)) {
              (url.path as string[]).push(basePath[0]!);
            }
          }
          state = 'path';
          pointer--;
        }
        break;

      case 'file host':
        if (c === EOF || c === 0x2f || c === 0x5c || c === 0x3f || c === 0x23) {
          pointer--;
          if (stateOverride === null && isWindowsDriveLetter(buffer)) {
            state = 'path';
          } else if (buffer === '') {
            url.host = '';
            if (stateOverride !== null) return UNCHANGED;
            state = 'path start';
          } else {
            let host = parseHost(buffer, false);
            if (host === null) return null;
            if (host === 'localhost') host = '';
            url.host = host;
            if (stateOverride !== null) return UNCHANGED;
            buffer = '';
            state = 'path start';
          }
        } else {
          buffer += char;
        }
        break;

      case 'path start':
        if (isSpecialScheme(url.scheme)) {
          state = 'path';
          if (c !== 0x2f && c !== 0x5c) pointer--;
        } else if (stateOverride === null && c === 0x3f) {
          url.query = '';
          state = 'query';
        } else if (stateOverride === null && c === 0x23) {
          url.fragment = '';
          state = 'fragment';
        } else if (c !== EOF) {
          state = 'path';
          if (c !== 0x2f) pointer--;
        } else if (stateOverride !== null && url.host === null) {
          (url.path as string[]).push('');
        }
        break;

      case 'path': {
        const slashLike = c === 0x2f || (isSpecialScheme(url.scheme) && c === 0x5c);
        if (c === EOF || slashLike || (stateOverride === null && (c === 0x3f || c === 0x23))) {
          const path = url.path as string[];
          if (isDoubleDot(buffer)) {
            shortenPath(url);
            if (!slashLike) path.push('');
          } else if (isSingleDot(buffer) && !slashLike) {
            path.push('');
          } else if (!isSingleDot(buffer)) {
            if (url.scheme === 'file' && path.length === 0 && isWindowsDriveLetter(buffer)) {
              buffer = `${buffer[0]}:`;
            }
            path.push(buffer);
          }
          buffer = '';
          if (c === 0x3f) {
            url.query = '';
            state = 'query';
          }
          if (c === 0x23) {
            url.fragment = '';
            state = 'fragment';
          }
        } else {
          buffer += encodeCodePoint(c, PATH_SET);
        }
        break;
      }

      case 'opaque path':
        if (c === 0x3f) {
          url.query = '';
          state = 'query';
        } else if (c === 0x23) {
          url.fragment = '';
          state = 'fragment';
        } else if (c === 0x20) {
          // A space before a query or fragment is kept encoded, so it survives a round trip.
          const next = remaining(1);
          url.path = `${url.path as string}${next === 0x3f || next === 0x23 ? '%20' : ' '}`;
        } else if (c !== EOF) {
          url.path = `${url.path as string}${encodeCodePoint(c, C0_CONTROL_SET)}`;
        }
        break;

      case 'query':
        if ((stateOverride === null && c === 0x23) || c === EOF) {
          const set = isSpecialScheme(url.scheme) ? SPECIAL_QUERY_SET : QUERY_SET;
          url.query = `${url.query ?? ''}${encodeString(buffer, set)}`;
          buffer = '';
          if (c === 0x23) {
            url.fragment = '';
            state = 'fragment';
          }
        } else if (c !== EOF) {
          buffer += char;
        }
        break;

      case 'fragment':
        if (c !== EOF) {
          url.fragment = `${url.fragment ?? ''}${encodeCodePoint(c, FRAGMENT_SET)}`;
        }
        break;
    }

    // The standard's loop: stop once a step leaves the pointer on the end of the input (a step
    // may move it back, to run the end through another state).
    if (pointer >= points.length) break;
  }

  return url;
}

/** A URL record as text (the standard's "URL serializer"). */
function serializeURL(url: URLRecord, excludeFragment = false): string {
  let out = `${url.scheme}:`;
  if (url.host !== null) {
    out += '//';
    if (includesCredentials(url)) {
      out += url.username;
      if (url.password !== '') out += `:${url.password}`;
      out += '@';
    }
    out += serializeHost(url.host);
    if (url.port !== null) out += `:${url.port}`;
  }
  if (url.host === null && typeof url.path !== 'string' && url.path.length > 1 && url.path[0] === '') {
    // Keeps a path starting with an empty segment from reading as a host.
    out += '/.';
  }
  out += serializePath(url);
  if (url.query !== null) out += `?${url.query}`;
  if (!excludeFragment && url.fragment !== null) out += `#${url.fragment}`;
  return out;
}

function serializePath(url: URLRecord): string {
  if (typeof url.path === 'string') return url.path;
  let out = '';
  for (const segment of url.path) out += `/${segment}`;
  return out;
}

/** A URL's origin as text: `scheme://host:port` for http(s), ws(s) and ftp; `null` otherwise. */
function serializeOrigin(url: URLRecord): string {
  if (url.scheme === 'blob') {
    const inner = parseURL(serializePath(url));
    if (inner !== null && inner !== UNCHANGED && (inner.scheme === 'http' || inner.scheme === 'https')) {
      return serializeOrigin(inner);
    }
    return 'null';
  }
  if (isSpecialScheme(url.scheme) && url.scheme !== 'file') {
    return `${url.scheme}://${serializeHost(url.host!)}${url.port === null ? '' : `:${url.port}`}`;
  }
  return 'null';
}

// ---------------------------------------------------------------------------------------------
// application/x-www-form-urlencoded, for URLSearchParams
// ---------------------------------------------------------------------------------------------

function parseFormEncoded(input: string): [string, string][] {
  const pairs: [string, string][] = [];
  for (const sequence of input.split('&')) {
    if (sequence === '') continue;
    const equals = sequence.indexOf('=');
    const name = equals === -1 ? sequence : sequence.slice(0, equals);
    const value = equals === -1 ? '' : sequence.slice(equals + 1);
    pairs.push([
      utf8.decode(percentDecode(name.replace(/\+/g, ' '))),
      utf8.decode(percentDecode(value.replace(/\+/g, ' '))),
    ]);
  }
  return pairs;
}

function serializeFormEncoded(pairs: readonly [string, string][]): string {
  return pairs.map(([name, value]) => `${encodeString(name, FORM_SET, true)}=${encodeString(value, FORM_SET, true)}`).join('&');
}

/** A string the way Web IDL's USVString is: lone surrogates become U+FFFD. */
function toUSVString(value: unknown): string {
  const text = String(value);
  // Hardly any has one, and the page is not to go through each letter to know.
  if (!/[\ud800-\udfff]/.test(text)) return text;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[i]! + text[i + 1]!;
        i++;
        continue;
      }
    }
    out += unit >= 0xd800 && unit <= 0xdfff ? '\ufffd' : text[i]!;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The classes
// ---------------------------------------------------------------------------------------------

/** Private state shared between a URL and its search params. */
const RECORD = Symbol('record');
const LIST = Symbol('list');
const OWNER = Symbol('owner');
const UPDATE = Symbol('update');

export class URLSearchParams {
  /** @internal The name-value pairs, in order. */
  [LIST]: [string, string][] = [];
  /** @internal The URL these params are the query of, which each change updates. */
  [OWNER]: URL | null = null;

  constructor(init: string | URLSearchParams | Iterable<readonly [string, string]> | Record<string, string> = '') {
    if (typeof init === 'object' && init !== null) {
      if (typeof (init as Iterable<unknown>)[Symbol.iterator] === 'function') {
        for (const pair of init as Iterable<readonly unknown[]>) {
          const items = [...pair];
          if (items.length !== 2) {
            throw new TypeError('auwla: each pair given to URLSearchParams needs exactly a name and a value.');
          }
          this[LIST].push([toUSVString(items[0]), toUSVString(items[1])]);
        }
      } else {
        for (const name of Object.keys(init)) {
          this[LIST].push([toUSVString(name), toUSVString((init as Record<string, unknown>)[name])]);
        }
      }
    } else {
      const text = toUSVString(init);
      this[LIST] = parseFormEncoded(text.startsWith('?') ? text.slice(1) : text);
    }
  }

  /** How many pairs there are. */
  get size(): number {
    return this[LIST].length;
  }

  append(name: string, value: string): void {
    this[LIST].push([toUSVString(name), toUSVString(value)]);
    this[UPDATE]();
  }

  /** Remove every pair named `name`, or only those with `value` too when given. */
  delete(name: string, value?: string): void {
    const key = toUSVString(name);
    const wanted = value === undefined ? undefined : toUSVString(value);
    this[LIST] = this[LIST].filter(([n, v]) => n !== key || (wanted !== undefined && v !== wanted));
    this[UPDATE]();
  }

  get(name: string): string | null {
    const key = toUSVString(name);
    return this[LIST].find(([n]) => n === key)?.[1] ?? null;
  }

  getAll(name: string): string[] {
    const key = toUSVString(name);
    return this[LIST].filter(([n]) => n === key).map(([, v]) => v);
  }

  has(name: string, value?: string): boolean {
    const key = toUSVString(name);
    const wanted = value === undefined ? undefined : toUSVString(value);
    return this[LIST].some(([n, v]) => n === key && (wanted === undefined || v === wanted));
  }

  /** Make `name` have only `value`: the first pair keeps its place, the others go. */
  set(name: string, value: string): void {
    const key = toUSVString(name);
    const text = toUSVString(value);
    const index = this[LIST].findIndex(([n]) => n === key);
    if (index === -1) {
      this[LIST].push([key, text]);
    } else {
      this[LIST][index] = [key, text];
      this[LIST] = this[LIST].filter(([n], i) => n !== key || i <= index);
    }
    this[UPDATE]();
  }

  /** Sort by name, by UTF-16 code units, keeping pairs with the same name in their order. */
  sort(): void {
    this[LIST] = this[LIST]
      .map((pair, index) => ({ pair, index }))
      .sort((a, b) => (a.pair[0] < b.pair[0] ? -1 : a.pair[0] > b.pair[0] ? 1 : a.index - b.index))
      .map(({ pair }) => pair);
    this[UPDATE]();
  }

  forEach(callback: (value: string, name: string, params: URLSearchParams) => void, thisArg?: unknown): void {
    for (let i = 0; i < this[LIST].length; i++) {
      const [name, value] = this[LIST][i]!;
      callback.call(thisArg, value, name, this);
    }
  }

  *entries(): IterableIterator<[string, string]> {
    for (let i = 0; i < this[LIST].length; i++) yield [...this[LIST][i]!] as [string, string];
  }

  *keys(): IterableIterator<string> {
    for (let i = 0; i < this[LIST].length; i++) yield this[LIST][i]![0];
  }

  *values(): IterableIterator<string> {
    for (let i = 0; i < this[LIST].length; i++) yield this[LIST][i]![1];
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }

  toString(): string {
    return serializeFormEncoded(this[LIST]);
  }

  get [Symbol.toStringTag](): string {
    return 'URLSearchParams';
  }

  /** @internal Write the pairs back into the URL's query. */
  [UPDATE](): void {
    const url = this[OWNER];
    if (url === null) return;
    const record = url[RECORD];
    const text = this.toString();
    record.query = text === '' ? null : text;
    if (text === '') stripTrailingSpacesFromOpaquePath(record);
  }
}

/** An opaque path's trailing spaces, kept only while a query or fragment followed them, go. */
function stripTrailingSpacesFromOpaquePath(url: URLRecord): void {
  if (typeof url.path !== 'string' || url.fragment !== null || url.query !== null) return;
  url.path = url.path.replace(/ +$/, '');
}

/** The addresses parsed last by themselves, by their text, and those against a base, by both. Nothing changes these records. */
const whole = new Map<string, URLRecord>();
const against = new Map<string, URLRecord>();
/** Of each. */
const MOST_KEPT = 64;
/** A longer one, such as a picture as a `data:` address, is not kept. */
const LONGEST_KEPT = 1000;

/**
 * Parse an address, on its own or against `base`. Going to a page asks for the same few again and again: the router, the page's
 * `location` and each link hold theirs against one another. On a phone, 76 of them took 26 ms of opening a page, so those are
 * not taken apart anew.
 */
function parseKept(text: string, base?: string): URLRecord | null {
  const lately = base === undefined ? whole : against;
  // With how long the base is, so that no other two make the same.
  const key = base === undefined ? text : `${base.length} ${base}${text}`;
  let record = lately.get(key);
  if (record === undefined) {
    let from: URLRecord | null = null;
    if (base !== undefined) {
      from = parseKept(base);
      if (from === null) return null;
    }
    const parsed = parseURL(text, from === null ? null : copyOf(from));
    if (parsed === null || parsed === UNCHANGED) return null;
    record = parsed;
    if (key.length <= LONGEST_KEPT) {
      if (lately.size >= MOST_KEPT) {
        lately.delete(lately.keys().next().value!);
      }
      lately.set(key, record);
    }
  }
  return record;
}

/** A record of its own for each URL, as its setters change it. */
function copyOf(record: URLRecord): URLRecord {
  return { ...record, path: typeof record.path === 'string' ? record.path : [...record.path] };
}

export class URL {
  /** @internal */
  [RECORD]: URLRecord;
  /** Made for the one that asks for them. */
  private params: URLSearchParams | undefined;

  constructor(url: string | URL, base?: string | URL) {
    const parsed = URL.parseRecord(url, base);
    if (parsed === null) {
      throw new TypeError(`auwla: "${String(url)}"${base === undefined ? '' : ` against "${String(base)}"`} is not a valid URL.`);
    }
    // Of its own, as its setters change it.
    this[RECORD] = copyOf(parsed);
  }

  /** The URL, or `null` where `new URL` would throw. */
  static parse(url: string | URL, base?: string | URL): URL | null {
    return URL.parseRecord(url, base) === null ? null : new URL(url, base);
  }

  /** Whether `new URL(url, base)` would succeed. */
  static canParse(url: string | URL, base?: string | URL): boolean {
    return URL.parseRecord(url, base) !== null;
  }

  private static parseRecord(url: string | URL, base?: string | URL): URLRecord | null {
    return parseKept(toUSVString(url), base === undefined ? undefined : toUSVString(base));
  }

  get href(): string {
    return serializeURL(this[RECORD]);
  }

  set href(value: string) {
    const parsed = parseURL(toUSVString(value));
    if (parsed === null || parsed === UNCHANGED) {
      throw new TypeError(`auwla: "${value}" is not a valid URL.`);
    }
    this[RECORD] = parsed;
    this.queryChanged();
  }

  get origin(): string {
    return serializeOrigin(this[RECORD]);
  }

  get protocol(): string {
    return `${this[RECORD].scheme}:`;
  }

  set protocol(value: string) {
    parseURL(`${toUSVString(value)}:`, null, this[RECORD], 'scheme start');
  }

  get username(): string {
    return this[RECORD].username;
  }

  set username(value: string) {
    if (cannotHaveUsernamePasswordPort(this[RECORD])) return;
    this[RECORD].username = encodeString(toUSVString(value), USERINFO_SET);
  }

  get password(): string {
    return this[RECORD].password;
  }

  set password(value: string) {
    if (cannotHaveUsernamePasswordPort(this[RECORD])) return;
    this[RECORD].password = encodeString(toUSVString(value), USERINFO_SET);
  }

  get host(): string {
    const { host, port } = this[RECORD];
    if (host === null) return '';
    return port === null ? serializeHost(host) : `${serializeHost(host)}:${port}`;
  }

  set host(value: string) {
    if (typeof this[RECORD].path === 'string') return;
    this.setWithState(toUSVString(value), 'host');
  }

  get hostname(): string {
    const { host } = this[RECORD];
    return host === null ? '' : serializeHost(host);
  }

  set hostname(value: string) {
    if (typeof this[RECORD].path === 'string') return;
    this.setWithState(toUSVString(value), 'hostname');
  }

  get port(): string {
    const { port } = this[RECORD];
    return port === null ? '' : String(port);
  }

  set port(value: string) {
    if (cannotHaveUsernamePasswordPort(this[RECORD])) return;
    const text = toUSVString(value);
    if (text === '') {
      this[RECORD].port = null;
    } else {
      this.setWithState(text, 'port');
    }
  }

  get pathname(): string {
    return serializePath(this[RECORD]);
  }

  set pathname(value: string) {
    if (typeof this[RECORD].path === 'string') return;
    this[RECORD].path = [];
    this.setWithState(toUSVString(value), 'path start');
  }

  get search(): string {
    const { query } = this[RECORD];
    return query === null || query === '' ? '' : `?${query}`;
  }

  set search(value: string) {
    const text = toUSVString(value);
    const record = this[RECORD];
    if (text === '') {
      record.query = null;
      this.queryChanged();
      stripTrailingSpacesFromOpaquePath(record);
      return;
    }
    record.query = '';
    parseURL(text.startsWith('?') ? text.slice(1) : text, null, record, 'query');
    this.queryChanged();
  }

  get searchParams(): URLSearchParams {
    if (this.params === undefined) {
      this.params = new URLSearchParams();
      this.params[OWNER] = this;
      this.queryChanged();
    }
    return this.params;
  }

  /** Have the pairs that somebody holds be those of the query as it is now. */
  private queryChanged(): void {
    if (this.params !== undefined) {
      this.params[LIST] = parseFormEncoded(this[RECORD].query ?? '');
    }
  }

  get hash(): string {
    const { fragment } = this[RECORD];
    return fragment === null || fragment === '' ? '' : `#${fragment}`;
  }

  set hash(value: string) {
    const text = toUSVString(value);
    const record = this[RECORD];
    if (text === '') {
      record.fragment = null;
      stripTrailingSpacesFromOpaquePath(record);
      return;
    }
    record.fragment = '';
    parseURL(text.startsWith('#') ? text.slice(1) : text, null, record, 'fragment');
  }

  toString(): string {
    return this.href;
  }

  toJSON(): string {
    return this.href;
  }

  get [Symbol.toStringTag](): string {
    return 'URL';
  }

  /**
   * Run the parser on this URL from `state`, as a setter does. As in the standard, it changes the
   * URL in place as it goes, so a value that fails partway keeps what came before the failure:
   * `host = 'example.com:invalid'` changes the host and leaves the port.
   */
  private setWithState(value: string, state: State): void {
    parseURL(value, null, this[RECORD], state);
  }
}
