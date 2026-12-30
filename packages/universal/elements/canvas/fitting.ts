/**
 * What an `<svg>` has no word for, as something that it has, so that only this one thing is another and all of the canvas
 * around it stays as it was painted (`as-svg.ts`).
 *
 * It is for what is shown only. What an app reads is made of the paints themselves (`raster.ts`).
 */
import { pixelRatio } from '../../lynx/platform';
import { boxAround, boxAt, coveredBy, drawnOf, tilesOf } from './as-svg';
import { combined, placed, scaleOf, undoing, UNCHANGED, type Matrix } from './matrix';
import { ERASING, isColor, type Bitmap, type Gradient, type Paint, type Pattern, type Picture, type Pixels, type Shape } from './paint';
import type { Step } from './path';
import { colorAt, gradientColors, wholeOf } from './row-colors';
import { Still } from './still';

/** What each paint became, as most stay from one drawing to the next. */
const known = new WeakMap<Paint, readonly Paint[]>();

/** `paint` as what an `<svg>` can say, on a canvas of this size. Nearly always itself. */
export function fittingOf(paint: Paint, width: number, height: number): readonly Paint[] {
  if (paint.kind === 'box' || (paint.kind === 'shape' && isColor(paint.style))) {
    return [paint];
  }
  let fitting = known.get(paint);
  if (fitting === undefined) {
    fitting = made(paint, width, height);
    known.set(paint, fitting);
  }
  return fitting;
}

function made(paint: Paint, width: number, height: number): readonly Paint[] {
  if (paint.kind === 'pixels') {
    return pixelsAsPicture(paint);
  }
  if (paint.kind === 'picture') {
    return [withHardEdges(paint)];
  }
  if (paint.kind !== 'shape' || isColor(paint.style)) {
    return [paint];
  }
  const { style } = paint;
  if (style.kind === 'pattern') {
    return [{ ...paint, style: withLargerTiles(paint, hardPattern(style, paint.matrix)) }];
  }
  return style.kind === 'conic' ? aroundPoint(paint, style, width, height) : [paint];
}

// ---- Pixels --------------------------------------------------------------------------------------

/** Whether something may be seen through some pixels, or through the hole that they are put in. */
const seenThrough = new WeakMap<Pixels, boolean>();

export function isSeenThrough(pixels: Pixels): boolean {
  let isSo = seenThrough.get(pixels);
  if (isSo === undefined) {
    const { data } = pixels;
    let at = 3;
    while (at < data.length && data[at] === 255) {
      at += 4;
    }
    isSo = at < data.length;
    seenThrough.set(pixels, isSo);
  }
  return isSo;
}

/** `putImageData()` puts its pixels in place of what is there, also where they are transparent. */
function pixelsAsPicture(pixels: Pixels): readonly Paint[] {
  const { x, y, width, height, data } = pixels;
  if (width === 0 || height === 0) {
    return [];
  }
  const look = { matrix: UNCHANGED, style: [0, 0, 0, 1], alpha: 1, clips: [] } as const;
  const whole = [0, 0, width, height] as const;
  const picture: Paint = { kind: 'picture', bitmap: Still.ofPixels(width, height, data), from: whole, to: [x, y, width, height], isSmooth: true, mix: 'source-over', ...look };
  // Where nothing shines through, there is no need to take away what is under it, which costs a mask over all there is.
  return isSeenThrough(pixels) ? [{ kind: 'shape', steps: boxAt(x, y, width, height), rule: 'nonzero', mix: ERASING, ...look }, picture] : [picture];
}

// ---- Mixes ---------------------------------------------------------------------------------------

/** The mixes that leave everything as it is beside the thing that is painted. */
const BOUNDED_MIXES = new Set(['multiply', 'screen', 'overlay', 'darken', 'lighten', 'lighter', 'xor', 'source-atop', ERASING]);

/**
 * The part of the canvas that a paint may change, `x, y, width, height` in whole pixels, for a mix that an `<svg>` cannot
 * say. Undefined where that may be all of it.
 */
export function partChangedBy(paint: Paint, canvasWidth: number, canvasHeight: number): readonly [number, number, number, number] | undefined {
  if ((paint.kind !== 'shape' && paint.kind !== 'picture') || !BOUNDED_MIXES.has(paint.mix)) {
    return undefined;
  }
  const steps = paint.kind === 'shape' ? coveredBy(paint) : boxAt(...paint.to);
  let [left, top, right, bottom] = boxAround(steps, paint.matrix);
  if (paint.shadow !== undefined) {
    const { x, y, blur } = paint.shadow;
    const reach = blur * 1.5;
    [left, top, right, bottom] = [Math.min(left, left + x - reach), Math.min(top, top + y - reach), Math.max(right, right + x + reach), Math.max(bottom, bottom + y + reach)];
  }
  // One more around it, for its soft edge.
  const [x, y] = [Math.max(0, Math.floor(left) - 1), Math.max(0, Math.floor(top) - 1)];
  return [x, y, Math.max(0, Math.min(canvasWidth, Math.ceil(right) + 1) - x), Math.max(0, Math.min(canvasHeight, Math.ceil(bottom) + 1) - y)];
}

// ---- Hard edges ----------------------------------------------------------------------------------

/** The most pixels that a picture made larger may have. */
const MOST_PIXELS = 4_000_000;

/** With `imageSmoothingEnabled = false` each pixel of a picture is a square. Lynx only makes them run into each other. */
function withHardEdges(picture: Picture): Picture {
  const { bitmap, from, to, matrix, isSmooth } = picture;
  const scale = Math.sqrt((to[2] * to[3]) / (from[2] * from[3])) * scaleOf(matrix);
  const large = isSmooth ? undefined : enlarged(bitmap, scale);
  if (large === undefined) {
    return picture;
  }
  const [x, y] = [large.width / bitmap.width, large.height / bitmap.height];
  return { ...picture, bitmap: large, from: [from[0] * x, from[1] * y, from[2] * x, from[3] * y], isSmooth: true };
}

function hardPattern(pattern: Pattern, matrix: Matrix): Pattern {
  const { bitmap, matrix: own, isSmooth } = pattern;
  const large = isSmooth ? undefined : enlarged(bitmap, scaleOf(combined(matrix, own)));
  return large === undefined ? pattern : {
    ...pattern, bitmap: large, matrix: combined(own, [bitmap.width / large.width, 0, 0, bitmap.height / large.height, 0, 0]), isSmooth: true,
  };
}

/** Each picture with its pixels as squares, by how many times larger they are. */
const largerOnes = new WeakMap<Bitmap, Map<number, Still>>();

/** A picture whose pixels are squares, about as large as they will be shown. Undefined where it can be drawn as it is. */
function enlarged(bitmap: Bitmap, scale: number): Bitmap | undefined {
  const { pixels } = bitmap;
  if (scale * pixelRatio() <= 1 || pixels === undefined || (bitmap instanceof Still && bitmap.isSharp)) {
    return undefined;
  }
  const { width, height, data } = pixels;
  const wanted = Math.ceil(scale * (bitmap.width / width) * pixelRatio());
  const times = Math.min(wanted, Math.floor(Math.sqrt(MOST_PIXELS / (width * height))));
  if (times < 2) {
    return undefined;
  }
  let sizes = largerOnes.get(bitmap);
  if (sizes === undefined) {
    sizes = new Map();
    largerOnes.set(bitmap, sizes);
  }
  let large = sizes.get(times);
  if (large === undefined) {
    const from = wholeOf(data);
    const across = width * times;
    const bytes = new Uint8ClampedArray(across * height * times * 4);
    const to = wholeOf(bytes);
    for (let y = 0; y < height; y++) {
      const start = y * times * across;
      for (let x = 0; x < width; x++) {
        to.fill(from[y * width + x]!, start + x * times, start + (x + 1) * times);
      }
      // The rows below it are the same.
      for (let row = 1; row < times; row++) {
        to.copyWithin(start + row * across, start, start + across);
      }
    }
    large = Still.ofPixels(across, height * times, bytes);
    sizes.set(times, large);
  }
  return large;
}

// ---- Patterns ------------------------------------------------------------------------------------

/** How many tiles a larger one has along each side. */
const TILES = 8;

/** A pattern of so many tiles that each would cost something becomes one of large tiles, made of those. */
function withLargerTiles(shape: Shape, pattern: Pattern): Pattern {
  const steps = coveredBy(shape);
  let larger = pattern;
  while (tilesOf(steps, larger) === undefined) {
    const { bitmap, across, down } = larger;
    const [width, height] = [bitmap.width * (across ? TILES : 1), bitmap.height * (down ? TILES : 1)];
    const tiles: Paint = {
      kind: 'shape', steps: boxAt(0, 0, width, height), rule: 'nonzero', matrix: UNCHANGED, alpha: 1, mix: 'source-over', clips: [],
      style: { ...larger, matrix: UNCHANGED },
    };
    larger = { ...larger, bitmap: stillOf(width, height, [tiles]) };
  }
  return larger;
}

function stillOf(width: number, height: number, paints: readonly Paint[]): Still {
  return Still.ofPaints(width, height, paints, { paints }, (id) => drawnOf(id, width, height, paints));
}

// ---- Colours around a point ----------------------------------------------------------------------

/** Into how many pieces a turn is cut, each of one colour. */
const PIECES = 360;

/** `createConicGradient()`: pieces that meet in the point, or pixels where something shines through them. */
function aroundPoint(shape: Shape, gradient: Gradient, canvasWidth: number, canvasHeight: number): readonly Paint[] {
  const { matrix } = shape;
  const [x0, y0, x1, y1] = boxAround(coveredBy(shape), matrix);
  const [left, top] = [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0))];
  const [width, height] = [Math.min(canvasWidth, Math.ceil(x1)) - left, Math.min(canvasHeight, Math.ceil(y1)) - top];
  const back = undoing(matrix);
  if (!(width > 0 && height > 0) || back === undefined || gradient.stops.length === 0) {
    return [];
  }
  // The colours of the box around it, within the shape itself.
  const moved = combined([1, 0, 0, 1, -left, -top], matrix);
  const isOpaque = gradient.stops.every(([, color]) => color[3] === 1);
  const bitmap = isOpaque ? stillOf(width, height, piecesOf(gradient, moved, width, height)) : colorsOf(gradient, moved, width, height);
  return [{ ...shape, style: { kind: 'pattern', bitmap, across: false, down: false, matrix: combined(back, [1, 0, 0, 1, left, top]), isSmooth: true } }];
}

function piecesOf({ places, stops }: Gradient, matrix: Matrix, width: number, height: number): readonly Paint[] {
  const [start, x, y] = places as [number, number, number];
  // As far as the furthest corner of the box, and beyond it.
  const back = undoing(matrix)!;
  const far = Math.max(...[[0, 0], [width, 0], [0, height], [width, height]].map(([cornerX, cornerY]) => {
    const [ownX, ownY] = placed(back, cornerX!, cornerY!);
    return Math.hypot(ownX - x, ownY - y);
  })) * 1.1 + 1;
  const at = (place: number): readonly [number, number] => {
    const angle = start + place * 2 * Math.PI;
    return [x + far * Math.cos(angle), y + far * Math.sin(angle)];
  };
  // Where one colour stops being and another begins, there is an edge too.
  const edges = [...new Set([...Array.from({ length: PIECES + 1 }, (_, index) => index / PIECES), ...stops.map(([offset]) => offset)])].sort((one, other) => one - other);
  const piece = (from: number, to: number, place: number): Paint => {
    const steps: Step[] = [['M', x, y], ['L', ...at(from)], ['L', ...at(to)], ['Z']];
    return { kind: 'shape', steps, rule: 'nonzero', matrix, style: colorAt(stops, place), alpha: 1, mix: 'source-over', clips: [] };
  };
  // Each goes on under the next one, or what is behind would show between the two. So the first is also under the last.
  const under = 0.5 / PIECES;
  const pieces = [piece(1 - under, 1 + under, 1 / (2 * PIECES))];
  for (let index = 0; index + 1 < edges.length; index++) {
    const [from, to] = [edges[index]!, edges[index + 1]!];
    pieces.push(piece(from, index + 2 < edges.length ? to + under : to, (from + to) / 2));
  }
  return pieces;
}

function colorsOf(gradient: Gradient, matrix: Matrix, width: number, height: number): Still {
  const data = new Uint8ClampedArray(width * height * 4);
  const [whole, row] = [wholeOf(data), new Int32Array(width)];
  const colors = gradientColors(gradient, matrix);
  for (let y = 0; y < height; y++) {
    colors(y, 0, width, row);
    whole.set(row, y * width);
  }
  return Still.ofPixels(width, height, data);
}
