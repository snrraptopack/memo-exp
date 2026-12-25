/**
 * What was painted, written as an `<svg>`: how the desktop shows a canvas. Its Lynx has no canvas, and takes no element of
 * ours.
 */
import { hexOf, type Rgba } from './colors';
import { isUnchanged, type Matrix } from './matrix';
import { isGradient, type Clip, type Gradient, type Paint, type Shape } from './paint';
import { short, written } from './path';
import type { Layer } from './sheet';

/** Whether an `<svg>` can say this. It only puts one thing over another. */
export function fitsSvg(paint: Paint): boolean {
  return paint.kind === 'box' || (paint.kind === 'shape' && paint.mix === 'source-over');
}

/** The text of each paint, as most stay from one drawing to the next. */
const texts = new WeakMap<Paint, string>();

/**
 * All of the drawing: the pixels there were before, if any, and what was painted over them. `shown` is what the last one
 * was made of, as an app that paints everything anew paints most of it as it was.
 */
export function svgOf(width: number, height: number, before: string | undefined, layers: readonly Layer[], shown: readonly Layer[] = []): string {
  const under = before === undefined ? '' : `<image href="${before}" x="0" y="0" width="${width}" height="${height}"/>`;
  const over = layers.map((layer, index) => {
    if (layer.kind !== 'grid') {
      return textOf(layer);
    }
    const then = shown[index];
    return layer.svg(then?.kind === 'grid' ? then : undefined);
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${under}${over}</svg>`;
}

function textOf(paint: Paint): string {
  const known = texts.get(paint);
  if (known !== undefined) {
    return known;
  }
  let text = '';
  if (paint.kind === 'box') {
    const { x, y, width, height, color } = paint;
    text = `<rect x="${short(x)}" y="${short(y)}" width="${short(width)}" height="${short(height)}" ${colored('fill', color, 1)}/>`;
  } else if (paint.kind === 'shape') {
    text = shapeText(paint);
  }
  texts.set(paint, text);
  return text;
}

/** Each gradient and each clip has a name of its own in the drawing. */
let lastName = 0;

function shapeText({ steps, rule, matrix, style, alpha, clips, line }: Shape): string {
  const name = isGradient(style) ? `g${++lastName}` : '';
  const defined = isGradient(style) ? gradientText(name, style) : '';
  const painted = (what: 'fill' | 'stroke') => (isGradient(style) ? `${what}="url(#${name})" ${what}-opacity="${short(alpha)}"` : colored(what, style, alpha));
  const look = line === undefined
    ? `${painted('fill')} fill-rule="${rule}"`
    : `fill="none" ${painted('stroke')} stroke-width="${short(line.width)}" stroke-linecap="${line.cap}" stroke-linejoin="${line.join}" stroke-miterlimit="${line.miter}"`
      + (line.dash.length === 0 ? '' : ` stroke-dasharray="${line.dash.map(short).join(' ')}" stroke-dashoffset="${short(line.dashOffset)}"`);
  const path = `<path d="${written(steps)}" ${look}${transformText(matrix)}/>`;
  return defined + clips.reduce((inside, clip) => clippedText(clip, inside), path);
}

function clippedText({ steps, rule }: Clip, inside: string): string {
  const name = `c${++lastName}`;
  return `<clipPath id="${name}"><path d="${written(steps)}" clip-rule="${rule}"/></clipPath><g clip-path="url(#${name})">${inside}</g>`;
}

function gradientText(name: string, { kind, places, stops }: Gradient): string {
  const colors = stops.map(([offset, color]) => `<stop offset="${short(offset)}" stop-color="${hexOf(color)}" stop-opacity="${short(color[3])}"/>`).join('');
  const p = places.map(short);
  // An SVG gradient is in the coordinates of what it paints, which is what a canvas's goes by too.
  return kind === 'linear'
    ? `<linearGradient id="${name}" gradientUnits="userSpaceOnUse" x1="${p[0]}" y1="${p[1]}" x2="${p[2]}" y2="${p[3]}">${colors}</linearGradient>`
    : `<radialGradient id="${name}" gradientUnits="userSpaceOnUse" fx="${p[0]}" fy="${p[1]}" fr="${p[2]}" cx="${p[3]}" cy="${p[4]}" r="${p[5]}">${colors}</radialGradient>`;
}

function colored(what: 'fill' | 'stroke', color: Rgba, alpha: number): string {
  const cover = color[3] * alpha;
  return `${what}="${hexOf(color)}"${cover === 1 ? '' : ` ${what}-opacity="${short(cover)}"`}`;
}

function transformText(matrix: Matrix): string {
  return isUnchanged(matrix) ? '' : ` transform="matrix(${matrix.map((value) => Math.round(value * 1e5) / 1e5).join(' ')})"`;
}
