/**
 * Gradients as Lynx takes them. It knows stops in percent alone, and leaves out a gradient with a length in it. And it draws
 * nothing for `repeating-linear-gradient()` and its two relatives. So both are written with what it draws:
 *
 * - **Stops in pixels** become a part of the line they lie on, where the size of the picture is known: by its
 *   `background-size`, or by the box once that is laid out.
 * - **What repeats** is written out as often as it fits on that line.
 * - **Two places of one color**, `red 0% 25%`, are two stops. The build's CSS has them often (`flatCss`).
 * - **A place between two colors**, `red, 20%, blue`, is where they are half of each: the colors on the way there and back.
 * - **A conic one** goes all the way round in its last color, where Lynx leaves the rest empty.
 * - **Stripes in pixels** need no size at all. They are the same again after some way across and some way down, so a small
 *   picture of that size makes them all, set side by side from the corner that the line starts in:
 *
 *       repeating-linear-gradient(45deg, red 0 10px, blue 10px 20px)
 *       →  linear-gradient(45deg, red 0%, red 25%, blue 25%, blue 50%, red 50%, …)  28.28px by 28.28px, from the bottom left
 *
 * The build does it for an app's CSS (`src/css/css-gradients.ts`). The page does it for what depends on the box, and for an
 * element's own `style` (`lynx/styles/gradients.ts`).
 */
import { colorFrom, hexWithAlpha, mixed } from './colors.ts';
import { COMPOSITE } from './mask-joins.ts';
import { withSumsWorkedOut, workOut } from './sums.ts';
import { commaParts, partsBy, words } from './value-parts.ts';

/** More stops than this for one picture are not worth writing out. */
const MOST_STOPS = 1200;

const GRADIENT = /^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/s;
/** What a gradient may say ahead of its stops. */
const SHAPE = /^(?:to |from |at |circle|ellipse|closest|farthest|-?[\d.]+(?:deg|turn|rad|grad|px|rem|%))/;
const REPEAT = /^(?:no-repeat|repeat(?:-[xy])?|space|round)$/;
const ANGLES: Readonly<Record<string, number>> = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270 };
const DEGREES: Readonly<Record<string, number>> = { deg: 1, turn: 360, grad: 0.9, rad: 180 / Math.PI };

export type Size = readonly [width: number, height: number];

/** One picture of a background, and how it is laid. */
export interface Layer {
  readonly image: string;
  readonly size: string;
  readonly position: string;
  readonly repeat: string;
}

/** A whole background: what it is painted with below, and its pictures. */
export interface Background {
  /** Undefined where nothing says one. */
  readonly color: string | undefined;
  readonly layers: readonly Layer[];
  /** What is said of how they are laid. The rest may be said by another rule. */
  readonly says: ReadonlySet<'size' | 'position' | 'repeat'>;
  /** What a mask says besides, as declarations of its own. */
  readonly rest?: readonly Pair[];
}

type Pair = readonly [property: string, value: string];

/** The background that declarations say together, the later ones over the earlier. Undefined where a part is not known here. */
export function backgroundOf(said: readonly Pair[]): Background | undefined {
  const at = said.findLastIndex(([property]) => /^background(?:-image)?$/.test(property));
  if (at === -1) {
    return undefined;
  }
  const isWhole = said[at]![0] === 'background';
  // What stands before a shorthand counts no more.
  const listOf = (name: string) => {
    const value = said.findLast(([property], index) => property === name && (!isWhole || index > at))?.[1];
    return value === undefined ? undefined : commaParts(value);
  };
  const [sizes, positions, repeats] = [listOf('background-size'), listOf('background-position'), listOf('background-repeat')];
  let color = isWhole ? 'transparent' : undefined;
  const layers: Layer[] = [];
  for (const [index, text] of commaParts(said[at]![1]).entries()) {
    const read = layerOf(text);
    if (read === undefined) {
      return undefined;
    }
    color = read.color ?? color;
    // With fewer sizes than pictures, those begin again.
    const nth = (all: readonly string[] | undefined) => all?.[index % all.length];
    layers.push({
      image: read.image,
      size: nth(sizes) ?? read.size,
      position: nth(positions) ?? read.position,
      repeat: nth(repeats) ?? read.repeat,
    });
  }
  const lists = { size: sizes, position: positions, repeat: repeats };
  const names = ['size', 'position', 'repeat'] as const;
  return { color: listOf('background-color')?.[0] ?? color, layers, says: new Set(names.filter((name) => isWhole || lists[name] !== undefined)) };
}

/** What takes pictures: what an element is painted with, and the mask over it. Both have a size, a place and a repeat for each. */
export type Painted = 'background' | 'mask';

/** What a `mask` alone may say of a layer, besides how it goes with those below it: the box it is for. */
const BOX = /^(?:(?:border|padding|content|fill|stroke|view)-box|no-clip)$/;

/** Whether a `mask` says how its pictures go together, which Lynx knows only as a property of its own. */
export function saysJoins(property: string, value: string): boolean {
  return property === 'mask' && commaParts(value).some((layer) => words(layer).some((word) => COMPOSITE.test(word)));
}

/** The declarations for a mask, `mask-size` and its like, as those for a background, and what a background has none of. */
function maskAsBackground(said: readonly Pair[]): { readonly said: readonly Pair[]; readonly rest: readonly Pair[] } {
  const rest: Pair[] = [];
  const list = (property: string, layers: readonly (string | undefined)[], first: string) => {
    if (layers.some((value) => value !== undefined)) {
      rest.push([property, layers.map((value) => value ?? first).join(', ')]);
    }
  };
  return {
    said: said.map(([property, value]): Pair => {
      if (property !== 'mask') {
        return [property.replace('mask', 'background'), value];
      }
      const layers = commaParts(value).map(words);
      const boxes = layers.map((layer) => layer.filter((word) => BOX.test(word)));
      list('mask-origin', boxes.map(([origin]) => origin), 'border-box');
      // One box is for both.
      list('mask-clip', boxes.map((both) => both.at(-1)), 'border-box');
      list('mask-composite', layers.map((layer) => layer.find((word) => COMPOSITE.test(word))), 'add');
      return ['background', layers.map((layer) => layer.filter((word) => !BOX.test(word) && !COMPOSITE.test(word) && !/^(?:alpha|match-source)$/.test(word)).join(' ')).join(', ')];
    }),
    rest,
  };
}

/** What `said` has for the pictures of a background or of a mask. The names in it are the background's for both. */
export function picturesOf(painted: Painted, said: readonly Pair[]): Background | undefined {
  if (painted === 'background') {
    return backgroundOf(said);
  }
  const mask = maskAsBackground(said);
  const background = backgroundOf(mask.said);
  return background === undefined ? undefined : { ...background, color: undefined, rest: mask.rest };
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
    if (/^[\w-]*gradient\(|^url\(|^var\(--aw-image-/.test(word)) {
      layer.image = word;
    } else if (REPEAT.test(word)) {
      layer.repeat = word;
    } else if (/^(?:left|right|top|bottom|center|-?[\d.]+(?:px|rem|em|%)?)$/.test(word)) {
      place.push(word);
    } else if (/^(?:border|padding|content)-box$|^(?:fixed|local)$/.test(word)) {
      return undefined;
    } else if (!/^(?:none|scroll)$/.test(word)) {
      layer.color = word;
    }
  }
  return { ...layer, position: place.join(' ') || layer.position };
}

/** `layers` as declarations, with what `background` says of them and what they have come to need themselves. */
export function declarationsOf({ color, says, rest = [] }: Background, layers: readonly Layer[], painted: Painted = 'background'): Pair[] {
  const list = (name: keyof Layer) => layers.map((layer) => layer[name]).join(', ');
  const isTiled = layers.some(({ size }) => size !== 'auto');
  return [
    ...(color === undefined ? [] : [['background-color', color] as const]),
    [`${painted}-image`, list('image')],
    ...(['size', 'position', 'repeat'] as const).flatMap((name) => (isTiled || says.has(name) ? [[`${painted}-${name}`, list(name)] as const] : [])),
    ...rest,
  ];
}

const SUM = /^(?:calc|min|max|clamp)\(/;

/** What a stop begins with that has a place and no color. */
const IS_PLACE = /^(?:[-+.\d]|(?:calc|min|max|clamp)\()/;

/**
 * Whether Lynx draws a picture as it is written: nothing that repeats, one place for each stop, none ahead of the one
 * before it, and no length or sum among them. And of a radial one no stop behind its end, and of any no more than one there or before its start. One that goes
 * round has to say its last color up to the end. Its middle may not be in pixels either: Android takes those for the
 * pixels of the screen, of which one of CSS has several.
 */
export function isDrawn(image: string): boolean {
  const [, repeating, sort, inside = ''] = GRADIENT.exec(image) ?? [];
  if (sort === undefined) {
    return true;
  }
  if (repeating !== undefined) {
    return false;
  }
  let outside = 0;
  let before = -Infinity;
  const parts = commaParts(inside);
  return parts.every((part, index) => {
    if (index === 0 && SHAPE.test(part)) {
      return !/calc\(|\bat\b.*\d(?:px|rem)/.test(part);
    }
    const [color, place, second] = words(part);
    if (IS_PLACE.test(color!) || second !== undefined || SUM.test(place ?? '')) {
      return false;
    }
    const [, size, unit] = /^(-?[\d.]+)(px|rem|%|deg|turn)?$/.exec(place ?? '') ?? [];
    if (size === undefined) {
      return true;
    }
    const at = Number(size);
    outside += at < 0 ? 1 : at > 100 ? (sort === 'radial' ? 2 : 1) : 0;
    const isInOrder = at >= before;
    before = at;
    return (unit ?? '%') === '%' && isInOrder && outside < 2 && !(sort === 'conic' && index === parts.length - 1 && at < 100);
  });
}

/**
 * A layer as Lynx draws it, in a box of the size `box` where that is known: more than one for a gradient of many stops.
 * The same one where it cannot be said here. `isLast`: nobody says it better later, so near enough is good enough.
 */
export function drawnLayers(layer: Layer, box?: Size, isLast = false): readonly Layer[] {
  const [, repeating, sort, inside] = GRADIENT.exec(layer.image) ?? [];
  if (sort === undefined || isDrawn(layer.image)) {
    return [layer];
  }
  const parts = commaParts(withSumsWorkedOut(inside!));
  const shape = SHAPE.test(parts[0]!) ? parts.shift()! : '';
  const angle = sort === 'linear' ? angleOf(shape) : undefined;
  const alone = repeating === undefined ? undefined : stopsOf(parts, sort);
  if (alone !== undefined && alone.stops.at(-1)!.at - alone.stops[0]!.at < 1e-6) {
    // As a browser has it: the last color alone.
    const color = words(parts.at(-1)!)[0]!;
    return [{ ...layer, image: `linear-gradient(${color}, ${color})` }];
  }

  if (alone?.isLength === true && angle !== undefined && /^auto(?: auto)?$/.test(layer.size)) {
    return tiled(angle, shape, alone.stops) ?? [layer];
  }

  const tile = tileOf(layer.size, box);
  const rings = tile !== undefined && sort === 'radial' ? ringsOf(shape, tile) : undefined;
  const read = stopsOf(parts, sort, rings?.radii[0] ?? (tile !== undefined && sort === 'linear' ? linearLength(shape, tile) : undefined));
  // How far a radial one reaches is known without the box only where it goes to the farthest corner. It counts for one that
  // goes on behind its end.
  const isWithin = repeating === undefined && read !== undefined && read.stops.at(-1)!.at <= 100;
  const isSure = tile !== undefined || !/\bat\b.*\d(?:px|rem)/.test(shape) && (sort !== 'radial' || isWithin || (!/closest-|-side/.test(shape) && !/\d(?:px|rem|%)/.test(shape.split(/\bat\b/)[0]!)));
  if (read === undefined || read.isLength || !isSure) {
    return [layer];
  }
  const end = rings?.end ?? 100;
  const stops = repeating === undefined ? within(read.stops, end, isLast) : repeated(read.stops, end, isLast);
  if (stops === undefined) {
    return [layer];
  }
  const last = stops.at(-1)!;
  if (sort === 'conic' && last.at < 100) {
    stops.push({ color: last.color, at: 100 });
  }
  if (rings === undefined) {
    const middle = tile !== undefined && /\bat\b/.test(shape) ? placeIn(shape, tile) : undefined;
    const placed = middle === undefined ? shape : `${shape.split(/\bat\b/)[0]!}at ${inPercent(middle, tile!)}`;
    return pictures(sort, placed, stops).map((image) => ({ ...layer, image }));
  }

  // Lynx draws no stop behind the end of a radial one, so it is made as large as its last stop is far.
  const far = Math.max(stops.at(-1)!.at, 100) / 100;
  const [across, down] = rings.radii.map((radius) => `${rounded(radius * far)}px`);
  const larger = `${rings.isCircle ? `circle ${across}` : `${across} ${down}`} at ${inPercent(rings.middle, tile!)}`;
  return pictures(sort, larger, stops.map(({ color, at }) => ({ color, at: at / far }))).map((image) => ({ ...layer, image }));
}

/** A place in a picture of this size. */
function inPercent(place: Size, size: Size): string {
  return place.map((at, index) => `${rounded((at / size[index]!) * 100)}%`).join(' ');
}

/** Lynx draws the first 64 stops of a gradient, and what comes behind them in one color. */
const STOPS_OF_ONE = 60;

/** A gradient with these stops: one picture, or with many stops several over each other, which are clear but for their part. */
function pictures(sort: string, shape: string, stops: readonly Stop[]): string[] {
  const all: string[] = [];
  for (let from = 0; from === 0 || from < stops.length - 1; from += STOPS_OF_ONE - 1) {
    // Each begins with the stop that the one before it ended with.
    const part = stops.slice(from, from + STOPS_OF_ONE);
    const clear = (at: number) => ({ color: 'transparent', at });
    const written = [
      ...(from === 0 ? [] : [clear(part[0]!.at)]),
      ...part,
      ...(from + STOPS_OF_ONE >= stops.length ? [] : [clear(part.at(-1)!.at)]),
    ].map(({ color, at }) => `${color} ${rounded(at)}%`);
    all.push(`${sort}-gradient(${[...(shape === '' ? [] : [shape]), ...written].join(', ')})`);
  }
  return all;
}

/** The size of a picture in pixels. Undefined where that takes a box whose size is not known. */
function tileOf(size: string, box: Size | undefined): Size | undefined {
  const [across = 'auto', down = 'auto'] = words(size);
  if (/^(?:cover|contain)$/.test(across)) {
    return box;
  }
  const sizeOf = (said: string, whole: number | undefined) => {
    // `calc(100% - 20px)` of a width that is known.
    const text = !SUM.test(said) || whole === undefined ? said : workOut(said.replace(/(?<![\w.])([\d.]+)(rem|%)/g, (_, size: string, unit: string) => `${unit === '%' ? (whole * Number(size)) / 100 : pixelsOf(size, unit)}px`)) ?? said;
    const [, number, unit] = /^([\d.]+)(px|rem|%)$/.exec(text) ?? [];
    if (number === undefined) {
      return text === 'auto' ? whole : undefined;
    }
    return unit === '%' ? (whole === undefined ? undefined : (whole * Number(number)) / 100) : pixelsOf(number, unit!);
  };
  // One size alone, for a gradient, leaves the other as large as the box. In pixels that is rare, and a square was meant.
  const [width, height] = [sizeOf(across, box?.[0]), sizeOf(down, box?.[1] ?? (words(size).length > 1 ? undefined : sizeOf(across, undefined)))];
  return width === undefined || height === undefined || width === 0 || height === 0 ? undefined : [width, height];
}

/** The stripes of a box of any size, as one small picture that is set side by side. Undefined for too many of them. */
function tiled(angle: number, shape: string, stops: readonly Stop[]): Layer[] | undefined {
  const period = stops.at(-1)!.at - stops[0]!.at;
  const [sin, cos] = [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)];
  const isAcross = Math.abs(cos) < 1e-6;
  const isDown = Math.abs(sin) < 1e-6;
  // The line of a gradient in this picture is two periods long, and one where it goes straight.
  const length = isAcross || isDown ? period : 2 * period;
  const written = repeated(stops.map(({ color, at }) => ({ color, at: (at / length) * 100 })), 100);
  return written && pictures('linear', shape, written).map((image) => ({
    image,
    size: `${isDown ? '100%' : `${rounded(period / Math.abs(sin))}px`} ${isAcross ? '100%' : `${rounded(period / Math.abs(cos))}px`}`,
    // The corner that the line starts in.
    position: `${sin < -1e-6 ? '100%' : '0%'} ${cos > 1e-6 ? '100%' : '0%'}`,
    repeat: 'repeat',
  }));
}

// ---- The stops -----------------------------------------------------------------------------------

interface Stop {
  readonly color: string;
  /** Along the line, in percent, or in pixels where the line's length is not known. */
  readonly at: number;
}

/**
 * The stops, one place each: in percent of `length`, or in pixels (`isLength`) where that is not known. Undefined where a
 * place is not known here, or lengths and percentages are mixed and there is no `length`.
 */
function stopsOf(parts: readonly string[], sort: string, length?: number): { readonly stops: readonly Stop[]; readonly isLength: boolean } | undefined {
  const read: { readonly color: string | undefined; at: number | undefined }[] = [];
  const units = new Set<string>();
  for (const part of parts) {
    const said = words(part);
    // One without a color is where the two beside it are half of each.
    const color = IS_PLACE.test(said[0]!) ? undefined : said[0]!;
    const places = said.slice(color === undefined ? 0 : 1);
    if (places.length > (color === undefined ? 1 : 2)) {
      return undefined;
    }
    for (const place of places.length === 0 ? [undefined] : places) {
      const [, size, unit = ''] = /^([-+]?[\d.]+)(px|rem|%|deg|turn)?$/.exec(plainPlace(place, length)) ?? [];
      const isTurn = unit === 'deg' || unit === 'turn';
      const isLength = unit === 'px' || unit === 'rem';
      if (size === undefined || (unit === '' && Number(size) !== 0) || (sort === 'conic' ? isLength : isTurn)) {
        return undefined;
      }
      if (unit !== '') {
        units.add(isLength && length === undefined ? 'length' : 'part');
      }
      const scale = isTurn ? (unit === 'deg' ? 100 / 360 : 100) : isLength ? (unit === 'rem' ? 16 : 1) * (length === undefined ? 1 : 100 / length) : 1;
      read.push({ color, at: place === undefined ? undefined : Number(size) * scale });
    }
  }
  const isLength = units.has('length');
  // A place without a color stands between two colors.
  const isLoose = read.some(({ color }, index) => color === undefined && (read[index - 1]?.color === undefined || read[index + 1]?.color === undefined));
  if (read.length < 2 || units.size > 1 || (isLength && read.at(-1)!.at === undefined) || isLoose) {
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
  return { stops: read.flatMap(({ color, at }, index) => (color === undefined ? halfway(read[index - 1] as Stop, at!, read[index + 1] as Stop) : [{ color, at: at! }])), isLength };
}

/** How many colors are written for the way between two that are half of each at a place of its own. */
const STEPS_BETWEEN = 8;

/**
 * The stops between two with a place where they are half of each. The color bends there in a browser, and goes straight
 * from stop to stop here. None where the page knows a color only by its name, `var(--ink)`: then it goes straight.
 */
function halfway(before: Stop, half: number, after: Stop): Stop[] {
  const [length, part] = [after.at - before.at, (half - before.at) / (after.at - before.at)];
  if (!(length > 0) || part <= 0 || part >= 1) {
    // Where the two meet, the color changes at once.
    return [{ color: part >= 1 ? before.color : after.color, at: half }];
  }
  const [from, to] = [colorFrom(before.color), colorFrom(after.color)];
  if (from === undefined || to === undefined) {
    return [];
  }
  return Array.from({ length: STEPS_BETWEEN - 1 }, (_, index) => {
    const share = (index + 1) / STEPS_BETWEEN;
    // Half of each at `part` of the way, and as much of the way for each step of color.
    return { color: hexWithAlpha(mixed(from, to, share)), at: before.at + length * share ** (Math.log(part) / Math.log(0.5)) };
  });
}

/** Where a stop is, with a sum of lengths and percentages worked out for a line of this length. */
function plainPlace(place: string | undefined, length: number | undefined): string {
  if (place === undefined || !SUM.test(place)) {
    return place ?? '0';
  }
  const inPercent = length === undefined ? place : place.replace(/(?<![\w.])([\d.]+)(px|rem)\b/g, (_, size: string, unit: string) => `${(pixelsOf(size, unit) / length) * 100}%`);
  return workOut(inPercent) ?? place;
}

/** `stops` over and over from 0 to `length`. Undefined for too many, and for stops that take no room. */
function repeated(stops: readonly Stop[], length: number, isLast = false): Stop[] | undefined {
  const first = stops[0]!.at;
  const period = stops.at(-1)!.at - first;
  const times = Math.ceil((length - first) / period - 1e-6);
  const start = Math.floor((0 - first) / period + 1e-6);
  if (period <= 0 || (times - start) * stops.length > MOST_STOPS) {
    return undefined;
  }

  const all: Stop[] = [];
  for (let turn = start; turn < times; turn++) {
    all.push(...stops.map(({ color, at }) => ({ color, at: at + turn * period })));
  }
  return within(all, length, isLast);
}

/** `all` without what lies before 0 and behind `length`, but for the nearest of each: a color changes up to it. */
function within(all: readonly Stop[], length: number, isLast = false): Stop[] {
  const begins = all.findLastIndex(({ at }) => at <= 1e-6);
  const ends = all.findIndex(({ at }) => at >= length - 1e-6);
  const left = all.slice(Math.max(begins, 0), ends === -1 ? undefined : ends + 1);
  // One stop alone is no gradient.
  const cut = (left.length === 1 ? [left[0]!, left[0]!] : left).map(({ color, at }, index, kept) => {
    // Where the color stays the same up to the edge, it is at the edge.
    const [next, before] = [kept[index + 1], kept[index - 1]];
    const isCut = (at < 0 && next?.color === color) || (at > length && before?.color === color);
    return { color, at: isCut ? Math.min(Math.max(at, 0), length) : at };
  });
  if (cut[0]!.at < 0 && cut.at(-1)!.at > length) {
    // Lynx draws nothing with a stop outside at both ends. So each stands at its end, with the color that is there.
    const [first, last] = [colorAt(0, cut[0]!, cut[1]!), colorAt(length, cut.at(-2)!, cut.at(-1)!)];
    if ((first !== undefined && last !== undefined) || isLast) {
      cut[0] = { color: first ?? cut[0]!.color, at: 0 };
      cut[cut.length - 1] = { color: last ?? cut.at(-1)!.color, at: length };
    }
  }
  return cut;
}

/** The color at a place between two stops. Undefined where one is not known here, `var(--ink)`. */
function colorAt(at: number, before: Stop, after: Stop): string | undefined {
  const [from, to] = [colorFrom(before.color), colorFrom(after.color)];
  return from === undefined || to === undefined ? undefined : hexWithAlpha(mixed(from, to, (at - before.at) / (after.at - before.at)));
}

function rounded(number: number): number {
  return Number(number.toFixed(4)) + 0;
}

// ---- The line they lie on ------------------------------------------------------------------------

function pixelsOf(size: string, unit: string): number {
  return Number(size) * (unit === 'rem' ? 16 : 1);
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

/** How much of the width and of the height the line of a linear gradient is long, by its first part. Undefined for one to a corner. */
function linearParts(direction: string): readonly [across: number, down: number] | undefined {
  if (/^to \w+ \w+$/.test(direction)) {
    return undefined;
  }
  const angle = ((angleOf(direction) ?? 180) * Math.PI) / 180;
  return [Math.abs(Math.sin(angle)), Math.abs(Math.cos(angle))];
}

/** How long the line of a linear gradient is, in a picture of this size. */
function linearLength(direction: string, [width, height]: Size): number {
  const parts = linearParts(direction);
  // To a corner it goes at a right angle to what joins the two others.
  return parts === undefined ? (2 * width * height) / Math.hypot(width, height) : parts[0] * width + parts[1] * height;
}

/** A radial gradient in a picture of this size: its middle, how far it reaches across and down, and where the farthest corner is. */
interface Rings {
  readonly middle: Size;
  readonly radii: Size;
  /** In percent of the radii. */
  readonly end: number;
  readonly isCircle: boolean;
}

function ringsOf(shape: string, size: Size): Rings | undefined {
  const middle = placeIn(shape, size);
  if (middle === undefined) {
    return undefined;
  }
  const [x, y] = middle;
  const form = shape.split(/\bat\b/)[0]!;
  const own = [...form.matchAll(/([\d.]+)(px|rem|%)/g)].map(([, number, unit], index) => (
    unit === '%' ? (size[index]! * Number(number)) / 100 : pixelsOf(number!, unit!)
  ));
  const isCircle = /\bcircle\b/.test(form) || own.length === 1;
  const isNear = form.includes('closest-');
  const pick = isNear ? Math.min : Math.max;
  const [across, down] = [pick(x, size[0] - x), pick(y, size[1] - y)];
  const isToSide = form.includes('-side');
  const radii: Size = own.length > 0
    ? [own[0]!, own[1] ?? own[0]!]
    : isCircle
      ? (isToSide ? [pick(across, down), pick(across, down)] : [Math.hypot(across, down), Math.hypot(across, down)])
      // An ellipse to a corner has the same form as one to the sides.
      : (isToSide ? [across, down] : [across * Math.SQRT2, down * Math.SQRT2]);
  if (radii[0] <= 0 || radii[1] <= 0) {
    return undefined;
  }
  const farthest = Math.hypot(Math.max(x, size[0] - x) / radii[0], Math.max(y, size[1] - y) / radii[1]);
  return { middle, radii, end: Math.max(farthest * 100, 1), isCircle };
}

/** Where the middle of a radial gradient is, in pixels. */
function placeIn(shape: string, [width, height]: Size): Size | undefined {
  const said = words(/\bat\s+(.*)$/.exec(shape)?.[1] ?? '50% 50%');
  const names: Readonly<Record<string, string>> = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' };
  if (said.length === 1) {
    said.push('50%');
  }
  if (/^(?:top|bottom)$/.test(said[0]!) || /^(?:left|right)$/.test(said[1]!)) {
    said.reverse();
  }
  const [x, y] = said.map((text, index) => {
    const [, number, unit] = /^(-?[\d.]+)(px|rem|%)?$/.exec(names[text] ?? text) ?? [];
    return number === undefined ? NaN : unit === '%' ? ([width, height][index]! * Number(number)) / 100 : pixelsOf(number, unit ?? 'px');
  });
  return Number.isNaN(x) || Number.isNaN(y) || said.length !== 2 ? undefined : [x!, y!];
}
