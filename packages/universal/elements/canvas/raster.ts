/**
 * What was painted, as pixels made here in the page's own code.
 *
 * A phone's canvas has its own pixels, and the desktop shows a canvas as an `<svg>`, which has none. So this is for what
 * an app reads there and must have at once, `getImageData()` and `toDataURL()`, and for what an `<svg>` cannot say
 * (`still.ts`).
 *
 * Lynx only interprets this code. So only the pixels at an edge are looked at one by one, and all between two edges are
 * filled together. A colour that comes to lie on the same colour again is not mixed again.
 */
import type { Rgba } from '../../src/shared/colors';
import { combined, scaleOf, UNCHANGED } from './matrix';
import { filled, lined, type Polygon } from './outline';
import { isColor, type Box, type Clip, type FillRule, type Paint, type Picture, type Pixels, type Pixmap, type Shadow, type Shape } from './paint';
import type { Step } from './path';
import { gradientColors, packed, patternColors, pictureColors, wholeOf, type RowColors } from './row-colors';

/** Into how many lines a pixel is cut to tell how much of it is covered. */
const CUTS = 4;

/** What covers more of a pixel than this covers it. Many small parts do not make a whole one exactly. */
const ALL = 0.999;
/** And less than this is nothing. */
const NONE = 0.002;

/** The part of a row from one edge to the next, and how much of each pixel in it is covered. */
type SpanPainter = (y: number, from: number, to: number, cover: number) => void;

/** One side of a polygon, from its top to its bottom. */
interface Side {
  readonly top: number;
  readonly bottom: number;
  /** Where it is at its top, and how far it goes to the right with each pixel down. */
  readonly x: number;
  readonly slope: number;
  readonly turn: 1 | -1;
}

/** What may be painted on: a box, and of that how much of each pixel, up to 255, where the clip is no box itself. */
interface Room {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly mask?: Uint8Array;
}

/** The mixes that change what is there also where nothing is painted. */
const WIDE_MIXES = new Set(['source-in', 'source-out', 'destination-in', 'destination-atop', 'copy']);

export class Raster {
  /** Red, green, blue and alpha of each pixel. */
  readonly data: Uint8ClampedArray;
  /** The same bytes, a pixel at a time. */
  private readonly whole: Int32Array;
  private readonly all: Room;
  /** What each list of clips leaves, as a context goes on using the same one. */
  private readonly rooms = new WeakMap<readonly Clip[], Room>();
  /** The colours of a row, before they are put on it. */
  private row: Int32Array | undefined;
  /** How much more of a pixel is covered than of the one before it, in the row being made. */
  private readonly change: Float64Array;
  /** @internal The box around everything painted so far. */
  touched: Room = NOWHERE;

  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
    this.whole = wholeOf(this.data);
    this.change = new Float64Array(width + 2);
    this.all = { left: 0, top: 0, right: width, bottom: height };
  }

  paint(paint: Paint): void {
    switch (paint.kind) {
      case 'blank':
        this.data.fill(0);
        this.touched = NOWHERE;
        break;
      case 'box':
        this.box(paint);
        break;
      case 'pixels':
        this.put(paint);
        break;
      case 'shape':
      case 'picture':
        if (WIDE_MIXES.has(paint.mix)) {
          this.mixWide(paint);
          break;
        }
        if (paint.shadow !== undefined) {
          this.shadow(paint, paint.shadow);
        }
        if (paint.kind === 'shape') {
          this.shape(paint);
        } else {
          this.picture(paint);
        }
        break;
      default:
        // Words come here as shapes (`words.ts`).
    }
  }

  /** The pixels of a part. What is outside the canvas is transparent. */
  read(left: number, top: number, width: number, height: number): Uint8ClampedArray {
    if (left === 0 && top === 0 && width === this.width && height === this.height) {
      return this.data.slice();
    }
    const part = new Uint8ClampedArray(width * height * 4);
    this.eachRow(left, top, width, height, (here, there, length) => part.set(this.data.subarray(here, here + length), there));
    return part;
  }

  private put({ x, y, width, height, data }: Pixels): void {
    this.touch(x, y, x + width, y + height);
    this.eachRow(x, y, width, height, (here, there, length) => this.data.set(data.subarray(there, there + length), here));
  }

  /** The rows of a part that are on the canvas: where each begins in the canvas's bytes and in the part's, and how many there are. */
  private eachRow(left: number, top: number, width: number, height: number, row: (here: number, there: number, length: number) => void): void {
    const [from, to] = [Math.max(0, left), Math.min(this.width, left + width)];
    for (let y = Math.max(0, top); y < Math.min(this.height, top + height) && from < to; y++) {
      row((y * this.width + from) * 4, ((y - top) * width + from - left) * 4, (to - from) * 4);
    }
  }

  private touch(left: number, top: number, right: number, bottom: number): void {
    const { touched } = this;
    if (left < touched.left || top < touched.top || right > touched.right || bottom > touched.bottom) {
      this.touched = {
        left: Math.max(0, Math.min(touched.left, left)),
        top: Math.max(0, Math.min(touched.top, top)),
        right: Math.min(this.width, Math.max(touched.right, right)),
        bottom: Math.min(this.height, Math.max(touched.bottom, bottom)),
      };
    }
  }

  // ---- What there is to paint ------------------------------------------------------------------

  private box({ x, y, width, height, color }: Box): void {
    const [left, right] = [Math.max(0, x), Math.min(this.width, x + width)];
    const [top, bottom] = [Math.max(0, y), Math.min(this.height, y + height)];
    if (left >= right || top >= bottom) {
      return;
    }
    const ink = packed([color[0], color[1], color[2], 1]);
    // The first and the last column may be covered in part, and all between them are whole.
    const [first, last] = [Math.floor(left), Math.ceil(right)];
    const [inner, outer] = [Math.ceil(left), Math.floor(right)];
    this.touch(first, Math.floor(top), last, Math.ceil(bottom));
    for (let row = Math.floor(top); row < bottom; row++) {
      const cover = (Math.min(row + 1, bottom) - Math.max(row, top)) * color[3];
      if (inner > outer) {
        this.plainSpan(row, first, last, (right - left) * cover, ink, 'source-over');
        continue;
      }
      if (first < inner) {
        this.plainSpan(row, first, inner, (inner - left) * cover, ink, 'source-over');
      }
      this.plainSpan(row, inner, outer, cover, ink, 'source-over');
      if (outer < last) {
        this.plainSpan(row, outer, last, (right - outer) * cover, ink, 'source-over');
      }
    }
  }

  private shape(shape: Shape): void {
    const { steps, rule, matrix, style, line, alpha, mix, clips } = shape;
    const scale = scaleOf(matrix);
    const polygons = line === undefined ? filled(steps, matrix, scale) : lined(steps, line, matrix, scale);
    const painter = isColor(style)
      ? this.plainPainter(style, alpha, mix)
      : this.rowPainter(style.kind === 'pattern' ? patternColors(style, matrix) : gradientColors(style, matrix), alpha, mix);
    this.cover(polygons, line === undefined ? rule : 'nonzero', this.roomOf(clips), painter);
  }

  private picture(picture: Picture): void {
    const room = this.roomOf(picture.clips);
    const shift = shiftOf(picture);
    if (shift !== undefined && room.mask === undefined) {
      this.copy(picture.bitmap.pixels!, picture, shift, room);
      return;
    }
    const [x, y, width, height] = picture.to;
    const { matrix: [a, b, c, d, e, f] } = picture;
    const corner = (left: number, top: number) => [a * left + c * top + e, b * left + d * top + f];
    const box = [...corner(x, y), ...corner(x + width, y), ...corner(x + width, y + height), ...corner(x, y + height)];
    this.cover([box], 'nonzero', room, this.rowPainter(pictureColors(picture), picture.alpha, picture.mix));
  }

  /** A picture that is neither turned nor made larger or smaller, pixel on pixel. */
  private copy(pixmap: Pixmap, { from, mix, alpha }: Picture, [shiftX, shiftY]: readonly [number, number], room: Room): void {
    const pixels = wholeOf(pixmap.data);
    const left = Math.max(room.left, from[0] + shiftX);
    const right = Math.min(room.right, from[0] + from[2] + shiftX);
    const top = Math.max(room.top, from[1] + shiftY);
    const bottom = Math.min(room.bottom, from[1] + from[3] + shiftY);
    if (left >= right || top >= bottom) {
      return;
    }
    const { touched } = this;
    const isNew = right <= touched.left || left >= touched.right || bottom <= touched.top || top >= touched.bottom;
    this.touch(left, top, right, bottom);
    for (let y = top; y < bottom; y++) {
      const start = (y - shiftY) * pixmap.width - shiftX;
      if (isNew && alpha === 1 && (mix === 'source-over')) {
        this.whole.set(pixels.subarray(start + left, start + right), y * this.width + left);
      } else {
        this.mixRow(pixels, start, y, left, right, alpha, mix);
      }
    }
  }

  // ---- Putting colours on a row ----------------------------------------------------------------

  private plainPainter(color: Rgba, alpha: number, mix: string): SpanPainter {
    const ink = packed([color[0], color[1], color[2], 1]);
    const share = color[3] * alpha;
    return (y, from, to, cover) => this.plainSpan(y, from, to, cover * share, ink, mix);
  }

  /** One colour, as much of it on each of these pixels. */
  private plainSpan(y: number, from: number, to: number, cover: number, ink: number, mix: string): void {
    const { whole } = this;
    const start = y * this.width;
    if (mix === 'source-over' && cover >= ALL) {
      whole.fill(ink, start + from, start + to);
      return;
    }
    let under = 0;
    let both = mixed(mix, ink, cover, under);
    for (let at = start + from, end = start + to; at < end; at++) {
      const here = whole[at]!;
      if (here !== under) {
        under = here;
        both = mixed(mix, ink, cover, here);
      }
      whole[at] = both;
    }
  }

  private rowPainter(colors: RowColors, alpha: number, mix: string): SpanPainter {
    const row = this.row ??= new Int32Array(this.width);
    return (y, from, to, cover) => {
      colors(y, from, to, row);
      this.mixRow(row, 0, y, from, to, cover * alpha, mix);
    };
  }

  /** The colours in `row`, each on its own pixel. That of the first column is at `start`. */
  private mixRow(row: Int32Array, start: number, y: number, from: number, to: number, cover: number, mix: string): void {
    const { whole } = this;
    const isPlain = mix === 'source-over';
    const isWhole = isPlain && cover >= ALL;
    const line = y * this.width;
    let over = 0;
    let under = 0;
    let both = mixed(mix, 0, cover, 0);
    for (let x = from; x < to; x++) {
      const color = row[start + x]!;
      const alpha = color >>> 24;
      if (isWhole && alpha === 255) {
        whole[line + x] = color;
      } else if (alpha !== 0 || !isPlain) {
        const here = whole[line + x]!;
        if (color !== over || here !== under) {
          over = color;
          under = here;
          both = mixed(mix, color, cover, here);
        }
        whole[line + x] = both;
      }
    }
  }

  /** What a mix does that also changes what is there where nothing is painted: made apart, and then put on all of it. */
  private mixWide(paint: Shape | Picture): void {
    const { shadow: _, ...bare } = paint;
    const apart = new Raster(this.width, this.height);
    apart.paint({ ...bare, clips: [], mix: 'source-over' });
    const { left, top, right, bottom, mask } = this.roomOf(paint.clips);
    const paintRow: SpanPainter = (y, from, to) => this.mixRow(apart.whole, y * this.width, y, from, to, 1, paint.mix);
    const paintSpan = mask === undefined ? paintRow : this.masked(mask, (y, from, to, cover) => (cover >= 0.5 ? paintRow(y, from, to, 1) : undefined));
    this.touch(left, top, right, bottom);
    for (let y = top; y < bottom; y++) {
      paintSpan(y, left, right, 1);
    }
  }

  /** What `paint` throws on the canvas, before it goes there itself: all of it, in the shadow's colour, beside it and made soft. */
  private shadow(paint: Shape | Picture, { color, blur, x, y }: Shadow): void {
    // What is made very soft needs no small parts, so it is made from fewer pixels.
    const spread = blur / 2;
    const part = Math.max(1, Math.floor(spread / 2));
    // Also what lies beside the canvas throws one on it.
    const reach = (Math.ceil((blur * 1.5) / part) + 2) * part;
    const { shadow: _, ...bare } = paint;
    const apart = new Raster(Math.ceil((this.width + 2 * reach) / part), Math.ceil((this.height + 2 * reach) / part));
    apart.paint({ ...bare, clips: [], mix: 'source-over', matrix: combined([1 / part, 0, 0, 1 / part, (x + reach) / part, (y + reach) / part], paint.matrix) });
    const soft = softened(apart, spread / part);
    if (soft === undefined) {
      return;
    }

    const room = this.roomOf(paint.clips);
    const ink = packed([color[0], color[1], color[2], 1]);
    const { left, top, right, bottom, covers } = soft;
    const across = right - left;
    const [firstX, firstY] = [Math.max(room.left, left * part - reach), Math.max(room.top, top * part - reach)];
    const [lastX, lastY] = [Math.min(room.right, right * part - reach), Math.min(room.bottom, bottom * part - reach)];
    if (firstX >= lastX || firstY >= lastY) {
      return;
    }
    this.touch(firstX, firstY, lastX, lastY);
    for (let row = firstY; row < lastY; row++) {
      const placeY = (row + reach + 0.5) / part - top - 0.5;
      const lineY = placeY <= 0 ? 0 : placeY >= bottom - top - 1 ? bottom - top - 1 : placeY | 0;
      const below = lineY + 1 < bottom - top ? across : 0;
      const downward = placeY <= lineY ? 0 : placeY - lineY;
      for (let column = firstX; column < lastX; column++) {
        const placeX = (column + reach + 0.5) / part - left - 0.5;
        const lineX = placeX <= 0 ? 0 : placeX >= across - 1 ? across - 1 : placeX | 0;
        const beside = lineX + 1 < across ? 1 : 0;
        const onward = placeX <= lineX ? 0 : placeX - lineX;
        const at = lineY * across + lineX;
        const upper = covers[at]! * (1 - onward) + covers[at + beside]! * onward;
        const lower = covers[at + below]! * (1 - onward) + covers[at + below + beside]! * onward;
        const mask = room.mask === undefined ? 1 : room.mask[row * this.width + column]! / 255;
        const cover = (upper * (1 - downward) + lower * downward) * color[3] * mask;
        if (cover > NONE) {
          const place = row * this.width + column;
          this.whole[place] = mixed(paint.mix, ink, cover, this.whole[place]!);
        }
      }
    }
  }

  // ---- Which pixels ----------------------------------------------------------------------------

  /** Where the clips leave anything to be painted. Most are straight boxes, and need nothing for each pixel. */
  private roomOf(clips: readonly Clip[]): Room {
    if (clips.length === 0) {
      return this.all;
    }
    const known = this.rooms.get(clips);
    if (known !== undefined) {
      return known;
    }
    let room = this.all;
    for (const { steps, rule } of clips) {
      const box = boxOf(steps);
      if (box !== undefined) {
        room = {
          ...room,
          left: Math.max(room.left, box.left),
          top: Math.max(room.top, box.top),
          right: Math.min(room.right, box.right),
          bottom: Math.min(room.bottom, box.bottom),
        };
        continue;
      }
      const mask = new Uint8Array(this.width * this.height);
      const before = room.mask;
      const fill: SpanPainter = (y, from, to, cover) => {
        mask.fill(Math.round(cover * 255), y * this.width + from, y * this.width + to);
      };
      this.cover(filled(steps, UNCHANGED, 1), rule, { ...room, mask: undefined }, before === undefined ? fill : this.masked(before, fill));
      room = { ...room, mask };
    }
    this.rooms.set(clips, room);
    return room;
  }

  /** Paint only as much as `mask` leaves of each pixel: those beside each other of which as much is left together. */
  private masked(mask: Uint8Array, paintSpan: SpanPainter): SpanPainter {
    return (y, from, to, cover) => {
      const line = y * this.width;
      for (let x = from; x < to;) {
        const left = mask[line + x]!;
        const start = x++;
        while (x < to && mask[line + x] === left) {
          x++;
        }
        if (left > 0) {
          paintSpan(y, start, x, (cover * left) / 255);
        }
      }
    };
  }

  /** Go through the rows that `polygons` cover, telling `paintSpan` how much of which pixels they do. */
  private cover(polygons: readonly Polygon[], rule: FillRule, room: Room, painter: SpanPainter): void {
    const sides = sidesOf(polygons);
    const paintSpan = room.mask === undefined ? painter : this.masked(room.mask, painter);
    const { change } = this;
    const { left: leftmost, right: rightmost } = room;
    if (sides.length === 0 || leftmost >= rightmost) {
      return;
    }
    let lowest = -Infinity;
    for (const { bottom } of sides) {
      lowest = Math.max(lowest, bottom);
    }
    const first = Math.max(room.top, Math.floor(sides[0]!.top));
    const last = Math.min(room.bottom, Math.ceil(lowest));

    const isEvenOdd = rule === 'evenodd';
    const active: Side[] = [];
    /** Where the sides are at one height, from left to right, and which way each goes. */
    const crossings: number[] = [];
    const turns: number[] = [];
    /** The columns where more or less is covered than in the one before, from left to right. */
    const places: number[] = [];
    let next = 0;

    for (let y = first; y < last; y++) {
      while (next < sides.length && sides[next]!.top < y + 1) {
        active.push(sides[next++]!);
      }
      let kept = 0;
      for (let index = 0; index < active.length; index++) {
        const side = active[index]!;
        if (side.bottom > y) {
          active[kept++] = side;
        }
      }
      active.length = kept;
      places.length = 0;

      for (let cut = 0; cut < CUTS; cut++) {
        const level = y + (cut + 0.5) / CUTS;
        let count = 0;
        for (let index = 0; index < kept; index++) {
          const side = active[index]!;
          if (side.top <= level && level < side.bottom) {
            const x = side.x + (level - side.top) * side.slope;
            let at = count++;
            for (; at > 0 && crossings[at - 1]! > x; at--) {
              crossings[at] = crossings[at - 1]!;
              turns[at] = turns[at - 1]!;
            }
            crossings[at] = x;
            turns[at] = side.turn;
          }
        }

        let round = 0;
        let begin = 0;
        for (let index = 0; index < count; index++) {
          const wasIn = isEvenOdd ? (round & 1) !== 0 : round !== 0;
          round += turns[index]!;
          const isIn = isEvenOdd ? (round & 1) !== 0 : round !== 0;
          if (isIn && !wasIn) {
            begin = crossings[index]!;
          } else if (wasIn && !isIn) {
            const from = begin > leftmost ? begin : leftmost;
            const to = crossings[index]! < rightmost ? crossings[index]! : rightmost;
            if (from < to) {
              this.changeAt(places, from, 1 / CUTS);
              this.changeAt(places, to, -1 / CUTS);
            }
          }
        }
      }

      if (places.length > 0) {
        this.touch(places[0]!, y, places[places.length - 1]!, y + 1);
      }
      let cover = 0;
      for (let index = 0; index < places.length; index++) {
        const x = places[index]!;
        cover += change[x]!;
        change[x] = 0;
        const end = index + 1 < places.length ? places[index + 1]! : x;
        if (cover > NONE && x < rightmost && x < end) {
          paintSpan(y, x, end < rightmost ? end : rightmost, cover > ALL ? 1 : cover);
        }
      }
    }
  }

  /** From `x` on, `share` more of each pixel is covered, and of the one that it is in as much less as it is further on. */
  private changeAt(places: number[], x: number, share: number): void {
    const column = x | 0;
    const beyond = (x - column) * share;
    this.change[column]! += share - beyond;
    this.change[column + 1]! += beyond;
    keep(places, column);
    keep(places, column + 1);
  }
}

const NOWHERE: Room = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };

/** Put a place where it belongs among those before it, once. */
function keep(places: number[], place: number): void {
  let at = places.length;
  while (at > 0 && places[at - 1]! > place) {
    at--;
  }
  if (at === 0 || places[at - 1] !== place) {
    for (let index = places.length; index > at; index--) {
      places[index] = places[index - 1]!;
    }
    places[at] = place;
  }
}

/** All sides, the highest first. */
function sidesOf(polygons: readonly Polygon[]): Side[] {
  const sides: Side[] = [];
  for (const polygon of polygons) {
    let x0 = polygon[polygon.length - 2]!;
    let y0 = polygon[polygon.length - 1]!;
    for (let index = 0; index < polygon.length; index += 2) {
      const x1 = polygon[index]!;
      const y1 = polygon[index + 1]!;
      if (y0 < y1) {
        sides.push({ top: y0, bottom: y1, x: x0, slope: (x1 - x0) / (y1 - y0), turn: 1 });
      } else if (y1 < y0) {
        sides.push({ top: y1, bottom: y0, x: x1, slope: (x1 - x0) / (y1 - y0), turn: -1 });
      }
      x0 = x1;
      y0 = y1;
    }
  }
  return sides.sort((one, other) => one.top - other.top);
}

/** The path as a box of whole pixels, or undefined for one that is none. */
function boxOf(steps: readonly Step[]): Room | undefined {
  const corners = steps.filter(([name]) => name !== 'Z');
  // After closing it a path may go on from where it began.
  if (corners.length === 5 && corners[4]![0] === 'M') {
    corners.pop();
  }
  if (corners.length !== 4 || corners.some(([name], index) => name !== (index === 0 ? 'M' : 'L'))) {
    return undefined;
  }
  const xs = corners.map(([, x]) => Math.round(x!));
  const ys = corners.map(([, , y]) => Math.round(y!));
  const isWhole = corners.every(([, x, y], index) => Math.abs(x! - xs[index]!) < 1e-3 && Math.abs(y! - ys[index]!) < 1e-3);
  const isUpright = (xs[0] === xs[1] && ys[1] === ys[2] && xs[2] === xs[3] && ys[3] === ys[0])
    || (ys[0] === ys[1] && xs[1] === xs[2] && ys[2] === ys[3] && xs[3] === xs[0]);
  return isWhole && isUpright ? { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) } : undefined;
}

/** How far a picture is only moved, by whole pixels. Undefined where it is also changed. */
function shiftOf({ bitmap, from, to, matrix }: Picture): readonly [number, number] | undefined {
  const { pixels } = bitmap;
  const isSame = pixels !== undefined && pixels.width === bitmap.width && pixels.height === bitmap.height
    && from[2] === to[2] && from[3] === to[3] && matrix[0] === 1 && matrix[1] === 0 && matrix[2] === 0 && matrix[3] === 1;
  const shift = [to[0] - from[0] + matrix[4], to[1] - from[1] + matrix[5]] as const;
  return isSame && [...from, ...shift].every(Number.isInteger) ? shift : undefined;
}

/**
 * How much of each pixel something covers, from 0 to 1, made soft by `spread`: three times the mean of what is around a
 * pixel, which nobody can tell from the real thing. Only for the box where there is any of it.
 *
 * https://drafts.fxtf.org/filter-effects/#feGaussianBlurElement
 */
function softened(raster: Raster, spread: number): Room & { readonly covers: Float32Array } | undefined {
  const { data, width, height } = raster;
  const { left: x0, top: y0, right: x1, bottom: y1 } = raster.touched;
  if (x0 >= x1 || y0 >= y1) {
    return undefined;
  }
  // An odd number, so that a pixel is in the middle of those around it.
  const size = Math.floor(spread * 3 * Math.sqrt(2 * Math.PI) / 4 + 0.5) | 1;
  const room = size < 3 ? 0 : Math.ceil(size * 1.5);
  const [left, right] = [Math.max(0, x0 - room), Math.min(width, x1 + room)];
  const [top, bottom] = [Math.max(0, y0 - room), Math.min(height, y1 + room)];
  const [across, down] = [right - left, bottom - top];
  let covers = new Float32Array(across * down);
  for (let y = y0; y < y1; y++) {
    const line = (y - top) * across - left;
    for (let x = x0, at = (y * width + x0) * 4 + 3; x < x1; x++, at += 4) {
      covers[line + x] = data[at]! / 255;
    }
  }
  if (size < 3) {
    return { left, top, right, bottom, covers };
  }

  let next = new Float32Array(covers.length);
  const half = (size - 1) / 2;
  /** The mean along one line of `count` pixels, each `step` after the other: of each with those `half` before and after it. */
  const mean = (start: number, count: number, step: number) => {
    let sum = 0;
    for (let index = 0; index < half && index < count; index++) {
      sum += covers[start + index * step]!;
    }
    for (let index = 0, at = start; index < count; index++, at += step) {
      if (index + half < count) {
        sum += covers[at + half * step]!;
      }
      if (index > half) {
        sum -= covers[at - (half + 1) * step]!;
      }
      next[at] = sum / size;
    }
  };
  for (let time = 0; time < 3; time++) {
    for (let y = 0; y < down; y++) {
      mean(y * across, across, 1);
    }
    [covers, next] = [next, covers];
    for (let x = 0; x < across; x++) {
      mean(x, down, across);
    }
    [covers, next] = [next, covers];
  }
  return { left, top, right, bottom, covers };
}

// ---- Mixing two colours --------------------------------------------------------------------------

/** The pixel that comes of putting `cover` of the colour `over` on `under`. https://drafts.fxtf.org/compositing/ */
function mixed(mix: string, over: number, cover: number, under: number): number {
  const above = ((over >>> 24) / 255) * cover;
  const below = (under >>> 24) / 255;
  let ofAbove = 1;
  let ofBelow = 1 - above;
  let blend = '';
  switch (mix) {
    case 'source-over':
      break;
    case 'source-in':
      ofAbove = below;
      ofBelow = 0;
      break;
    case 'source-out':
      ofAbove = 1 - below;
      ofBelow = 0;
      break;
    case 'source-atop':
      ofAbove = below;
      break;
    case 'destination-over':
      ofAbove = 1 - below;
      ofBelow = 1;
      break;
    case 'destination-in':
      ofAbove = 0;
      ofBelow = above;
      break;
    case 'destination-out':
      ofAbove = 0;
      break;
    case 'destination-atop':
      ofAbove = 1 - below;
      ofBelow = above;
      break;
    case 'xor':
      ofAbove = 1 - below;
      break;
    case 'lighter':
      ofBelow = 1;
      break;
    case 'copy':
      ofBelow = 0;
      break;
    default:
      blend = mix;
  }

  const partAbove = above * ofAbove;
  const partBelow = below * ofBelow;
  const sum = partAbove + partBelow;
  if (sum <= 0) {
    return 0;
  }
  // `lighter` may come to more than there can be, of the alpha as of each colour.
  const alpha = sum > 1 ? 1 : sum;
  let pixel = Math.round(alpha * 255) << 24;
  for (let shift = 0; shift < 24; shift += 8) {
    const lower = under >>> shift & 0xff;
    let upper = over >>> shift & 0xff;
    if (blend !== '') {
      upper = (1 - below) * upper + below * blended(blend, upper / 255, lower / 255) * 255;
    }
    const part = (upper * partAbove + lower * partBelow) / alpha + 0.5;
    pixel |= (part > 255 ? 255 : part) << shift;
  }
  return pixel;
}

/** What two colours are together, where the mix looks at both. */
function blended(mix: string, over: number, under: number): number {
  switch (mix) {
    case 'multiply':
      return over * under;
    case 'screen':
      return over + under - over * under;
    case 'overlay':
      return under <= 0.5 ? 2 * over * under : 1 - 2 * (1 - over) * (1 - under);
    case 'darken':
      return Math.min(over, under);
    case 'lighten':
      return Math.max(over, under);
    default:
      return over;
  }
}
