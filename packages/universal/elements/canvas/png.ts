/**
 * Pixels as a PNG file, for the desktop, where nothing else in the page can write one.
 *
 * Its compression looks for one thing only: bytes that are the same as those just before, or a pixel before. Each row is
 * written as what is different from the row above, so a drawing with plain areas is mostly zeros, and becomes small.
 *
 * https://www.w3.org/TR/png-3/ and https://www.rfc-editor.org/rfc/rfc1951
 */

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The longest run that one code can stand for. */
const LONGEST = 258;
const SHORTEST = 3;

export function pngOf(pixels: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  // Eight bits for each of red, green, blue and alpha.
  header.set([8, 6], 8);

  const parts = [new Uint8Array(SIGNATURE), chunk('IHDR', header), chunk('IDAT', compressed(rowsOf(pixels, width, height))), chunk('IEND', new Uint8Array(0))];
  const file = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}

/** Each row as what is different from the one above, after a byte that says so. */
function rowsOf(pixels: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const length = width * 4;
  const rows = new Uint8Array((length + 1) * height);
  for (let y = 0, to = 0; y < height; y++) {
    rows[to++] = 2;
    for (let from = y * length, end = from + length; from < end; from++) {
      rows[to++] = pixels[from]! - (y === 0 ? 0 : pixels[from - length]!);
    }
  }
  return rows;
}

function chunk(name: string, data: Uint8Array): Uint8Array {
  const all = new Uint8Array(data.length + 12);
  const view = new DataView(all.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) {
    all[4 + index] = name.charCodeAt(index);
  }
  all.set(data, 8);
  view.setUint32(data.length + 8, crcOf(all.subarray(4, data.length + 8)));
  return all;
}

let crcTable: Uint32Array | undefined;

function crcOf(bytes: Uint8Array): number {
  crcTable ??= new Uint32Array(256).map((_, start) => {
    let value = start;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    return value;
  });
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[index]!) & 0xff]!;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** `bytes` in the zlib form that a PNG holds, with the codes the format itself gives (`fixed Huffman codes`). */
function compressed(bytes: Uint8Array): Uint8Array {
  const out = new BitWriter(Math.ceil(bytes.length * 1.13) + 16);
  // How it is compressed, and that this is the last block, with the format's own codes.
  out.put(0x78, 8);
  out.put(0x01, 8);
  out.put(0b011, 3);

  for (let at = 0; at < bytes.length;) {
    const [same, pixelBefore] = [runAt(bytes, at, 1), runAt(bytes, at, 4)];
    const run = Math.max(same, pixelBefore);
    if (run < SHORTEST) {
      out.putSymbol(bytes[at++]!);
    } else {
      out.putLength(run);
      // The codes for one byte back and for four.
      out.putCode(same >= pixelBefore ? 0 : 3, 5);
      at += run;
    }
  }
  out.putSymbol(256);
  out.finishByte();

  const [low, high] = sumsOf(bytes);
  for (const byte of [high >> 8, high & 0xff, low >> 8, low & 0xff]) {
    out.put(byte, 8);
  }
  return out.bytes;
}

/** How many bytes from `at` on are the same as those `back` before them. */
function runAt(bytes: Uint8Array, at: number, back: number): number {
  let run = 0;
  if (at >= back) {
    const most = Math.min(LONGEST, bytes.length - at);
    while (run < most && bytes[at + run] === bytes[at + run - back]) {
      run++;
    }
  }
  return run;
}

/** The two sums that end the data (Adler-32). */
function sumsOf(bytes: Uint8Array): readonly [number, number] {
  let [low, high] = [1, 0];
  for (let at = 0; at < bytes.length;) {
    // As many as cannot grow past what a number holds.
    for (const end = Math.min(at + 3800, bytes.length); at < end; at++) {
      low += bytes[at]!;
      high += low;
    }
    low %= 65521;
    high %= 65521;
  }
  return [low, high];
}

/** Bits after each other, the lowest of each byte first. */
class BitWriter {
  private readonly room: Uint8Array;
  private length = 0;
  private held = 0;
  private heldBits = 0;

  constructor(size: number) {
    this.room = new Uint8Array(size);
  }

  get bytes(): Uint8Array {
    return this.room.subarray(0, this.length);
  }

  put(value: number, bits: number): void {
    this.held |= value << this.heldBits;
    this.heldBits += bits;
    while (this.heldBits >= 8) {
      this.room[this.length++] = this.held & 0xff;
      this.held >>>= 8;
      this.heldBits -= 8;
    }
  }

  /** A code, which is written from its highest bit on. */
  putCode(code: number, bits: number): void {
    let turned = 0;
    for (let bit = 0; bit < bits; bit++) {
      turned = (turned << 1) | ((code >> bit) & 1);
    }
    this.put(turned, bits);
  }

  /** A byte, or one of the numbers above 255 that say something else. */
  putSymbol(symbol: number): void {
    if (symbol < 144) {
      this.putCode(0x30 + symbol, 8);
    } else if (symbol < 256) {
      this.putCode(0x190 + symbol - 144, 9);
    } else if (symbol < 280) {
      this.putCode(symbol - 256, 7);
    } else {
      this.putCode(0xc0 + symbol - 280, 8);
    }
  }

  /** How long a run is: a symbol for about how much, and bits for the rest. */
  putLength(length: number): void {
    if (length === LONGEST) {
      this.putSymbol(285);
      return;
    }
    const over = length - SHORTEST;
    const extra = Math.max(0, 29 - Math.clz32(over));
    this.putSymbol(257 + extra * 4 + (over >> extra));
    this.put(over & ((1 << extra) - 1), extra);
  }

  finishByte(): void {
    if (this.heldBits > 0) {
      this.put(0, 8 - this.heldBits);
    }
  }
}
