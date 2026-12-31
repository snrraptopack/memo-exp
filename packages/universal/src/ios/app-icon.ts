/**
 * An app's icon as an iPhone wants it: 1024 by 1024 pixels, with nothing to see through. Xcode drops a picture of another size,
 * and the App Store sends back one with an alpha channel. An app gives one picture for both phones, of 512 pixels or more
 * (`native.config.ts`), so what is seen through gets the app's background, and the size is made here.
 *
 * https://www.w3.org/TR/png-3/
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib';

/** How wide and high an icon is. */
const SIZE = 1024;

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The kinds of picture a PNG can be: gray or in colors, by number in a list of them (`PLTE`) or itself, and with alpha or not. */
const GRAY = 0;
const COLOR = 2;
const LISTED = 3;
const GRAY_ALPHA = 4;
const COLOR_ALPHA = 6;
const NUMBERS_IN_PIXEL: Readonly<Record<number, number>> = { [GRAY]: 1, [COLOR]: 3, [LISTED]: 1, [GRAY_ALPHA]: 2, [COLOR_ALPHA]: 4 };

interface Png {
  readonly width: number;
  readonly height: number;
  /** How many bits each number takes. */
  readonly bits: number;
  readonly kind: number;
  readonly isInterlaced: boolean;
  readonly palette: Buffer | undefined;
  /** What `tRNS` says: the alpha of each color of the palette, or the one color that is seen through. */
  readonly transparency: Buffer | undefined;
  readonly data: Buffer;
}

/** The icon made of the PNG `file`, on `background` (`#rrggbb`) where it can be seen through. */
export function appIcon(file: Buffer, background: string): Buffer {
  const png = read(file);
  if (png.width === SIZE && png.height === SIZE && png.kind === COLOR && png.transparency === undefined) {
    return file;
  }
  return write(resized(pixelsOf(png, background), png.width, png.height), SIZE, SIZE);
}

// ---- Reading -----------------------------------------------------------------------------------

function read(file: Buffer): Png {
  let header: Buffer | undefined;
  let palette: Buffer | undefined;
  let transparency: Buffer | undefined;
  const data: Buffer[] = [];
  for (let at = SIGNATURE.length; at + 12 <= file.length;) {
    const length = file.readUInt32BE(at);
    const name = file.toString('latin1', at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (name === 'IHDR') header = body;
    if (name === 'PLTE') palette = body;
    if (name === 'tRNS') transparency = body;
    if (name === 'IDAT') data.push(body);
    at += length + 12;
  }
  if (header === undefined || NUMBERS_IN_PIXEL[header[9]!] === undefined) {
    throw new Error('auwla: the icon is not a whole PNG picture. Save it again.');
  }
  return {
    width: header.readUInt32BE(0),
    height: header.readUInt32BE(4),
    bits: header[8]!,
    kind: header[9]!,
    isInterlaced: header[12] === 1,
    palette,
    transparency,
    data: inflateSync(Buffer.concat(data)),
  };
}

/** The parts an interlaced picture comes in: the first pixel of each, and how far apart they are, across and down. */
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;

/** Red, green and blue of every pixel, on the background. */
function pixelsOf(png: Png, background: string): Uint8Array {
  const { width, height, bits, kind, data } = png;
  const behind = [1, 3, 5].map((at) => Number.parseInt(background.slice(at, at + 2), 16));
  const pixels = new Uint8Array(width * height * 3);
  const numbers = NUMBERS_IN_PIXEL[kind]!;
  const bytesInPixel = Math.max(1, (numbers * bits) >> 3);

  let at = 0;
  for (const [left, top, across, down] of png.isInterlaced ? PASSES : [[0, 0, 1, 1]] as const) {
    const columns = Math.ceil((width - left) / across);
    const rows = Math.ceil((height - top) / down);
    if (columns <= 0 || rows <= 0) {
      continue;
    }
    const rowLength = Math.ceil((columns * numbers * bits) / 8);
    let above: Uint8Array = new Uint8Array(rowLength);
    for (let row = 0; row < rows; row++) {
      const line = unfiltered(data[at]!, data.subarray(at + 1, at + 1 + rowLength), above, bytesInPixel);
      at += rowLength + 1;
      for (let column = 0; column < columns; column++) {
        const [red, green, blue, alpha] = colorAt(png, line, column);
        const to = ((top + row * down) * width + left + column * across) * 3;
        pixels[to] = Math.round(red * alpha + behind[0]! * (1 - alpha));
        pixels[to + 1] = Math.round(green * alpha + behind[1]! * (1 - alpha));
        pixels[to + 2] = Math.round(blue * alpha + behind[2]! * (1 - alpha));
      }
      above = line;
    }
  }
  return pixels;
}

/** A row as it was before it was written as the difference to the pixels around it. */
function unfiltered(filter: number, row: Uint8Array, above: Uint8Array, bytesInPixel: number): Uint8Array {
  const line = new Uint8Array(row.length);
  for (let at = 0; at < row.length; at++) {
    const left = at < bytesInPixel ? 0 : line[at - bytesInPixel]!;
    const up = above[at]!;
    const corner = at < bytesInPixel ? 0 : above[at - bytesInPixel]!;
    line[at] = row[at]! + guess(filter, left, up, corner);
  }
  return line;
}

function guess(filter: number, left: number, up: number, corner: number): number {
  switch (filter) {
    case 1: return left;
    case 2: return up;
    case 3: return (left + up) >> 1;
    case 4: {
      const [toLeft, toUp, toCorner] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
      return toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
    }
    default: return 0;
  }
}

/** Red, green and blue from 0 to 255, and the alpha from 0 to 1. */
function colorAt({ bits, kind, palette, transparency }: Png, line: Uint8Array, column: number): readonly [number, number, number, number] {
  const count = NUMBERS_IN_PIXEL[kind]!;
  const number = (index: number): number => {
    const place = column * count + index;
    if (bits === 16) {
      return (line[place * 2]! << 8) | line[place * 2 + 1]!;
    }
    // Several stand in one byte, the first at its highest bits.
    const shift = 8 - bits - ((place * bits) % 8);
    return (line[(place * bits) >> 3]! >> shift) & ((1 << bits) - 1);
  };
  const highest = 2 ** bits - 1;
  const part = (index: number) => (number(index) / highest) * 255;

  if (kind === LISTED) {
    const listed = number(0);
    return [palette?.[listed * 3] ?? 0, palette?.[listed * 3 + 1] ?? 0, palette?.[listed * 3 + 2] ?? 0, (transparency?.[listed] ?? 255) / 255];
  }
  /** Whether it is the color that stands for nothing there. */
  const isClear = (numbers: readonly number[]) => transparency !== undefined && numbers.every((index) => transparency.readUInt16BE(index * 2) === number(index));
  switch (kind) {
    case GRAY: return [part(0), part(0), part(0), isClear([0]) ? 0 : 1];
    case GRAY_ALPHA: return [part(0), part(0), part(0), number(1) / highest];
    case COLOR: return [part(0), part(1), part(2), isClear([0, 1, 2]) ? 0 : 1];
    default: return [part(0), part(1), part(2), number(3) / highest];
  }
}

// ---- The size ----------------------------------------------------------------------------------

/** The pixels of a square of `SIZE`: each the average of those it stands for, or between those it lies among. */
function resized(pixels: Uint8Array, width: number, height: number): Uint8Array {
  if (width === SIZE && height === SIZE) {
    return pixels;
  }
  const across = sharesOf(width);
  const down = sharesOf(height);

  const narrow = new Float32Array(SIZE * height * 3);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < SIZE; column++) {
      for (const { from, share } of across[column]!) {
        for (let part = 0; part < 3; part++) {
          narrow[(row * SIZE + column) * 3 + part]! += pixels[(row * width + from) * 3 + part]! * share;
        }
      }
    }
  }
  const all = new Float32Array(SIZE * SIZE * 3);
  for (let row = 0; row < SIZE; row++) {
    for (const { from, share } of down[row]!) {
      for (let at = 0; at < SIZE * 3; at++) {
        all[row * SIZE * 3 + at]! += narrow[from * SIZE * 3 + at]! * share;
      }
    }
  }
  return Uint8Array.from(all, (value) => Math.min(255, Math.max(0, Math.round(value))));
}

/** For each of `SIZE` places, the ones of `length` that make it, and how much of each. Their shares are 1 together. */
function sharesOf(length: number): readonly (readonly { readonly from: number; readonly share: number }[])[] {
  const step = length / SIZE;
  const reach = Math.max(1, step);
  return Array.from({ length: SIZE }, (_, place) => {
    const middle = (place + 0.5) * step - 0.5;
    const near: { from: number; share: number }[] = [];
    for (let from = Math.ceil(middle - reach); from <= middle + reach; from++) {
      const share = 1 - Math.abs(from - middle) / reach;
      if (share > 0) {
        near.push({ from: Math.min(length - 1, Math.max(0, from)), share });
      }
    }
    const whole = near.reduce((sum, { share }) => sum + share, 0);
    return near.map(({ from, share }) => ({ from, share: share / whole }));
  });
}

// ---- Writing -----------------------------------------------------------------------------------

/** A PNG of red, green and blue, eight bits each. */
export function write(pixels: Uint8Array, width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, COLOR], 8);

  // Each row after a byte that says how it is written: here, as the difference to the one above.
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let row = 0; row < height; row++) {
    const start = row * (width * 3 + 1);
    rows[start] = 2;
    for (let at = 0; at < width * 3; at++) {
      const from = row * width * 3 + at;
      rows[start + 1 + at] = pixels[from]! - (row === 0 ? 0 : pixels[from - width * 3]!);
    }
  }
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

function chunk(name: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
}
