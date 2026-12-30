/**
 * What was painted, as the text that our own element on Android draws from (`android/CanvasPicture.java`): a line for each
 * paint, its parts with `;` between them.
 *
 *     b;20;20;100;100;#ef476fff                            a box: x, y, width, height, colour
 *     s;<look>;<line>;nonzero;M 0 0 L 10 0                 a path
 *     w;<look>;<line>;10;20;;24;700;0;left;top;serif;Hi    words: x, y, most width, size, weight, italic, align, baseline, families, text
 *     i;<look>;1;b1;0;0;64;64;10;10;32;32                  a picture: smooth, its name, the part of it, and the box it goes in
 *     p;0;0;2;2;<base64>                                   pixels: x, y, width, height
 *     z;640;640                                            another size, and nothing on it
 *     e                                                    nothing on it
 *
 * `<look>` is `matrix;mix;alpha;style;shadow;clips`, and `<line>` is `width,cap,join,miter,dashOffset,dash…`, or empty for
 * what is filled.
 */
import { bytesToBase64 } from '../../lynx/web-platform/bytes';
import { hexWithAlpha } from '../../src/shared/colors';
import { isUnchanged, type Matrix } from './matrix';
import { isColor, type Font, type Line, type Paint, type Picture, type Shape, type Style, type Words } from './paint';
import { short, written } from './path';

export function lineOf(paint: Paint): string {
  switch (paint.kind) {
    case 'blank':
      return 'e';
    case 'box':
      return `b;${short(paint.x)};${short(paint.y)};${short(paint.width)};${short(paint.height)};${hexWithAlpha(paint.color)}`;
    case 'pixels':
      return `p;${paint.x};${paint.y};${paint.width};${paint.height};${bytesToBase64(new Uint8Array(paint.data.buffer, paint.data.byteOffset, paint.data.length))}`;
    case 'shape':
      return `s;${lookOf(paint)};${penOf(paint.line)};${paint.rule};${written(paint.steps)}`;
    case 'picture':
      return `i;${lookOf(paint)};${paint.isSmooth ? 1 : 0};${paint.bitmap.id};${[...paint.from, ...paint.to].map(short).join(';')}`;
    default:
      return `w;${lookOf(paint)};${penOf(paint.line)};${short(paint.x)};${short(paint.y)};${paint.maxWidth ?? ''};${fontOf(paint.font)};${paint.align};${paint.baseline};${encodeURIComponent(paint.font.families)};${encodeURIComponent(paint.text)}`;
  }
}

/** The line for a canvas of this size, with nothing on it. */
export function sizeLine(width: number, height: number): string {
  return `z;${width};${height}`;
}

/** The size, the weight, and 1 for italic. */
function fontOf({ size, weight, italic }: Font): string {
  return `${short(size)};${weight};${italic ? 1 : 0}`;
}

function lookOf({ matrix, mix, alpha, style, shadow, clips }: Shape | Words | Picture): string {
  return [
    isUnchanged(matrix) ? '' : numbersOf(matrix).join(' '),
    mix,
    short(alpha),
    styleOf(style),
    shadow === undefined ? '' : `${hexWithAlpha(shadow.color)},${short(shadow.blur)},${short(shadow.x)},${short(shadow.y)}`,
    clips.map(({ steps, rule }) => `${rule} ${written(steps)}`).join('|'),
  ].join(';');
}

/**
 * `#ef476fff`, or `linear,0,0,100,0,0,#ff0000ff,1,#0000ffff`: where it is, then each place in it with its colour. Or
 * `pattern,b1,1,0,1,1,0,0,1,0,0`: a picture's name, whether it goes on to the sides, up and down, and is smooth, and its matrix.
 */
function styleOf(style: Style): string {
  if (isColor(style)) {
    return hexWithAlpha(style);
  }
  if (style.kind === 'pattern') {
    const { bitmap, across, down, isSmooth, matrix } = style;
    return ['pattern', bitmap.id, ...[across, down, isSmooth].map(Number), ...numbersOf(matrix)].join();
  }
  // An angle needs more places than a pixel does.
  const places = style.kind === 'conic' ? numbersOf(style.places) : style.places.map(short);
  return [style.kind, ...places, ...style.stops.flatMap(([offset, color]) => [short(offset), hexWithAlpha(color)])].join();
}

function numbersOf(values: Matrix | readonly number[]): number[] {
  return values.map((value) => Math.round(value * 1e5) / 1e5);
}

function penOf(line: Line | undefined): string {
  return line === undefined ? '' : [short(line.width), line.cap, line.join, line.miter, short(line.dashOffset), ...line.dash.map(short)].join();
}
