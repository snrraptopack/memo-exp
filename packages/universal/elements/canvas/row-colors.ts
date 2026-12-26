/**
 * Which colours a row of the canvas gets from a gradient, a pattern or a picture, for the pixels made here (`raster.ts`).
 *
 * Lynx only interprets this code, and there is a pixel for each of thousands of times. So a row is filled in one go, each
 * colour is one number, and nothing in these loops makes an object or takes an array apart, which costs as much as
 * everything else that a pixel needs.
 */
import type { Rgba } from '../../src/shared/colors';
import { combined, scaleOf, undoing, type Matrix } from './matrix';
import type { Gradient, Pattern, Picture, Pixmap } from './paint';

/** Puts the colour of each pixel from `from` to `to` of row `y` in its place in `row`. */
export type RowColors = (y: number, from: number, to: number, row: Int32Array) => void;

const nothing: RowColors = (_y, from, to, row) => {
  row.fill(0, from, to);
};

/** A colour as the four bytes of a pixel, in one number: alpha, blue, green, red. */
export function packed([red, green, blue, alpha]: Rgba): number {
  return (Math.round(alpha * 255) << 24) | (Math.round(blue) << 16) | (Math.round(green) << 8) | Math.round(red);
}

/** The bytes of some pixels, one number for each. */
export function wholeOf(data: Uint8ClampedArray): Int32Array {
  return new Int32Array(data.buffer, data.byteOffset, data.length / 4);
}

// ---- Gradients -----------------------------------------------------------------------------------

/** Into how many colours a gradient is cut. */
const COLORS = 1024;
const tables = new WeakMap<Gradient['stops'], Int32Array>();

export function gradientColors({ kind, stops, places }: Gradient, matrix: Matrix): RowColors {
  const back = undoing(matrix);
  if (back === undefined || stops.length === 0) {
    return nothing;
  }
  let table = tables.get(stops);
  if (table === undefined) {
    table = Int32Array.from({ length: COLORS + 1 }, (_, index) => packed(colorAt(stops, index / COLORS)));
    tables.set(stops, table);
  }
  return kind === 'linear' ? linear(places, back, table) : kind === 'conic' ? conic(places, back, table) : radial(places, back, table);
}

function linear(places: readonly number[], back: Matrix, table: Int32Array): RowColors {
  const [x0, y0, x1, y1] = places as [number, number, number, number];
  const [dx, dy] = [x1 - x0, y1 - y0];
  const length = dx * dx + dy * dy;
  if (length === 0) {
    return nothing;
  }
  // How far along it is where the canvas begins, and how much further with each pixel to the right and down.
  const first = ((back[4] - x0) * dx + (back[5] - y0) * dy) / length;
  const right = (back[0] * dx + back[1] * dy) / length;
  const down = (back[2] * dx + back[3] * dy) / length;
  return (y, from, to, row) => {
    const start = first + down * (y + 0.5) + right * 0.5;
    if (right === 0) {
      row.fill(table[placeIn(start)]!, from, to);
      return;
    }
    for (let x = from; x < to; x++) {
      const at = (start + right * x) * COLORS;
      row[x] = table[at <= 0 ? 0 : at >= COLORS ? COLORS : (at + 0.5) | 0]!;
    }
  };
}

function conic(places: readonly number[], back: Matrix, table: Int32Array): RowColors {
  const [angle, centreX, centreY] = places as [number, number, number];
  const round = 2 * Math.PI;
  return (row, from, to, colors) => {
    for (let column = from; column < to; column++) {
      const x = back[0] * (column + 0.5) + back[2] * (row + 0.5) + back[4] - centreX;
      const y = back[1] * (column + 0.5) + back[3] * (row + 0.5) + back[5] - centreY;
      const turn = (Math.atan2(y, x) - angle) / round;
      colors[column] = table[((turn - Math.floor(turn)) * COLORS + 0.5) | 0]!;
    }
  };
}

function radial(places: readonly number[], back: Matrix, table: Int32Array): RowColors {
  const [x0, y0, r0, x1, y1, r1] = places as [number, number, number, number, number, number];
  const [dx, dy, dr] = [x1 - x0, y1 - y0, r1 - r0];
  const a = dx * dx + dy * dy - dr * dr;
  if (dx === 0 && dy === 0 && dr === 0) {
    return nothing;
  }
  return (row, from, to, colors) => {
    for (let column = from; column < to; column++) {
      // The largest of the circles through this point, from the first to the second and beyond.
      const x = back[0] * (column + 0.5) + back[2] * (row + 0.5) + back[4] - x0;
      const y = back[1] * (column + 0.5) + back[3] * (row + 0.5) + back[5] - y0;
      const b = x * dx + y * dy + r0 * dr;
      const c = x * x + y * y - r0 * r0;
      let place = NaN;
      if (a < 1e-9 && a > -1e-9) {
        place = c / (2 * b);
      } else {
        const root = a > 0 ? Math.sqrt(b * b - a * c) : -Math.sqrt(b * b - a * c);
        const far = (b + root) / a;
        place = r0 + far * dr >= 0 ? far : (b - root) / a;
      }
      colors[column] = r0 + place * dr >= 0 ? table[placeIn(place)]! : 0;
    }
  };
}

function placeIn(place: number): number {
  return place <= 0 ? 0 : place >= 1 ? COLORS : (place * COLORS + 0.5) | 0;
}

/** The colour of a gradient at a part of its way, from 0 to 1. */
export function colorAt(stops: Gradient['stops'], place: number): Rgba {
  const after = stops.findIndex(([offset]) => offset > place);
  if (after === 0) {
    return stops[0]![1];
  }
  if (after === -1) {
    return stops.at(-1)![1];
  }
  const [[from, one], [to, other]] = [stops[after - 1]!, stops[after]!];
  const part = (place - from) / (to - from);
  // Each colour counts as much as it covers, or a transparent one would darken the way to it.
  const alpha = one[3] + (other[3] - one[3]) * part;
  const channel = (index: 0 | 1 | 2) => (alpha === 0 ? 0 : (one[index] * one[3] * (1 - part) + other[index] * other[3] * part) / alpha);
  return [channel(0), channel(1), channel(2), alpha];
}

// ---- Pictures ------------------------------------------------------------------------------------

/** The pixels of a picture as they are mixed with each other: each colour made less by its own alpha. */
interface Texture {
  readonly width: number;
  readonly height: number;
  readonly pixels: Int32Array;
}

const textures = new WeakMap<Pixmap, Texture>();

function textureOf(pixmap: Pixmap): Texture {
  let texture = textures.get(pixmap);
  if (texture === undefined) {
    texture = { width: pixmap.width, height: pixmap.height, pixels: lessened(wholeOf(pixmap.data)) };
    textures.set(pixmap, texture);
  }
  return texture;
}

/** The same pixels where all of them cover what is under them, as in a photo. */
function lessened(pixels: Int32Array): Int32Array {
  let first = 0;
  while (first < pixels.length && pixels[first]! >>> 24 === 255) {
    first++;
  }
  if (first === pixels.length) {
    return pixels;
  }
  const less = pixels.slice();
  for (let index = first; index < less.length; index++) {
    const color = less[index]!;
    const alpha = color >>> 24;
    if (alpha === 0) {
      less[index] = 0;
    } else if (alpha < 255) {
      const part = alpha / 255;
      less[index] = (alpha << 24)
        | (((color >>> 16 & 0xff) * part + 0.5) << 16)
        | (((color >>> 8 & 0xff) * part + 0.5) << 8)
        | (((color & 0xff) * part + 0.5) | 0);
    }
  }
  return less;
}

/** The colour as a canvas has it, of one that was made less by its alpha. */
function plain(color: number): number {
  const alpha = color >>> 24;
  if (alpha === 255 || alpha === 0) {
    return color;
  }
  const more = 255 / alpha;
  const red = (color & 0xff) * more + 0.5;
  const green = (color >>> 8 & 0xff) * more + 0.5;
  const blue = (color >>> 16 & 0xff) * more + 0.5;
  return (alpha << 24) | ((blue > 255 ? 255 : blue) << 16) | ((green > 255 ? 255 : green) << 8) | (red > 255 ? 255 : red);
}

/** Every second byte of a pixel, so that two of its parts are reckoned with at once. */
const TWO = 0x00ff00ff;
/** A half of each of the two. */
const HALVES = 0x00400040;

/** What is between four pixels, `right` and `down` of 128 parts of the way to the second and to the third. */
function between(one: number, other: number, below: number, beside: number, right: number, down: number): number {
  if (one === other && one === below && one === beside) {
    return one;
  }
  const left = 128 - right;
  const up = 128 - down;
  const top = (((one & TWO) * left + (other & TWO) * right + HALVES) >>> 7) & TWO;
  const topMore = (((one >>> 8 & TWO) * left + (other >>> 8 & TWO) * right + HALVES) >>> 7) & TWO;
  const bottom = (((below & TWO) * left + (beside & TWO) * right + HALVES) >>> 7) & TWO;
  const bottomMore = (((below >>> 8 & TWO) * left + (beside >>> 8 & TWO) * right + HALVES) >>> 7) & TWO;
  return (((top * up + bottom * down + HALVES) >>> 7) & TWO) | (((topMore * up + bottomMore * down + HALVES) >>> 7 & TWO) << 8);
}

/** The colours of a picture in its box. */
export function pictureColors({ bitmap, from: [left, top, width, height], to: [x, y, across, down], isSmooth, matrix }: Picture): RowColors {
  const { pixels } = bitmap;
  const toBox = undoing(matrix);
  if (pixels === undefined || toBox === undefined) {
    return nothing;
  }
  const [scaleX, scaleY] = [pixels.width / bitmap.width, pixels.height / bitmap.height];
  // From the canvas to the box, and from there to the pixels.
  const [alongX, alongY] = [(width / across) * scaleX, (height / down) * scaleY];
  const toPixels = combined([alongX, 0, 0, alongY, left * scaleX - x * alongX, top * scaleY - y * alongY], toBox);
  const { texture, back } = fitting(textureOf(pixels), toPixels, isSmooth);

  // What is beside the part that is drawn does not run into its edge.
  const [partX, partY] = [texture.width / bitmap.width, texture.height / bitmap.height];
  const firstX = Math.min(texture.width - 1, Math.floor(left * partX + 1e-6));
  const firstY = Math.min(texture.height - 1, Math.floor(top * partY + 1e-6));
  const lastX = Math.max(firstX, Math.min(texture.width, Math.ceil((left + width) * partX - 1e-6)) - 1);
  const lastY = Math.max(firstY, Math.min(texture.height, Math.ceil((top + height) * partY - 1e-6)) - 1);
  const { pixels: colors, width: length } = texture;
  const away = isSmooth ? 0.5 : 0;

  return (row, from, to, out) => {
    let atX = back[0] * (from + 0.5) + back[2] * (row + 0.5) + back[4] - away;
    let atY = back[1] * (from + 0.5) + back[3] * (row + 0.5) + back[5] - away;
    for (let index = from; index < to; index++, atX += back[0], atY += back[1]) {
      const column = atX <= firstX ? firstX : atX >= lastX ? lastX : atX | 0;
      const line = atY <= firstY ? firstY : atY >= lastY ? lastY : atY | 0;
      const place = line * length + column;
      const right = isSmooth && atX > firstX && atX < lastX ? ((atX - column) * 128 + 0.5) | 0 : 0;
      const below = isSmooth && atY > firstY && atY < lastY ? ((atY - line) * 128 + 0.5) | 0 : 0;
      if (right === 0 && below === 0) {
        out[index] = plain(colors[place]!);
        continue;
      }
      const beside = right === 0 ? 0 : 1;
      const under = below === 0 ? 0 : length;
      out[index] = plain(between(colors[place]!, colors[place + beside]!, colors[place + under]!, colors[place + under + beside]!, right, below));
    }
  };
}

/** The colours of a picture laid over and over. */
export function patternColors({ bitmap, across, down, matrix: own, isSmooth }: Pattern, matrix: Matrix): RowColors {
  const { pixels } = bitmap;
  const undone = undoing(combined(matrix, own));
  if (pixels === undefined || undone === undefined) {
    return nothing;
  }
  const toPixels = combined([pixels.width / bitmap.width, 0, 0, pixels.height / bitmap.height, 0, 0], undone);
  const { texture: { pixels: colors, width, height }, back } = fitting(textureOf(pixels), toPixels, isSmooth);

  return (row, from, to, out) => {
    for (let index = from; index < to; index++) {
      const placeX = back[0] * (index + 0.5) + back[2] * (row + 0.5) + back[4];
      const placeY = back[1] * (index + 0.5) + back[3] * (row + 0.5) + back[5];
      if ((!across && (placeX < 0 || placeX >= width)) || (!down && (placeY < 0 || placeY >= height))) {
        out[index] = 0;
        continue;
      }
      const atX = isSmooth ? placeX - 0.5 : placeX;
      const atY = isSmooth ? placeY - 0.5 : placeY;
      const leftmost = Math.floor(atX);
      const topmost = Math.floor(atY);
      // Its last pixels run into its first ones, where the next one stands beside it.
      const column = inTile(leftmost, width, across);
      const line = inTile(topmost, height, down);
      const right = isSmooth ? ((atX - leftmost) * 128 + 0.5) | 0 : 0;
      const below = isSmooth ? ((atY - topmost) * 128 + 0.5) | 0 : 0;
      if (right === 0 && below === 0) {
        out[index] = plain(colors[line * width + column]!);
        continue;
      }
      const beside = inTile(leftmost + 1, width, across);
      const under = inTile(topmost + 1, height, down);
      out[index] = plain(between(
        colors[line * width + column]!, colors[line * width + beside]!, colors[under * width + column]!, colors[under * width + beside]!, right, below,
      ));
    }
  };
}

function inTile(place: number, size: number, goesOn: boolean): number {
  if (goesOn) {
    const left = place % size;
    return left < 0 ? left + size : left;
  }
  return place < 0 ? 0 : place >= size ? size - 1 : place;
}

/**
 * Of a picture made much smaller only some pixels would be looked at. So it is made half as large first, until it fits.
 * `back` leads from the canvas to the pixels of what is given.
 */
function fitting(texture: Texture, back: Matrix, isSmooth: boolean): { readonly texture: Texture; readonly back: Matrix } {
  while (isSmooth && scaleOf(back) >= 2 && texture.width > 1 && texture.height > 1) {
    const half = halfOf(texture);
    back = combined([half.width / texture.width, 0, 0, half.height / texture.height, 0, 0], back);
    texture = half;
  }
  return { texture, back };
}

/** A picture half as large, by the one it was made of. */
const halved = new WeakMap<Texture, Texture>();
/** A quarter of each byte, without what the byte above it leaves there. */
const QUARTER_UP = 0x00020002;

function halfOf(texture: Texture): Texture {
  const known = halved.get(texture);
  if (known !== undefined) {
    return known;
  }
  const { pixels: from, width: length } = texture;
  const [width, height] = [texture.width >> 1, texture.height >> 1];
  const pixels = new Int32Array(width * height);
  for (let y = 0, to = 0; y < height; y++) {
    let at = y * 2 * length;
    for (const end = at + width * 2; at < end; at += 2) {
      const one = from[at]!;
      const other = from[at + 1]!;
      const below = from[at + length]!;
      const beside = from[at + length + 1]!;
      pixels[to++] = (((one & TWO) + (other & TWO) + (below & TWO) + (beside & TWO) + QUARTER_UP) >>> 2 & TWO)
        | (((one >>> 8 & TWO) + (other >>> 8 & TWO) + (below >>> 8 & TWO) + (beside >>> 8 & TWO) + QUARTER_UP) >>> 2 & TWO) << 8;
    }
  }
  const half = { width, height, pixels };
  halved.set(texture, half);
  return half;
}
