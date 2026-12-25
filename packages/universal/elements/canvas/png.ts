/**
 * Pixels as a PNG file, for `toDataURL()` on the desktop, which must answer at once and so cannot ask the host.
 *
 * Its compression looks for one thing only: pixels that are the same as the one before them or the one above. That is
 * most of a drawing, and little of a photo, whose file is about as large as its pixels. Everything goes by whole pixels
 * and not by bytes, as Lynx only interprets this code.
 *
 * https://www.w3.org/TR/png-3/ and https://www.rfc-editor.org/rfc/rfc1951
 */
import { wholeOf } from './row-colors';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function pngOf(pixels: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  // Eight bits for each of red, green, blue and alpha.
  header.set([8, 6], 8);

  const parts = [new Uint8Array(SIGNATURE), chunk('IHDR', header), chunk('IDAT', compressed(wholeOf(pixels), width, height)), chunk('IEND', new Uint8Array(0))];
  const file = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}

function chunk(name: string, data: Uint8Array): Uint8Array {
  const all = new Uint8Array(data.length + 12);
  const view = new DataView(all.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) {
    all[4 + index] = name.charCodeAt(index);
  }
  all.set(data, 8);
  view.setUint32(data.length + 8, crcOf(all, 4, data.length + 8));
  return all;
}

let crcTable: Int32Array | undefined;

function crcOf(bytes: Uint8Array, from: number, to: number): number {
  const table = crcTable ??= Int32Array.from({ length: 256 }, (_, start) => {
    let value = start;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    return value;
  });
  let crc = -1;
  for (let index = from; index < to; index++) {
    crc = (crc >>> 8) ^ table[(crc ^ bytes[index]!) & 0xff]!;
  }
  return ~crc >>> 0;
}

// ---- The compressed rows -------------------------------------------------------------------------

/** How many pixels one code stands for at the most: 256 bytes, of the 258 that it could. */
const LONGEST = 64;
/** The furthest back that a code can point. */
const FURTHEST = 32768;

/** The bits of a code, the first to be written at the lowest place, and how many there are. */
interface Code {
  readonly bits: number;
  readonly count: number;
}

/** The codes that the format gives itself (`fixed Huffman codes`): for each byte, and for each number of pixels that are the same. */
let byteBits: Int32Array | undefined;
let byteCounts: Uint8Array;
let runs: readonly Code[];

function makeCodes(): void {
  byteCounts = new Uint8Array(256);
  byteBits = Int32Array.from({ length: 256 }, (_, byte) => {
    byteCounts[byte] = byte < 144 ? 8 : 9;
    return byte < 144 ? turned(0x30 + byte, 8) : turned(0x190 + byte - 144, 9);
  });
  runs = Array.from({ length: LONGEST + 1 }, (_, pixels) => {
    // A symbol for about how many bytes, and bits for the rest.
    const over = Math.max(0, pixels * 4 - 3);
    const extra = Math.max(0, 29 - Math.clz32(over));
    const symbol = 257 + extra * 4 + (over >> extra);
    const code = symbol < 280 ? { bits: turned(symbol - 256, 7), count: 7 } : { bits: turned(0xc0 + symbol - 280, 8), count: 8 };
    return { bits: code.bits | ((over & ((1 << extra) - 1)) << code.count), count: code.count + extra };
  });
}

/** A code is written from its highest bit on, and everything else from its lowest. */
function turned(code: number, count: number): number {
  let bits = 0;
  for (let bit = 0; bit < count; bit++) {
    bits = (bits << 1) | ((code >> bit) & 1);
  }
  return bits;
}

/** The code for so many bytes back. */
function distanceCode(back: number): Code {
  const over = back - 1;
  const extra = Math.max(0, 30 - Math.clz32(over));
  const symbol = extra * 2 + (over >> extra);
  return { bits: turned(symbol, 5) | ((over & ((1 << extra) - 1)) << 5), count: 5 + extra };
}

/** The rows, each after a byte that says its pixels are written as they are, in the zlib form that a PNG holds. */
function compressed(pixels: Int32Array, width: number, height: number): Uint8Array {
  if (byteBits === undefined) {
    makeCodes();
  }
  const [bytes, counts] = [byteBits!, byteCounts];
  const rowLength = width * 4 + 1;
  const before = distanceCode(4);
  const above = distanceCode(rowLength);
  const canPointUp = rowLength <= FURTHEST;

  // No byte takes more than nine bits.
  const out = new Uint8Array(Math.ceil((rowLength * height * 9) / 8) + 16);
  // How it is compressed, and that this is the last block, with the format's own codes.
  out[0] = 0x78;
  out[1] = 0x01;
  let length = 2;
  let held = 0b011;
  let heldBits = 3;
  const put = (bits: number, count: number) => {
    held |= bits << heldBits;
    heldBits += count;
    while (heldBits >= 8) {
      out[length++] = held & 0xff;
      held >>>= 8;
      heldBits -= 8;
    }
  };

  // The two sums that end the data (Adler-32), and what the row above added to them.
  let low = 1;
  let high = 0;
  let rowLow = 0;
  let rowHigh = 0;

  for (let y = 0; y < height; y++) {
    const start = y * width;
    const end = start + width;
    // The byte before the row.
    put(bytes[0]!, counts[0]!);

    let same = 0;
    if (y > 0) {
      while (same < width && pixels[start + same] === pixels[start + same - width]) {
        same++;
      }
    }
    if (same < width) {
      rowLow = 0;
      rowHigh = 0;
      for (let at = start; at < end; at++) {
        const color = pixels[at]!;
        const red = color & 0xff;
        const green = color >>> 8 & 0xff;
        const blue = color >>> 16 & 0xff;
        rowHigh += 4 * (rowLow + red) + 3 * green + 2 * blue + (color >>> 24);
        rowLow += red + green + blue + (color >>> 24);
      }
    }
    high = (high + low * rowLength + rowHigh) % 65521;
    low = (low + rowLow) % 65521;

    for (let at = start; at < end;) {
      const color = pixels[at]!;
      let run = 0;
      let distance = before;
      if (at > start && color === pixels[at - 1]) {
        while (run < LONGEST && at + run < end && pixels[at + run] === color) {
          run++;
        }
      } else if (y > 0 && canPointUp) {
        distance = above;
        while (run < LONGEST && at + run < end && pixels[at + run] === pixels[at + run - width]) {
          run++;
        }
      }
      if (run > 0) {
        const code = runs[run]!;
        put(code.bits, code.count);
        put(distance.bits, distance.count);
        at += run;
      } else {
        const red = color & 0xff;
        const green = color >>> 8 & 0xff;
        const blue = color >>> 16 & 0xff;
        const alpha = color >>> 24;
        put(bytes[red]! | (bytes[green]! << counts[red]!), counts[red]! + counts[green]!);
        put(bytes[blue]! | (bytes[alpha]! << counts[blue]!), counts[blue]! + counts[alpha]!);
        at++;
      }
    }
  }
  // The end of the block, and the byte that it is in.
  put(0, 7);
  if (heldBits > 0) {
    put(0, 8 - heldBits);
  }

  for (const byte of [high >> 8, high & 0xff, low >> 8, low & 0xff]) {
    out[length++] = byte;
  }
  return out.subarray(0, length);
}
