/**
 * A web font, `.woff2` or `.woff`, as the TrueType or OpenType file that it was made from. A browser unpacks one by itself.
 * Android and the parts of Lynx that draw text read only what is inside.
 *
 * A `.woff` has each part of the font compressed for itself. In a `.woff2` all parts are compressed as one, and the outlines
 * of the letters are taken apart first, so that alike numbers stand together. https://www.w3.org/TR/WOFF2/
 */
import { brotliDecompressSync, inflateSync } from 'node:zlib';

const WOFF = 0x774f4646;
const WOFF2 = 0x774f4632;
/** A `.ttc`, several fonts in one file. */
const COLLECTION = 0x74746366;

/** The names of parts that a `.woff2` has a number for, in the order of those. https://www.w3.org/TR/WOFF2/#table_dir_format */
const KNOWN_PARTS = (
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS '
  + 'GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd '
  + 'prop trak Zapf Silf Glat Gloc Feat Sill'
).match(/.{4}(?: |$)/g)!.map((name) => name.slice(0, 4));

/** The parts of a font by their names. */
type Parts = Map<string, Buffer>;

/** `font`, unpacked where it is a web font. Any other comes back as it is. */
export function unpackedFont(font: Buffer): Buffer {
  const kind = font.length < 4 ? 0 : font.readUInt32BE(0);
  if (kind !== WOFF && kind !== WOFF2) {
    return font;
  }
  const flavor = font.readUInt32BE(4);
  if (flavor === COLLECTION) {
    throw new Error('It has several fonts in one file.');
  }
  return fontOf(flavor, kind === WOFF ? partsOfWoff(font) : partsOfWoff2(font));
}

function partsOfWoff(font: Buffer): Parts {
  const parts: Parts = new Map();
  for (let index = 0, entry = 44; index < font.readUInt16BE(12); index++, entry += 20) {
    const [start, packed, length] = [font.readUInt32BE(entry + 4), font.readUInt32BE(entry + 8), font.readUInt32BE(entry + 12)];
    const bytes = font.subarray(start, start + packed);
    // One that would not get smaller is left as it is.
    parts.set(font.toString('latin1', entry, entry + 4), packed < length ? inflateSync(bytes) : Buffer.from(bytes));
  }
  return parts;
}

function partsOfWoff2(font: Buffer): Parts {
  const from = new Reader(font, 48);
  const entries = Array.from({ length: font.readUInt16BE(12) }, () => {
    const first = from.byte();
    const name = (first & 63) === 63 ? from.take(4).toString('latin1') : KNOWN_PARTS[first & 63]!;
    const version = first >> 6;
    // For the outlines, 0 says that they were taken apart and 3 that they were not. For all others it is 0 for "not".
    const isTakenApart = name === 'glyf' || name === 'loca' ? version === 0 : version !== 0;
    const length = from.length();
    return { name, isTakenApart, length: isTakenApart ? from.length() : length };
  });

  const all = new Reader(brotliDecompressSync(font.subarray(from.at, from.at + font.readUInt32BE(20))));
  const parts: Parts = new Map();
  const apart = new Map<string, Buffer>();
  for (const { name, isTakenApart, length } of entries) {
    (isTakenApart ? apart : parts).set(name, Buffer.from(all.take(length)));
  }

  const outlines = apart.get('glyf');
  if (outlines === undefined) {
    if (apart.size > 0) {
      throw new Error('Its letters are packed in a way that is not known.');
    }
    return parts;
  }
  const { glyf, loca, lefts } = outlinesOf(outlines);
  parts.set('glyf', glyf).set('loca', loca);
  // Where each outline begins is in four bytes now, however it was.
  parts.get('head')!.writeInt16BE(1, 50);
  const widths = apart.get('hmtx');
  if (widths !== undefined) {
    parts.set('hmtx', widthsOf(widths, parts.get('hhea')!.readUInt16BE(34), lefts));
  }
  return parts;
}

/** Reads a buffer from one place on. */
class Reader {
  readonly bytes: Buffer;
  at: number;

  constructor(bytes: Buffer, at = 0) {
    this.bytes = bytes;
    this.at = at;
  }

  take(length: number): Buffer {
    if (this.at + length > this.bytes.length) {
      throw new Error('It ends too early.');
    }
    this.at += length;
    return this.bytes.subarray(this.at - length, this.at);
  }

  byte(): number {
    return this.take(1)[0]!;
  }

  short(): number {
    return this.take(2).readUInt16BE(0);
  }

  /** A number in one to five bytes, seven bits in each (`UIntBase128`). */
  length(): number {
    let value = 0;
    for (let index = 0; index < 5; index++) {
      const byte = this.byte();
      value = value * 128 + (byte & 127);
      if (byte < 128) {
        return value;
      }
    }
    throw new Error('A length in it cannot be read.');
  }

  /** A mostly small number, in one to three bytes (`255UInt16`). */
  count(): number {
    const first = this.byte();
    return first === 253 ? this.short() : first === 254 ? 506 + this.byte() : first === 255 ? 253 + this.byte() : first;
  }
}

/** Bits in the first two bytes of a piece of a letter that is made of other letters. */
const PLACE_IN_SHORTS = 0x1;
const HAS_SCALE = 0x8;
const HAS_MORE = 0x20;
const HAS_TWO_SCALES = 0x40;
const HAS_MATRIX = 0x80;
const HAS_INSTRUCTIONS = 0x100;

/**
 * The outlines of all letters put together again: https://www.w3.org/TR/WOFF2/#glyf_table_format
 *
 * `lefts` has how far left each begins, which the widths may leave out.
 */
function outlinesOf(packed: Buffer): { readonly glyf: Buffer; readonly loca: Buffer; readonly lefts: readonly number[] } {
  const count = packed.readUInt16BE(4);
  const hasOverlaps = (packed.readUInt16BE(2) & 1) !== 0;
  let start = 36;
  const streams = Array.from({ length: 7 }, (_, index) => {
    const length = packed.readUInt32BE(8 + index * 4);
    start += length;
    return new Reader(packed.subarray(start - length, start));
  });
  const [contours, points, flags, places, pieces, boxes, instructions] = streams as [Reader, Reader, Reader, Reader, Reader, Reader, Reader];
  const overlaps = hasOverlaps ? packed.subarray(start) : undefined;
  const hasBox = boxes.take(((count + 31) >> 5) * 4);
  const isSet = (bits: Buffer, index: number) => (bits[index >> 3]! & (128 >> (index & 7))) !== 0;

  const letters: Buffer[] = [];
  const lefts: number[] = [];
  const loca = Buffer.alloc((count + 1) * 4);
  let length = 0;
  for (let index = 0; index < count; index++) {
    const own = contours.take(2);
    const contourCount = own.readInt16BE(0);
    const box = isSet(hasBox, index) ? boxes.take(8) : undefined;
    let letter: Buffer[] = [];
    if (contourCount < 0) {
      letter = [own, box!, ...piecesOf(pieces, places, instructions)];
    } else if (contourCount > 0) {
      letter = outlineOf(own, box, overlaps !== undefined && isSet(overlaps, index), { points, flags, places, instructions });
    }
    lefts.push(letter.length === 0 ? 0 : letter[1]!.readInt16BE(0));
    const size = letter.reduce((sum, bytes) => sum + bytes.length, 0);
    letters.push(...letter, Buffer.alloc(-size & 3));
    length += size + (-size & 3);
    loca.writeUInt32BE(length, (index + 1) * 4);
  }
  return { glyf: Buffer.concat(letters), loca, lefts };
}

/** The pieces of a letter that is made of other letters. */
function piecesOf(pieces: Reader, places: Reader, instructions: Reader): Buffer[] {
  const start = pieces.at;
  let isLast = false;
  let isInstructed = false;
  while (!isLast) {
    const flags = pieces.short();
    const scales = (flags & HAS_SCALE) !== 0 ? 2 : (flags & HAS_TWO_SCALES) !== 0 ? 4 : (flags & HAS_MATRIX) !== 0 ? 8 : 0;
    pieces.take(2 + ((flags & PLACE_IN_SHORTS) !== 0 ? 4 : 2) + scales);
    isInstructed ||= (flags & HAS_INSTRUCTIONS) !== 0;
    isLast = (flags & HAS_MORE) === 0;
  }
  return [pieces.bytes.subarray(start, pieces.at), ...(isInstructed ? instructionsOf(places, instructions) : [])];
}

/** What a letter tells the drawing of small sizes: how much that is, and it. */
function instructionsOf(places: Reader, instructions: Reader): Buffer[] {
  const length = places.count();
  return [shorts([length]), instructions.take(length)];
}

/** Bits of a point in an outline. */
const ON_LINE = 0x1;
const X_IN_BYTE = 0x2;
const Y_IN_BYTE = 0x4;
/** Of one in a byte, that it goes right or up. Of any other, that it does not move. */
const X_FORWARD_OR_SAME = 0x10;
const Y_FORWARD_OR_SAME = 0x20;
const OVERLAPS = 0x40;

/** A letter with an outline of its own. `own` has the count of its contours, and `box` its edges where the file says them. */
function outlineOf(own: Buffer, box: Buffer | undefined, isOverlapping: boolean, { points, flags, places, instructions }: Readonly<Record<'points' | 'flags' | 'places' | 'instructions', Reader>>): Buffer[] {
  const ends: number[] = [];
  let count = 0;
  for (let index = 0; index < own.readInt16BE(0); index++) {
    count += points.count();
    ends.push(count - 1);
  }

  const kinds: number[] = [];
  const across: number[] = [];
  const up: number[] = [];
  let [x, y] = [0, 0];
  let [least, lowest, most, highest] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index < count; index++) {
    const flag = flags.byte();
    const [dx, dy] = moveOf(flag & 127, places);
    [x, y] = [x + dx, y + dy];
    [least, lowest, most, highest] = [Math.min(least, x), Math.min(lowest, y), Math.max(most, x), Math.max(highest, y)];
    kinds.push((flag < 128 ? ON_LINE : 0)
      | (isOverlapping && index === 0 ? OVERLAPS : 0)
      | writeMove(dx, across, X_IN_BYTE, X_FORWARD_OR_SAME)
      | writeMove(dy, up, Y_IN_BYTE, Y_FORWARD_OR_SAME));
  }
  return [
    own, box ?? shorts(count === 0 ? [0, 0, 0, 0] : [least, lowest, most, highest]), shorts(ends), ...instructionsOf(places, instructions),
    Buffer.from(kinds), Buffer.from(across), Buffer.from(up),
  ];
}

/** Write how far a point is from the one before, on one axis, and give what its flag says of that. */
function writeMove(by: number, bytes: number[], inByte: number, forwardOrSame: number): number {
  if (by === 0) {
    return forwardOrSame;
  }
  if (Math.abs(by) < 256) {
    bytes.push(Math.abs(by));
    return inByte | (by > 0 ? forwardOrSame : 0);
  }
  bytes.push((by >> 8) & 255, by & 255);
  return 0;
}

/** How far a point is from the one before. `flag` says how that is written. https://www.w3.org/TR/WOFF2/#triplet_decoding */
function moveOf(flag: number, places: Reader): readonly [x: number, y: number] {
  const signed = (bits: number, value: number) => ((bits & 1) !== 0 ? value : -value);
  if (flag < 10) {
    return [0, signed(flag, ((flag & 14) << 7) + places.byte())];
  }
  if (flag < 20) {
    return [signed(flag, (((flag - 10) & 14) << 7) + places.byte()), 0];
  }
  if (flag < 84) {
    const [kind, both] = [flag - 20, places.byte()];
    return [signed(flag, 1 + (kind & 0x30) + (both >> 4)), signed(flag >> 1, 1 + ((kind & 0x0c) << 2) + (both & 15))];
  }
  if (flag < 120) {
    const kind = flag - 84;
    return [signed(flag, 1 + (Math.floor(kind / 12) << 8) + places.byte()), signed(flag >> 1, 1 + (((kind % 12) >> 2) << 8) + places.byte())];
  }
  if (flag < 124) {
    const [first, both, last] = places.take(3) as unknown as [number, number, number];
    return [signed(flag, (first << 4) + (both >> 4)), signed(flag >> 1, ((both & 15) << 8) + last)];
  }
  return [signed(flag, places.short()), signed(flag >> 1, places.short())];
}

/** The widths of the letters with how far left each begins, which `packed` leaves out where the outline has it. */
function widthsOf(packed: Buffer, wide: number, lefts: readonly number[]): Buffer {
  const from = new Reader(packed);
  const without = from.byte();
  const widths = Array.from({ length: wide }, () => from.short());
  const ofWide = lefts.slice(0, wide).map((left) => ((without & 1) === 0 ? from.short() : left));
  const others = lefts.slice(wide).map((left) => ((without & 2) === 0 ? from.short() : left));
  return shorts([...widths.flatMap((width, index) => [width, ofWide[index]!]), ...others]);
}

/** Numbers in two bytes each. */
function shorts(values: readonly number[]): Buffer {
  const bytes = Buffer.alloc(values.length * 2);
  values.forEach((value, index) => bytes.writeUInt16BE(value & 0xffff, index * 2));
  return bytes;
}

/** The file of a font with these parts. https://learn.microsoft.com/typography/opentype/spec/otff#table-directory */
function fontOf(flavor: number, parts: Parts): Buffer {
  const names = [...parts.keys()].sort();
  const steps = Math.floor(Math.log2(names.length));
  const head = Buffer.alloc(12 + names.length * 16);
  head.writeUInt32BE(flavor, 0);
  shorts([names.length, 16 << steps, steps, (names.length - (1 << steps)) * 16]).copy(head, 4);

  // The sum over the whole file stands in this part, and counts as nothing while it is made.
  parts.get('head')?.writeUInt32BE(0, 8);
  const all = [head];
  let length = head.length;
  names.forEach((name, index) => {
    const part = parts.get(name)!;
    const padded = Buffer.concat([part, Buffer.alloc(-part.length & 3)]);
    const entry = 12 + index * 16;
    head.write(name, entry, 'latin1');
    head.writeUInt32BE(sumOf(padded), entry + 4);
    head.writeUInt32BE(length, entry + 8);
    head.writeUInt32BE(part.length, entry + 12);
    all.push(padded);
    length += padded.length;
  });
  const font = Buffer.concat(all);
  const place = names.indexOf('head');
  if (place !== -1) {
    font.writeUInt32BE((0xb1b0afba - sumOf(font)) >>> 0, head.readUInt32BE(12 + place * 16 + 8) + 8);
  }
  return font;
}

/** All of `bytes`, in fours, as one number of four bytes. */
function sumOf(bytes: Buffer): number {
  let sum = 0;
  for (let index = 0; index < bytes.length; index += 4) {
    sum = (sum + bytes.readUInt32BE(index)) >>> 0;
  }
  return sum;
}
