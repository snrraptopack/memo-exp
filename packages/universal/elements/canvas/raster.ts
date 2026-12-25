/**
 * What was painted, as pixels made here in the page's own code.
 *
 * Android's canvas has its own pixels, and the desktop shows a canvas as an `<svg>`, which has none. So this is for
 * `toDataURL()` and `getImageData()` on the desktop, for what an `<svg>` cannot say, such as an eraser, and for a canvas
 * that is on no page.
 *
 * It draws no words: the page's code has no way to the letters of a font.
 */
import type { Rgba } from './colors';
import { placed, scaleOf, undoing, type Matrix } from './matrix';
import { filled, lined, type Polygon } from './outline';
import { isGradient, type Box, type Clip, type FillRule, type Gradient, type Paint, type Pixels, type Shape } from './paint';

/** Into how many lines a pixel is cut to tell how much of it is covered. */
const CUTS = 4;

/** How much of each pixel of a row a shape covers. */
type RowPainter = (y: number, from: number, to: number, covered: Float32Array) => void;

/** One side of a polygon, from its top to its bottom. */
interface Side {
  readonly top: number;
  readonly bottom: number;
  /** Where it is at its top, and how far it goes to the right with each pixel down. */
  readonly x: number;
  readonly slope: number;
  readonly turn: 1 | -1;
}

export class Raster {
  /** Red, green, blue and alpha of each pixel. */
  readonly data: Uint8ClampedArray;
  /** What each list of clips leaves, as a context goes on using the same one. */
  private readonly masks = new WeakMap<readonly Clip[], Float32Array>();

  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }

  paint(paint: Paint): void {
    switch (paint.kind) {
      case 'blank':
        this.data.fill(0);
        break;
      case 'box':
        this.box(paint);
        break;
      case 'pixels':
        this.put(paint);
        break;
      case 'shape':
        this.shape(paint);
        break;
      default:
        // Words (above).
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
    this.eachRow(x, y, width, height, (here, there, length) => this.data.set(data.subarray(there, there + length), here));
  }

  /** The rows of a part that are on the canvas: where each begins in the canvas's bytes and in the part's, and how many there are. */
  private eachRow(left: number, top: number, width: number, height: number, row: (here: number, there: number, length: number) => void): void {
    const [from, to] = [Math.max(0, left), Math.min(this.width, left + width)];
    for (let y = Math.max(0, top); y < Math.min(this.height, top + height) && from < to; y++) {
      row((y * this.width + from) * 4, ((y - top) * width + from - left) * 4, (to - from) * 4);
    }
  }

  private box({ x, y, width, height, color }: Box): void {
    const [right, bottom] = [Math.min(this.width, x + width), Math.min(this.height, y + height)];
    const [left, top] = [Math.max(0, x), Math.max(0, y)];
    const covered = new Float32Array(this.width);
    for (let column = Math.floor(left); column < right; column++) {
      covered[column] = Math.min(column + 1, right) - Math.max(column, left);
    }
    const isWhole = [left, top, right, bottom].every(Number.isInteger) && color[3] === 1;
    for (let row = Math.floor(top); row < bottom; row++) {
      if (isWhole) {
        for (let at = (row * this.width + left) * 4; at < (row * this.width + right) * 4; at += 4) {
          this.data[at] = color[0];
          this.data[at + 1] = color[1];
          this.data[at + 2] = color[2];
          this.data[at + 3] = 255;
        }
        continue;
      }
      const part = Math.min(row + 1, bottom) - Math.max(row, top);
      for (let column = Math.floor(left); column < right; column++) {
        this.blend((row * this.width + column) * 4, color, covered[column]! * part, 'source-over');
      }
    }
  }

  private shape({ steps, rule, matrix, style, alpha, mix, clips, line }: Shape): void {
    const scale = scaleOf(matrix);
    const polygons = line === undefined ? filled(steps, matrix, scale) : lined(steps, line, matrix, scale);
    const colorAt = isGradient(style) ? gradientIn(style, matrix) : () => style;
    const mask = clips.length === 0 ? undefined : this.maskOf(clips);
    const paintRow: RowPainter = (y, from, to, covered) => {
      for (let x = from; x < to; x++) {
        const cover = covered[x]! * alpha * (mask?.[y * this.width + x] ?? 1);
        if (cover > 0) {
          this.blend((y * this.width + x) * 4, colorAt(x + 0.5, y + 0.5), cover, mix);
        }
      }
    };
    this.cover(polygons, line === undefined ? rule : 'nonzero', paintRow);
  }

  private maskOf(clips: readonly Clip[]): Float32Array {
    const known = this.masks.get(clips);
    if (known !== undefined) {
      return known;
    }
    let mask = new Float32Array(this.width * this.height).fill(1);
    for (const { steps, rule } of clips) {
      const next = new Float32Array(mask.length);
      this.cover(filled(steps, [1, 0, 0, 1, 0, 0], 1), rule, (y, from, to, covered) => {
        for (let x = from; x < to; x++) {
          next[y * this.width + x] = mask[y * this.width + x]! * covered[x]!;
        }
      });
      mask = next;
    }
    this.masks.set(clips, mask);
    return mask;
  }

  /** Go through the rows that `polygons` cover, telling `paintRow` how much of each pixel they do. */
  private cover(polygons: readonly Polygon[], rule: FillRule, paintRow: RowPainter): void {
    const sides = polygons.flatMap(sidesOf).sort((one, other) => one.top - other.top);
    if (sides.length === 0) {
      return;
    }
    const first = Math.max(0, Math.floor(sides[0]!.top));
    const last = Math.min(this.height, Math.ceil(sides.reduce((most, { bottom }) => Math.max(most, bottom), 0)));
    const covered = new Float32Array(this.width + 1);
    let next = 0;
    let active: Side[] = [];

    for (let y = first; y < last; y++) {
      while (next < sides.length && sides[next]!.top < y + 1) {
        active.push(sides[next++]!);
      }
      active = active.filter(({ bottom }) => bottom > y);
      let [from, to] = [this.width, 0];

      for (let cut = 0; cut < CUTS; cut++) {
        const level = y + (cut + 0.5) / CUTS;
        const crossed = active
          .filter(({ top, bottom }) => top <= level && level < bottom)
          .map(({ top, x, slope, turn }) => ({ x: x + (level - top) * slope, turn }))
          .sort((one, other) => one.x - other.x);
        let turns = 0;
        for (let index = 0; index + 1 < crossed.length; index++) {
          turns += crossed[index]!.turn;
          if (rule === 'evenodd' ? turns % 2 === 0 : turns === 0) {
            continue;
          }
          const [left, right] = [Math.max(0, crossed[index]!.x), Math.min(this.width, crossed[index + 1]!.x)];
          if (left < right) {
            from = Math.min(from, Math.floor(left));
            to = Math.max(to, Math.ceil(right));
            for (let x = Math.floor(left); x < right; x++) {
              covered[x]! += (Math.min(x + 1, right) - Math.max(x, left)) / CUTS;
            }
          }
        }
      }
      if (from < to) {
        paintRow(y, from, to, covered);
        covered.fill(0, from, to);
      }
    }
  }

  /** Put `cover` of a colour on the pixel whose bytes begin at `at`. https://drafts.fxtf.org/compositing/ */
  private blend(at: number, color: Rgba, cover: number, mix: string): void {
    const { data } = this;
    const above = color[3] * cover;
    const below = data[at + 3]! / 255;
    if (mix === 'source-over' && above >= 0.9999) {
      data[at] = color[0];
      data[at + 1] = color[1];
      data[at + 2] = color[2];
      data[at + 3] = 255;
      return;
    }

    const [ofAbove, ofBelow] = sharesOf(mix, above, below);
    const whole = Math.min(1, above * ofAbove + below * ofBelow);
    for (let channel = 0; channel < 3; channel++) {
      const under = data[at + channel]!;
      const over = mixed(mix, color[channel]!, under, below);
      data[at + channel] = whole === 0 ? 0 : (over * above * ofAbove + under * below * ofBelow) / whole;
    }
    data[at + 3] = whole * 255;
  }
}

/** How much of what is painted and of what is there stays, for each of the mixes. */
function sharesOf(mix: string, above: number, below: number): readonly [number, number] {
  switch (mix) {
    case 'source-in':
      return [below, 0];
    case 'source-out':
      return [1 - below, 0];
    case 'source-atop':
      return [below, 1 - above];
    case 'destination-over':
      return [1 - below, 1];
    case 'destination-in':
      return [0, above];
    case 'destination-out':
      return [0, 1 - above];
    case 'destination-atop':
      return [1 - below, above];
    case 'xor':
      return [1 - below, 1 - above];
    case 'lighter':
      return [1, 1];
    case 'copy':
      return [1, 0];
    default:
      return [1, 1 - above];
  }
}

/** A colour's part as the mixes that look at what is under it have it. */
function mixed(mix: string, over: number, under: number, below: number): number {
  const both = blended(mix, over / 255, under / 255);
  return both === undefined ? over : (1 - below) * over + below * both * 255;
}

function blended(mix: string, over: number, under: number): number | undefined {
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
      return undefined;
  }
}

function sidesOf(polygon: Polygon): Side[] {
  const sides: Side[] = [];
  for (let index = 0; index < polygon.length; index += 2) {
    const next = (index + 2) % polygon.length;
    const [x0, y0, x1, y1] = [polygon[index]!, polygon[index + 1]!, polygon[next]!, polygon[next + 1]!];
    if (y0 !== y1) {
      const isDown = y1 > y0;
      const [top, bottom] = isDown ? [y0, y1] : [y1, y0];
      sides.push({ top, bottom, x: isDown ? x0 : x1, slope: (x1 - x0) / (y1 - y0), turn: isDown ? 1 : -1 });
    }
  }
  return sides;
}

/** The colour of a gradient at each point of the canvas. */
function gradientIn(gradient: Gradient, matrix: Matrix): (x: number, y: number) => Rgba {
  const back = undoing(matrix)!;
  const { stops, places } = gradient;
  const nothing: Rgba = [0, 0, 0, 0];
  if (stops.length === 0) {
    return () => nothing;
  }

  if (gradient.kind === 'linear') {
    const [x0, y0, x1, y1] = places as [number, number, number, number];
    const [dx, dy] = [x1 - x0, y1 - y0];
    const length = dx * dx + dy * dy;
    return (canvasX, canvasY) => {
      const [x, y] = placed(back, canvasX, canvasY);
      return length === 0 ? nothing : colorAt(stops, ((x - x0) * dx + (y - y0) * dy) / length);
    };
  }

  const [x0, y0, r0, x1, y1, r1] = places as [number, number, number, number, number, number];
  const [dx, dy, dr] = [x1 - x0, y1 - y0, r1 - r0];
  const a = dx * dx + dy * dy - dr * dr;
  return (canvasX, canvasY) => {
    // The largest of the circles through this point, from the first to the second and beyond.
    const [x, y] = placed(back, canvasX, canvasY);
    const [px, py] = [x - x0, y - y0];
    const b = px * dx + py * dy + r0 * dr;
    const c = px * px + py * py - r0 * r0;
    const root = b * b - a * c;
    const found = Math.abs(a) < 1e-9 ? [c / (2 * b)] : [(b + Math.sqrt(root)) / a, (b - Math.sqrt(root)) / a].sort((one, other) => other - one);
    const place = found.find((t) => r0 + t * dr >= 0);
    return place === undefined ? nothing : colorAt(stops, place);
  };
}

function colorAt(stops: Gradient['stops'], place: number): Rgba {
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
