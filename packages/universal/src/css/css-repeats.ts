/**
 * `repeating-linear-gradient()` and its two relatives, which Lynx draws nothing for. What repeats is written with what it
 * draws:
 *
 * - **Stops in pixels**, along a line in any direction. Stripes are the same again after some way across and some way down,
 *   so a small picture of that size makes them all, set side by side from the corner that the line starts in:
 *
 *       repeating-linear-gradient(45deg, red 0 10px, blue 10px 20px)
 *       →  linear-gradient(45deg, red 0%, red 25%, blue 25%, blue 50%, red 50%, …)  28.28px by 28.28px, from the bottom left
 *
 * - **Stops in percent**, or in a box whose `background-size` is known: the stops are written as often as they fit.
 *
 * What only the page could work out stays as it is: a line to a corner with stops in pixels, a `calc()`, a variable.
 */
import type { CssNode, List } from 'css-tree';
import { takeDeclaration } from './css-read.ts';
import { commaParts, partsBy } from './css-sizes.ts';
import { declarationOf, isPaintOf, linearParts, radialLength, valueOf, words } from './css-values.ts';

/** More stops than this for one picture are no longer worth writing out. */
const MOST_STOPS = 400;

const REPEATING = /^repeating-(linear|radial|conic)-gradient\((.*)\)$/s;
const REPEAT = /^(?:no-repeat|repeat(?:-[xy])?|space|round)$/;
const ANGLES: Readonly<Record<string, number>> = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270 };
const DEGREES: Readonly<Record<string, number>> = { deg: 1, turn: 360, grad: 0.9, rad: 180 / Math.PI };

/** One picture of a background, and how it is laid. */
interface Layer {
  readonly image: string;
  readonly size: string;
  readonly position: string;
  readonly repeat: string;
}

/** Say the repeating gradients of a rule as plain ones. */
export function writeRepeats(declarations: List<CssNode>): void {
  const nodes = declarations.toArray();
  const node = nodes.findLast((one) => one.type === 'Declaration' && /^background(?:-image)?$/.test(one.property));
  if (node?.type !== 'Declaration' || !valueOf(node).includes('repeating-')) {
    return;
  }

  // What stands behind a shorthand counts beside it.
  const saidOf = (property: string) => {
    const said = nodes.findLast((one, index) => (
      one.type === 'Declaration' && one.property === property && (node.property === 'background-image' || index > nodes.indexOf(node))
    ));
    return said?.type === 'Declaration' ? commaParts(valueOf(said)) : undefined;
  };
  const [sizes, positions, repeats] = [saidOf('background-size'), saidOf('background-position'), saidOf('background-repeat')];
  let color: string | undefined;
  const layers: Layer[] = [];
  for (const [index, text] of commaParts(valueOf(node)).entries()) {
    const read = layerOf(text);
    if (read === undefined) {
      return;
    }
    color ??= read.color;
    const nth = (all: readonly string[] | undefined) => all?.[index % all.length];
    layers.push(plainLayer({
      image: read.image,
      size: nth(sizes) ?? read.size,
      position: nth(positions) ?? read.position,
      repeat: nth(repeats) ?? read.repeat,
    }));
  }

  const isImportant = node.important;
  ['background-size', 'background-position', 'background-repeat', node.property].forEach((property) => takeDeclaration(declarations, property));
  const say = (property: string, value: string) => {
    const written = declarationOf([property, value]);
    if (written.type === 'Declaration') {
      written.important = isImportant;
    }
    declarations.appendData(written);
  };
  if (node.property === 'background') {
    takeDeclaration(declarations, 'background-color');
    const own = nodes.findLast((one, index) => one.type === 'Declaration' && one.property === 'background-color' && index > nodes.indexOf(node));
    say('background-color', own?.type === 'Declaration' ? valueOf(own) : color ?? 'transparent');
  }
  say('background-image', layers.map(({ image }) => image).join(', '));
  say('background-size', layers.map(({ size }) => size).join(', '));
  say('background-position', layers.map(({ position }) => position).join(', '));
  say('background-repeat', layers.map(({ repeat }) => repeat).join(', '));
}

/** One layer of a `background`, by what it says. Undefined with a part that is not known. */
export function layerOf(text: string): (Layer & { readonly color: string | undefined }) | undefined {
  const [placed = '', sized = ''] = partsBy(/\//, text);
  // `0 0 / 20px 20px no-repeat`: what stands behind the size may be anything again.
  const behind = words(sized);
  const isSize = (word: string) => /^(?:auto|cover|contain|[\d.]+(?:px|rem|em|%|vw|vh)?)$/.test(word);
  const size = behind.slice(0, isSize(behind[1] ?? '') ? 2 : 1);
  const layer = { image: 'none', size: size.join(' ') || 'auto', position: '0% 0%', repeat: 'repeat', color: undefined as string | undefined };
  const place: string[] = [];
  for (const word of [...words(placed), ...behind.slice(size.length)]) {
    if (/^[\w-]*gradient\(|^url\(/.test(word)) {
      layer.image = word;
    } else if (REPEAT.test(word)) {
      layer.repeat = word;
    } else if (/^(?:left|right|top|bottom|center|-?[\d.]+(?:px|rem|em|%)?)$/.test(word)) {
      place.push(word);
    } else if (isPaintOf(word) || /^(?:var\(.*\)|[a-z]+)$/is.test(word) && !/^(?:none|scroll|fixed|local|(?:border|padding|content)-box)$/.test(word)) {
      layer.color = word;
    } else if (!/^(?:none|scroll)$/.test(word)) {
      return undefined;
    }
  }
  return { ...layer, position: place.join(' ') || layer.position };
}

// ---- One gradient --------------------------------------------------------------------------------

interface Stop {
  readonly color: string;
  /** Along the line, in pixels or in percent. */
  readonly at: number;
}

function plainLayer(layer: Layer): Layer {
  const [, sort, inside] = REPEATING.exec(layer.image) ?? [];
  if (sort === undefined) {
    return layer;
  }
  const parts = commaParts(inside!);
  const hasShape = /^(?:to |from |at |circle|ellipse|closest|farthest|-?[\d.]+(?:deg|turn|rad|grad)\b)/.test(parts[0]!);
  const shape = hasShape ? parts.shift()! : '';
  const read = stopsOf(parts, sort);
  if (read === undefined) {
    return layer;
  }
  const { stops, isLength } = read;
  const plain = (written: readonly Stop[]) => (
    `${sort}-gradient(${[...(shape === '' ? [] : [shape]), ...written.map(({ color, at }) => `${color} ${rounded(at)}%`)].join(', ')})`
  );
  if (!isLength) {
    const written = repeated(stops, 100, 100);
    return written === undefined ? layer : { ...layer, image: plain(written) };
  }

  const [, width, height = width] = /^([\d.]+)px(?: ([\d.]+)px)?$/.exec(layer.size) ?? [];
  if (width !== undefined) {
    const box = [Number(width), Number(height)] as const;
    const along = sort === 'linear' ? linearParts(shape) : undefined;
    const length = sort === 'radial' ? radialLength(shape, box) : along === undefined ? undefined : along[0] * box[0] + along[1] * box[1];
    const written = length === undefined ? undefined : repeated(stops, length, length);
    return written === undefined ? layer : { ...layer, image: plain(written) };
  }
  const angle = sort === 'linear' ? angleOf(shape) : undefined;
  return angle === undefined || !/^auto(?: auto)?$/.test(layer.size) ? layer : tiled(layer, angle, stops, plain);
}

/** The stripes of a box of any size, as one small picture that is set side by side. */
function tiled(layer: Layer, angle: number, stops: readonly Stop[], plain: (stops: readonly Stop[]) => string): Layer {
  const period = stops.at(-1)!.at - stops[0]!.at;
  const [sin, cos] = [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)];
  const isAcross = Math.abs(cos) < 1e-6;
  const isDown = Math.abs(sin) < 1e-6;
  // The line of a gradient in this picture is two periods long, and one where it goes straight.
  const length = isAcross || isDown ? period : 2 * period;
  const written = repeated(stops, length, length);
  if (written === undefined) {
    return layer;
  }
  return {
    image: plain(written),
    size: `${isDown ? '100%' : `${rounded(period / Math.abs(sin))}px`} ${isAcross ? '100%' : `${rounded(period / Math.abs(cos))}px`}`,
    // The corner that the line starts in.
    position: `${sin < -1e-6 ? '100%' : '0%'} ${cos > 1e-6 ? '100%' : '0%'}`,
    repeat: 'repeat',
  };
}

/** The angle a linear gradient goes in, from 0 to 360. Undefined for one to a corner, whose angle the box decides. */
function angleOf(direction: string): number | undefined {
  if (direction === '') {
    return 180;
  }
  const [, size, unit] = /^(-?[\d.]+)(deg|turn|rad|grad)$/.exec(direction) ?? [];
  const angle = size === undefined ? ANGLES[direction] : Number(size) * DEGREES[unit!]!;
  return angle === undefined ? undefined : ((angle % 360) + 360) % 360;
}

/** The stops, one place each. Undefined where a place is not known here, or lengths and percentages are mixed. */
function stopsOf(parts: readonly string[], sort: string): { readonly stops: readonly Stop[]; readonly isLength: boolean } | undefined {
  const read: { readonly color: string; at: number | undefined }[] = [];
  const units = new Set<string>();
  for (const part of parts) {
    const [color, ...places] = words(part);
    if (color === undefined || /^[-+.\d]|^calc\(/.test(color) || places.length > 2) {
      return undefined;
    }
    for (const place of places.length === 0 ? [undefined] : places) {
      const [, size, unit = ''] = /^([-+]?[\d.]+)(px|rem|%|deg|turn)?$/.exec(place ?? '0') ?? [];
      if (size === undefined || (unit === '' && Number(size) !== 0) || (sort === 'conic') !== /^(?:deg|turn)?$/.test(unit) && !/^%?$/.test(unit)) {
        return undefined;
      }
      if (unit !== '') {
        units.add(/^(?:px|rem)$/.test(unit) ? 'length' : 'part');
      }
      const scale = unit === 'rem' ? 16 : unit === 'deg' ? 100 / 360 : unit === 'turn' ? 100 : 1;
      read.push({ color, at: place === undefined ? undefined : Number(size) * scale });
    }
  }
  const isLength = units.has('length');
  if (read.length < 2 || units.size > 1 || (isLength && read.at(-1)!.at === undefined)) {
    return undefined;
  }

  read[0]!.at ??= 0;
  read.at(-1)!.at ??= 100;
  // As in a browser: none stands before the one ahead of it, and those without a place share the way between.
  let most = -Infinity;
  read.forEach((stop) => {
    if (stop.at !== undefined) {
      most = Math.max(most, stop.at);
      stop.at = most;
    }
  });
  read.forEach((stop, index) => {
    if (stop.at === undefined) {
      const next = read.findIndex((other, at) => at > index && other.at !== undefined);
      const before = read[index - 1]!.at!;
      stop.at = before + (read[next]!.at! - before) / (next - index + 1);
    }
  });
  const stops = read as Stop[];
  return stops.at(-1)!.at > stops[0]!.at ? { stops, isLength } : undefined;
}

/** `stops` over and over from 0 to `length`, in percent of `whole`. Undefined for too many. */
function repeated(stops: readonly Stop[], length: number, whole: number): Stop[] | undefined {
  const first = stops[0]!.at;
  const period = stops.at(-1)!.at - first;
  const times = Math.ceil((length - first) / period - 1e-6);
  const start = Math.floor((0 - first) / period + 1e-6);
  if ((times - start) * stops.length > MOST_STOPS) {
    return undefined;
  }

  const all: Stop[] = [];
  for (let turn = start; turn < times; turn++) {
    all.push(...stops.map(({ color, at }) => ({ color, at: at + turn * period })));
  }
  // Without what lies before the start and behind the end, but for the nearest of each: a color changes up to it.
  const begins = all.findLastIndex(({ at }) => at <= 1e-6);
  const ends = all.findIndex(({ at }) => at >= length - 1e-6);
  return all.slice(Math.max(begins, 0), ends === -1 ? undefined : ends + 1).map(({ color, at }, index, kept) => {
    // Where the color stays the same up to the edge, it is at the edge.
    const [next, before] = [kept[index + 1], kept[index - 1]];
    const isCut = (at < 0 && next?.color === color) || (at > length && before?.color === color);
    return { color, at: ((isCut ? Math.min(Math.max(at, 0), length) : at) / whole) * 100 };
  });
}

function rounded(number: number): number {
  return Number(number.toFixed(4)) + 0;
}
