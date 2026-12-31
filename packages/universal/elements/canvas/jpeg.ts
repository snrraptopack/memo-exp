/**
 * Pixels as a JPEG file, for `toDataURL('image/jpeg')` where the page makes its canvas itself and must answer at once.
 *
 * Every 8 by 8 pixels become 64 waves of brightness and of two colours, each divided by a number from a table, so that most
 * of them are 0. Below the best quality the colours are kept for every second pixel only, as browsers do. Lynx only
 * interprets this code, so nothing in its loops makes an object, and a part with one colour skips nearly all of it.
 *
 * https://www.w3.org/Graphics/JPEG/itu-t81.pdf
 */
import { wholeOf } from './row-colors';

/** The place in a square of each number, from the slowest wave to the fastest: a zigzag from its first corner to its last. */
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

/** What the waves are divided by at the quality 0.5, as the format proposes: for brightness, and for colours. */
const DIVISORS = [
  [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
    18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
  ],
  [
    17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  ],
];

/** The codes that the format proposes: how many there are of each length from 1 to 16 bits, and what they stand for, in order. */
const FIRST_CODES = [
  { counts: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], symbols: '000102030405060708090a0b' },
  { counts: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], symbols: '000102030405060708090a0b' },
];
/** Only the ones that are used most are named here. The rest follow by their number. */
const OTHER_CODES = [
  {
    counts: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125],
    symbols: '01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a',
  },
  {
    counts: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119],
    symbols: '0001020311040521310612415107617113223281081442' + '91a1b1c109233352f0156272d10a162434e125f1',
  },
];

/** How much the quick way to the waves makes each of them larger. */
const LARGER = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.5411961, 0.275899379];

interface Codes {
  readonly counts: readonly number[];
  readonly symbols: readonly number[];
  readonly bits: Int32Array;
  readonly lengths: Uint8Array;
}

/** What one of the two kinds of squares, brightness and colours, is written with. */
interface Kind {
  readonly divisors: readonly number[];
  /** What a wave is multiplied by, in place of its divisor. */
  readonly factors: Float32Array;
  readonly first: Codes;
  readonly others: Codes;
}

let codes: { readonly first: readonly Codes[]; readonly others: readonly Codes[] } | undefined;

function codesOf(counts: readonly number[], named: string): Codes {
  const symbols = named.match(/../g)!.map((symbol) => Number.parseInt(symbol, 16));
  const total = counts.reduce((sum, count) => sum + count, 0);
  for (let symbol = 1; symbols.length < total; symbol++) {
    // The upper half says how many 0 come before, the lower one how many bits the number after them has.
    const size = symbol & 15;
    if (size >= 1 && size <= 10 && !symbols.includes(symbol)) {
      symbols.push(symbol);
    }
  }
  const bits = new Int32Array(256);
  const lengths = new Uint8Array(256);
  let code = 0;
  let index = 0;
  counts.forEach((count, length) => {
    for (let left = count; left > 0; left--) {
      bits[symbols[index]!] = code++;
      lengths[symbols[index++]!] = length + 1;
    }
    code <<= 1;
  });
  return { counts, symbols, bits, lengths };
}

function kindOf(index: number, scale: number): Kind {
  codes ??= {
    first: FIRST_CODES.map(({ counts, symbols }) => codesOf(counts, symbols)),
    others: OTHER_CODES.map(({ counts, symbols }) => codesOf(counts, symbols)),
  };
  const divisors = DIVISORS[index]!.map((divisor) => Math.max(1, Math.min(255, Math.floor((divisor * scale + 50) / 100))));
  return {
    divisors,
    factors: Float32Array.from(divisors, (divisor, place) => 1 / (divisor * LARGER[place >> 3]! * LARGER[place & 7]! * 8)),
    first: codes.first[index]!,
    others: codes.others[index]!,
  };
}

/** `quality` is from 0 to 1. What is see-through lies on black, as HTML asks for. */
export function jpegOf(pixels: Uint8ClampedArray, width: number, height: number, quality: number): Uint8Array {
  const percent = Math.max(1, Math.round((quality >= 0 && quality <= 1 ? quality : 0.92) * 100));
  const scale = percent < 50 ? 5000 / percent : 200 - percent * 2;
  const kinds = [kindOf(0, scale), kindOf(1, scale)] as const;
  // How many pixels across and down share a colour.
  const shared = percent === 100 ? 1 : 2;
  const writer = new Writer(width * height / 4 + 1024);
  writeHeader(writer, width, height, kinds, shared);
  writeSquares(writer, wholeOf(pixels), width, height, kinds, shared);
  writer.endBits();
  writer.bytes([0xff, 0xd9]);
  return writer.file();
}

function writeHeader(writer: Writer, width: number, height: number, kinds: readonly [Kind, Kind], shared: number): void {
  writer.bytes([0xff, 0xd8]);
  writer.part(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  kinds.forEach(({ divisors }, index) => writer.part(0xdb, [index, ...ZIGZAG.map((place) => divisors[place]!)]));
  writer.part(0xc0, [
    8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3,
    // Brightness, and the two colours.
    1, shared << 4 | shared, 0, 2, 0x11, 1, 3, 0x11, 1,
  ]);
  kinds.forEach(({ first, others }, index) => {
    writer.part(0xc4, [index, ...first.counts, ...first.symbols]);
    writer.part(0xc4, [0x10 | index, ...others.counts, ...others.symbols]);
  });
  writer.part(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
}

/** One group of squares after the other: those of brightness for 8 or 16 pixels across and down, then one for each colour. */
function writeSquares(writer: Writer, pixels: Int32Array, width: number, height: number, [bright, colour]: readonly [Kind, Kind], shared: number): void {
  const size = 8 * shared;
  const brights = Array.from({ length: shared * shared }, () => new Float32Array(64));
  const blues = new Float32Array(64);
  const reds = new Float32Array(64);
  const part = 1 / (shared * shared);
  let lastBright = 0;
  let lastBlue = 0;
  let lastRed = 0;

  for (let top = 0; top < height; top += size) {
    for (let left = 0; left < width; left += size) {
      if (isPlain(pixels, width, height, left, top, size)) {
        const color = pixels[top * width + left]!;
        const alpha = (color >>> 24) / 255;
        const red = (color & 0xff) * alpha;
        const green = (color >>> 8 & 0xff) * alpha;
        const blue = (color >>> 16 & 0xff) * alpha;
        for (let square = 0; square < brights.length; square++) {
          lastBright = writer.plain(0.299 * red + 0.587 * green + 0.114 * blue - 128, bright, lastBright);
        }
        lastBlue = writer.plain(-0.168736 * red - 0.331264 * green + 0.5 * blue, colour, lastBlue);
        lastRed = writer.plain(0.5 * red - 0.418688 * green - 0.081312 * blue, colour, lastRed);
        continue;
      }

      blues.fill(0);
      reds.fill(0);
      for (let y = 0; y < size; y++) {
        // Past the edge the last pixels go on.
        const row = (top + y < height ? top + y : height - 1) * width;
        for (let x = 0; x < size; x++) {
          const color = pixels[row + (left + x < width ? left + x : width - 1)]!;
          const alpha = color >>> 24;
          let red = color & 0xff;
          let green = color >>> 8 & 0xff;
          let blue = color >>> 16 & 0xff;
          if (alpha !== 255) {
            red = red * alpha / 255;
            green = green * alpha / 255;
            blue = blue * alpha / 255;
          }
          const square = shared === 1 ? 0 : (y >> 3) * 2 + (x >> 3);
          brights[square]![(y & 7) * 8 + (x & 7)] = 0.299 * red + 0.587 * green + 0.114 * blue - 128;
          const place = shared === 1 ? y * 8 + x : (y >> 1) * 8 + (x >> 1);
          blues[place]! += (-0.168736 * red - 0.331264 * green + 0.5 * blue) * part;
          reds[place]! += (0.5 * red - 0.418688 * green - 0.081312 * blue) * part;
        }
      }
      for (let square = 0; square < brights.length; square++) {
        lastBright = writer.square(brights[square]!, bright, lastBright);
      }
      lastBlue = writer.square(blues, colour, lastBlue);
      lastRed = writer.square(reds, colour, lastRed);
    }
  }
}

function isPlain(pixels: Int32Array, width: number, height: number, left: number, top: number, size: number): boolean {
  const right = Math.min(width, left + size);
  const bottom = Math.min(height, top + size);
  const color = pixels[top * width + left]!;
  for (let y = top; y < bottom; y++) {
    for (let at = y * width + left, end = y * width + right; at < end; at++) {
      if (pixels[at] !== color) {
        return false;
      }
    }
  }
  return true;
}

/** Eight numbers, `step` apart, as waves: the way of Arai, Agui and Nakajima, with five multiplications. */
function toWaves(square: Float32Array, from: number, step: number): void {
  const to = from + 7 * step;
  const sum0 = square[from]! + square[to]!;
  const difference0 = square[from]! - square[to]!;
  const sum1 = square[from + step]! + square[to - step]!;
  const difference1 = square[from + step]! - square[to - step]!;
  const sum2 = square[from + 2 * step]! + square[to - 2 * step]!;
  const difference2 = square[from + 2 * step]! - square[to - 2 * step]!;
  const sum3 = square[from + 3 * step]! + square[to - 3 * step]!;
  const difference3 = square[from + 3 * step]! - square[to - 3 * step]!;

  const outer = sum0 + sum3;
  const inner = sum1 + sum2;
  const apart = sum0 - sum3;
  const turned = (sum1 - sum2 + apart) * 0.707106781;
  square[from] = outer + inner;
  square[from + 4 * step] = outer - inner;
  square[from + 2 * step] = apart + turned;
  square[from + 6 * step] = apart - turned;

  const low = difference3 + difference2;
  const high = difference1 + difference0;
  const both = (low - high) * 0.382683433;
  const lower = 0.5411961 * low + both;
  const higher = 1.306562965 * high + both;
  const middle = (difference2 + difference1) * 0.707106781;
  const more = difference0 + middle;
  const less = difference0 - middle;
  square[from + 5 * step] = less + lower;
  square[from + 3 * step] = less - lower;
  square[from + step] = more + higher;
  square[from + 7 * step] = more - higher;
}

/** The most bytes that the squares of one colour take, with some to spare. */
const MOST_FOR_SQUARE = 512;

class Writer {
  private out: Uint8Array;
  private length = 0;
  private held = 0;
  private heldBits = 0;
  private readonly numbers = new Int32Array(64);

  constructor(size: number) {
    this.out = new Uint8Array(Math.ceil(size));
  }

  file(): Uint8Array {
    return this.out.slice(0, this.length);
  }

  bytes(bytes: readonly number[]): void {
    this.haveRoomFor(bytes.length);
    this.out.set(bytes, this.length);
    this.length += bytes.length;
  }

  part(name: number, bytes: readonly number[]): void {
    this.bytes([0xff, name, (bytes.length + 2) >> 8, (bytes.length + 2) & 0xff, ...bytes]);
  }

  private haveRoomFor(count: number): void {
    if (this.length + count > this.out.length) {
      const larger = new Uint8Array(Math.max(this.out.length * 2, this.length + count));
      larger.set(this.out);
      this.out = larger;
    }
  }

  private bits(bits: number, count: number): void {
    this.held = this.held << count | bits;
    this.heldBits += count;
    while (this.heldBits >= 8) {
      this.heldBits -= 8;
      const byte = this.held >>> this.heldBits & 0xff;
      this.out[this.length++] = byte;
      if (byte === 0xff) {
        // Or it would be read as the beginning of the next part.
        this.out[this.length++] = 0;
      }
    }
    this.held &= (1 << this.heldBits) - 1;
  }

  endBits(): void {
    if (this.heldBits > 0) {
      this.haveRoomFor(2);
      this.bits((1 << (8 - this.heldBits)) - 1, 8 - this.heldBits);
    }
  }

  /** A number after `zeros` others that are 0: a code for how many bits it has, and these. One below 0 is one less. */
  private number(value: number, zeros: number, codes: Codes): void {
    const size = 32 - Math.clz32(value < 0 ? -value : value);
    const symbol = zeros << 4 | size;
    this.bits(codes.bits[symbol]!, codes.lengths[symbol]!);
    if (size > 0) {
      this.bits(value < 0 ? value + (1 << size) - 1 : value, size);
    }
  }

  /** A square whose pixels are all the same. Returns its first number, from which the next square goes on. */
  plain(value: number, kind: Kind, last: number): number {
    this.haveRoomFor(MOST_FOR_SQUARE);
    const first = Math.round(value * 8 / kind.divisors[0]!);
    this.number(first - last, 0, kind.first);
    this.bits(kind.others.bits[0]!, kind.others.lengths[0]!);
    return first;
  }

  square(square: Float32Array, kind: Kind, last: number): number {
    this.haveRoomFor(MOST_FOR_SQUARE);
    for (let row = 0; row < 64; row += 8) {
      toWaves(square, row, 1);
    }
    for (let column = 0; column < 8; column++) {
      toWaves(square, column, 8);
    }
    const { numbers } = this;
    const { factors, others } = kind;
    let end = 0;
    for (let index = 0; index < 64; index++) {
      const place = ZIGZAG[index]!;
      const value = Math.round(square[place]! * factors[place]!);
      numbers[index] = value;
      if (value !== 0) {
        end = index;
      }
    }

    this.number(numbers[0]! - last, 0, kind.first);
    let zeros = 0;
    for (let index = 1; index <= end; index++) {
      const value = numbers[index]!;
      if (value === 0) {
        zeros++;
        continue;
      }
      for (; zeros > 15; zeros -= 16) {
        this.bits(others.bits[0xf0]!, others.lengths[0xf0]!);
      }
      this.number(value, zeros, others);
      zeros = 0;
    }
    if (end < 63) {
      this.bits(others.bits[0]!, others.lengths[0]!);
    }
    return numbers[0]!;
  }
}
