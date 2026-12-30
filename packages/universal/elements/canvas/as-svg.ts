/**
 * What was painted, written as an `<svg>`: how the desktop shows a canvas. Its Lynx has no canvas, and takes no element of
 * ours.
 *
 * What Lynx's svg does not do, found by trying it (Lynxtron 0.0.34), and what is written instead:
 *
 * - Giving a clip or a mask to a group once: `../svg/limits.ts`.
 * - `x` and `y` of an `<image>`, and another size than its file has: a transform.
 * - A picture in a `<pattern>`: the picture in each place, within a clip.
 * - The even-odd rule in a clip: a mask, which goes by the rule of the path in it. What erases is in a mask itself, which
 *   can have no other in it, and becomes pixels then.
 * - Something that erases: a mask over all there is so far.
 * - Words, colours around a point, hard edges between the pixels of a picture: `fitting.ts` makes something else of them.
 * - Mixes that look at the colour below, such as `multiply`: nothing. The part they are painted on becomes pixels (`sheet.ts`).
 */
import { clippedBy, hasMask, maskedBy, maskOverMasks } from '../svg/limits';
import { hexOf, type Rgba } from '../../src/shared/colors';
import { isUnchanged, placed, scaleOf, undoing, UNCHANGED, type Matrix } from './matrix';
import { lined } from './outline';
import { ERASING, isColor, type Bitmap, type Clip, type Gradient, type Paint, type Pattern, type Picture, type Shadow, type Shape } from './paint';
import { short, written, type Step } from './path';
import type { Layer } from './sheet';

/** A pattern that needs more tiles than this is given larger ones first (`fitting.ts`). */
const MOST_TILES = 400;

/** What goes under everything there is. */
const BEHIND = 'destination-over';

/** The mixes that an `<svg>` can say. */
const MIXES = new Set(['source-over', BEHIND, ERASING]);

/** Whether an `<svg>` can put this on what is there. */
export function canMix(paint: Paint): boolean {
  if (paint.kind !== 'shape' && paint.kind !== 'picture') {
    return true;
  }
  return paint.mix === ERASING ? paint.shadow === undefined && !needsMask(paint) : MIXES.has(paint.mix);
}

/** Whether something is written with a mask of its own. */
function needsMask(paint: Shape | Picture): boolean {
  const isOddPattern = paint.kind === 'shape' && paint.rule === 'evenodd' && !isColor(paint.style) && paint.style.kind === 'pattern';
  return isOddPattern || paint.clips.some(({ rule }) => rule === 'evenodd');
}

/** A part of an `<svg>`, and the pictures it takes from the drawing that it is put in. */
export interface Drawn {
  readonly svg: string;
  readonly uses: readonly Bitmap[];
}

/**
 * All that was painted, as things that an `<svg>` can say. `name` is for what needs one of its own in the whole drawing.
 * `shown` is what the last drawing was made of, as an app that paints everything anew paints most of it as it was.
 */
export function drawnOf(name: string, width: number, height: number, layers: readonly Layer[], shown: readonly Layer[] = []): Drawn {
  let texts: string[] = [];
  /** What was erased since something was painted last. */
  let holes: string[] = [];
  let lastMask = 0;
  const makeHoles = () => {
    if (holes.length > 0) {
      texts = [maskedText(`${name}h${++lastMask}`, width, height, `<path d="M0 0H${width}V${height}H0Z" fill="#fff"/>${holes.join('')}`, texts.join(''))];
      holes = [];
    }
  };

  layers.forEach((layer, index) => {
    if (layer.kind === 'grid') {
      makeHoles();
      const then = shown[index];
      texts.push(layer.svg(then?.kind === 'grid' ? then : undefined));
      return;
    }
    const mix = mixOf(layer);
    if (mix === ERASING) {
      if (texts.length > 0) {
        holes.push(textOf(layer, width, height));
      }
      return;
    }
    makeHoles();
    if (mix === BEHIND) {
      texts.unshift(textOf(layer, width, height));
    } else {
      texts.push(textOf(layer, width, height));
    }
  });
  makeHoles();
  return { svg: texts.join(''), uses: [...new Set(layers.flatMap((layer) => (layer.kind === 'grid' ? [] : usedBy(layer))))] };
}

function mixOf(paint: Paint): string {
  return paint.kind === 'shape' || paint.kind === 'picture' ? paint.mix : 'source-over';
}

/** The drawing as Lynx takes it. `roomX` and `roomY` are how large it is with what it needs beside it (`offscreen.ts`). */
export function svgOf(width: number, height: number, { svg, uses }: Drawn, roomX = width, roomY = height): string {
  // Each picture is in it once, however often it is drawn. One made of others comes after those.
  const pictures = new Map<string, string>();
  const add = (bitmap: Bitmap) => {
    if (!pictures.has(bitmap.id)) {
      bitmap.uses.forEach(add);
      pictures.set(bitmap.id, `<g id="${bitmap.id}">${bitmap.svg}</g>`);
    }
  };
  uses.forEach(add);
  const defined = pictures.size === 0 ? '' : `<defs>${[...pictures.values()].join('')}</defs>`;
  const inside = roomX === width && roomY === height ? svg : withinText('room', width, height, svg);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${roomX} ${roomY}" preserveAspectRatio="none">${defined}${inside}</svg>`;
}

/**
 * A picture's file, `width` by `height` large. `across` and `down` are how many pixels it has: Lynx makes an `<image>` of
 * another size larger or smaller twice, so it always gets its own size, and a transform.
 */
export function imageText(address: string, across: number, down: number, width = across, height = down): string {
  return `<image href="${address}" width="${across}" height="${down}"${transformText([width / across, 0, 0, height / down, 0, 0])}/>`;
}

/** Only what is on the canvas, of something that may go beyond it. */
export function withinText(name: string, width: number, height: number, inside: string): string {
  return `<clipPath id="${name}"><path d="M0 0H${width}V${height}H0Z"/></clipPath>${clippedBy(`url(#${name})`, inside)}`;
}

/** Whether some of the layers may go beyond a canvas of this size, where nothing is seen of them. */
export function goesBeyond(layers: readonly Layer[], width: number, height: number): boolean {
  const isBeyond = (steps: readonly Step[], matrix: Matrix, more = 0): boolean => {
    const [left, top, right, bottom] = boxAround(steps, matrix);
    return left - more < 0 || top - more < 0 || right + more > width || bottom + more > height;
  };
  return layers.some((layer) => {
    if (layer.kind === 'grid') {
      return layer.boxes.some((box) => isBeyond(boxAt(box.x, box.y, box.width, box.height), UNCHANGED));
    }
    if (layer.kind === 'blank' || layer.kind === 'words') {
      // Android's own words (`android-lines.ts`): here they are shapes already.
      return false;
    }
    if (layer.kind === 'shape' || layer.kind === 'picture') {
      const { matrix, shadow } = layer;
      if (shadow !== undefined) {
        return true;
      }
      const line = layer.kind === 'shape' ? layer.line : undefined;
      // As far as the longest corner of a line may reach.
      const reach = line === undefined ? 0 : (line.width / 2) * scaleOf(matrix) * (line.join === 'miter' ? Math.max(line.miter, 2) : 2);
      return isBeyond(layer.kind === 'shape' ? layer.steps : boxAt(...layer.to), matrix, reach);
    }
    return isBeyond(boxAt(layer.x, layer.y, layer.width, layer.height), UNCHANGED);
  });
}

export function usedBy(paint: Paint): readonly Bitmap[] {
  if (paint.kind === 'picture') {
    return [paint.bitmap];
  }
  return paint.kind === 'shape' && !isColor(paint.style) && paint.style.kind === 'pattern' ? [paint.style.bitmap] : [];
}

/** How often Lynx draws the thing itself, or the picture in it: in each place of a pattern, and again for its shadow. */
export function timesOf(paint: Paint): number {
  if (paint.kind !== 'picture' && paint.kind !== 'shape') {
    return 1;
  }
  const times = paint.shadow === undefined ? 1 : 2;
  if (paint.kind === 'picture' || isColor(paint.style) || paint.style.kind !== 'pattern') {
    return times;
  }
  return times * (tilesOf(coveredBy(paint), paint.style)?.length ?? MOST_TILES);
}

// ---- One paint -----------------------------------------------------------------------------------

/** The text of each paint, as most stay from one drawing to the next. */
const texts = new WeakMap<Paint, string>();

function textOf(paint: Paint, width: number, height: number): string {
  const known = texts.get(paint);
  if (known !== undefined) {
    return known;
  }
  let text = '';
  if (paint.kind === 'box') {
    text = `<rect x="${short(paint.x)}" y="${short(paint.y)}" width="${short(paint.width)}" height="${short(paint.height)}" ${colored('fill', paint.color, 1)}/>`;
  } else if (paint.kind === 'shape' || paint.kind === 'picture') {
    // Of what erases only the shape counts, and a mask leaves out what is black.
    const isErasing = paint.mix === ERASING;
    const isPlain = paint.kind === 'shape' && (isColor(paint.style) || paint.style.kind !== 'pattern');
    const { defined, svg } = paint.kind === 'picture' ? pictureText(paint) : shapeText(isErasing && isPlain ? blackened(paint) : paint, width, height);
    const look = isErasing && !isPlain ? recoloredText(BLACK, 0, width, height, svg) : svg;
    const shadow = paint.shadow === undefined ? '' : shadowText(paint.shadow, svg, width, height);
    text = defined + paint.clips.reduce((inside, clip) => clippedText(clip, width, height, inside), shadow + look);
  }
  texts.set(paint, text);
  return text;
}

const BLACK: Rgba = [0, 0, 0, 1];

/** The shape in black, as strong as each of its colours is. */
function blackened(shape: Shape): Shape {
  const { style } = shape;
  if (isColor(style)) {
    return { ...shape, style: [0, 0, 0, style[3]] };
  }
  return style.kind === 'pattern' ? shape : { ...shape, style: { ...style, stops: style.stops.map(([offset, color]) => [offset, [0, 0, 0, color[3]]] as const) } };
}

/** Each gradient, clip and shadow has a name of its own in the drawing. */
let lastName = 0;

/** What has to stand before the thing itself, and that. */
interface Text {
  readonly defined: string;
  readonly svg: string;
}

function shapeText(shape: Shape, width: number, height: number): Text {
  const { steps, rule, matrix, style, alpha, line } = shape;
  if (!isColor(style) && style.kind === 'pattern') {
    return patternText(shape, style, width, height);
  }
  const name = isColor(style) ? '' : `g${++lastName}`;
  const painted = (what: 'fill' | 'stroke') => (isColor(style) ? colored(what, style, alpha) : `${what}="url(#${name})" ${what}-opacity="${short(alpha)}"`);
  const look = line === undefined
    ? `${painted('fill')} fill-rule="${rule}"`
    : `fill="none" ${painted('stroke')} stroke-width="${short(line.width)}" stroke-linecap="${line.cap}" stroke-linejoin="${line.join}" stroke-miterlimit="${line.miter}"`
      + (line.dash.length === 0 ? '' : ` stroke-dasharray="${line.dash.map(short).join(' ')}" stroke-dashoffset="${short(line.dashOffset)}"`);
  return {
    defined: isColor(style) ? '' : gradientText(name, style),
    svg: `<path d="${writtenOnce(steps)}" ${look}${transformText(matrix)}/>`,
  };
}

/** Paths as text, as the same words painted again have the same steps (`words.ts`). */
const paths = new WeakMap<readonly Step[], string>();

function writtenOnce(steps: readonly Step[]): string {
  let text = paths.get(steps);
  if (text === undefined) {
    text = written(steps);
    paths.set(steps, text);
  }
  return text;
}

function pictureText({ bitmap, from: [left, top, width, height], to: [x, y, across, down], matrix, alpha }: Picture): Text {
  const [scaleX, scaleY] = [across / width, down / height];
  const drawn = `<use href="#${bitmap.id}"${transformText([scaleX, 0, 0, scaleY, x - left * scaleX, y - top * scaleY])}/>`;
  if (left === 0 && top === 0 && width === bitmap.width && height === bitmap.height) {
    return { defined: '', svg: `<g${transformText(matrix)}${opacityText(alpha)}>${drawn}</g>` };
  }
  const name = `c${++lastName}`;
  return {
    defined: `<clipPath id="${name}"><path d="${written(boxAt(x, y, across, down))}"/></clipPath>`,
    svg: `<g${transformText(matrix)}${opacityText(alpha)}>${clippedBy(`url(#${name})`, drawn)}</g>`,
  };
}

export function boxAt(x: number, y: number, width: number, height: number): Step[] {
  return [['M', x, y], ['L', x + width, y], ['L', x + width, y + height], ['L', x, y + height], ['Z']];
}

/** The path that a shape fills, which for a line is the one around it. */
export function coveredBy({ steps, line, matrix }: Shape): readonly Step[] {
  if (line === undefined) {
    return steps;
  }
  return lined(steps, line, UNCHANGED, scaleOf(matrix)).flatMap((polygon) => {
    const around: Step[] = [];
    for (let index = 0; index < polygon.length; index += 2) {
      around.push([index === 0 ? 'M' : 'L', polygon[index]!, polygon[index + 1]!]);
    }
    return [...around, ['Z'] as const];
  });
}

/** A shape filled with a picture over and over: the picture in each place, and of that what is in the shape. */
function patternText(shape: Shape, pattern: Pattern, width: number, height: number): Text {
  const { matrix, alpha, line, rule } = shape;
  const steps = coveredBy(shape);
  const tiles = tilesOf(steps, pattern)!.map(([x, y]) => `<use href="#${pattern.bitmap.id}"${transformText([1, 0, 0, 1, x, y])}/>`).join('');
  const clip: Clip = { steps: throughSteps(matrix, steps), rule: line === undefined ? rule : 'nonzero' };
  return { defined: '', svg: clippedText(clip, width, height, `<g${transformText(matrix)}${opacityText(alpha)}><g${transformText(pattern.matrix)}>${tiles}</g></g>`) };
}

function throughSteps(matrix: Matrix, steps: readonly Step[]): readonly Step[] {
  if (isUnchanged(matrix)) {
    return steps;
  }
  return steps.map(([name, ...numbers]): Step => {
    const moved: number[] = [];
    for (let index = 0; index < numbers.length; index += 2) {
      moved.push(...placed(matrix, numbers[index]!, numbers[index + 1]!));
    }
    return [name, ...moved];
  });
}

/** The box around a path. A curve stays within its own points. */
export function boxAround(steps: readonly Step[], matrix: Matrix): readonly [left: number, top: number, right: number, bottom: number] {
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [, ...numbers] of steps) {
    for (let index = 0; index < numbers.length; index += 2) {
      const [x, y] = placed(matrix, numbers[index]!, numbers[index + 1]!);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return [left, top, right, bottom];
}

/** Where the picture of a pattern stands to fill all of a shape. Undefined for too many places. */
export function tilesOf(steps: readonly Step[], { bitmap: { width, height }, across, down, matrix }: Pattern): readonly (readonly [number, number])[] | undefined {
  const back = undoing(matrix);
  if (back === undefined || steps.length === 0) {
    return [];
  }
  const [left, top, right, bottom] = boxAround(steps, back);
  const [firstX, lastX] = across ? [Math.floor(left / width), Math.ceil(right / width)] : [0, 1];
  const [firstY, lastY] = down ? [Math.floor(top / height), Math.ceil(bottom / height)] : [0, 1];
  if ((lastX - firstX) * (lastY - firstY) > MOST_TILES) {
    return undefined;
  }
  const places: [number, number][] = [];
  for (let y = firstY; y < lastY; y++) {
    for (let x = firstX; x < lastX; x++) {
      places.push([x * width, y * height]);
    }
  }
  return places;
}

/** The same thing once more, all in the shadow's colour, made soft, and beside it. Lynx makes it soft itself. */
function shadowText({ color, blur, x, y }: Shadow, svg: string, width: number, height: number): string {
  return recoloredText(color, blur, width, height, `<g${transformText([1, 0, 0, 1, x, y])}>${svg}</g>`);
}

/** Something in one colour, however it looks itself. */
function recoloredText(color: Rgba, blur: number, width: number, height: number, inside: string): string {
  const name = `f${++lastName}`;
  const reach = Math.ceil(blur * 1.5);
  const [red, green, blue] = [short(color[0] / 255), short(color[1] / 255), short(color[2] / 255)];
  return `<filter id="${name}" filterUnits="userSpaceOnUse" x="${-reach}" y="${-reach}" width="${width + 2 * reach}" height="${height + 2 * reach}">`
    + `<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 ${red} 0 0 0 0 ${green} 0 0 0 0 ${blue} 0 0 0 ${short(color[3])} 0"${blur === 0 ? '' : ' result="s"'}/>`
    + (blur === 0 ? '' : `<feGaussianBlur in="s" stdDeviation="${short(blur / 2)}"/>`)
    + `</filter><g filter="url(#${name})">${inside}</g>`;
}

function clippedText({ steps, rule }: Clip, width: number, height: number, inside: string): string {
  const name = `c${++lastName}`;
  return rule === 'evenodd'
    ? maskedText(name, width, height, `<path d="${written(steps)}" fill="#fff" fill-rule="evenodd"/>`, inside)
    : `<clipPath id="${name}"><path d="${written(steps)}"/></clipPath>${clippedBy(`url(#${name})`, inside)}`;
}

/** Of what is `inside` as much as `mask` is white. */
function maskedText(name: string, width: number, height: number, mask: string, inside: string): string {
  const isOver = hasMask(inside);
  const shapes = isOver ? maskOverMasks(name, mask, [0, 0, width, height]) : mask;
  return `<mask id="${name}" maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}">${shapes}</mask>${maskedBy(name, inside, isOver)}`;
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

function opacityText(alpha: number): string {
  return alpha === 1 ? '' : ` opacity="${short(alpha)}"`;
}

function transformText(matrix: Matrix): string {
  return isUnchanged(matrix) ? '' : ` transform="matrix(${matrix.map((value) => Math.round(value * 1e6) / 1e6).join(' ')})"`;
}
