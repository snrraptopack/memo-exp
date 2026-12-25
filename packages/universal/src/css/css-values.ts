/**
 * What Lynx's CSS lacks, written with what it has. A browser takes these as they are; Lynx leaves out
 * a declaration it does not know, in silence.
 */
import { generate, parse, type CssNode, type Declaration } from 'css-tree';
import { chosenSize, commaParts, partsBy, withPlainChoices } from './css-sizes.ts';
import { NO_LIMIT } from '../shared/lynx-names.ts';

/** A declaration, as its name and its value. */
export type Pair = readonly [property: string, value: string];

/** The sides a logical property means where words run from left to right. */
const LOGICAL: Readonly<Record<string, readonly string[]>> = {
  'margin-inline': ['margin-left', 'margin-right'],
  'margin-block': ['margin-top', 'margin-bottom'],
  'padding-inline': ['padding-left', 'padding-right'],
  'padding-block': ['padding-top', 'padding-bottom'],
  'inset-inline': ['left', 'right'],
  'inset-block': ['top', 'bottom'],
  'margin-inline-start': ['margin-left'],
  'margin-inline-end': ['margin-right'],
  'margin-block-start': ['margin-top'],
  'margin-block-end': ['margin-bottom'],
  'padding-inline-start': ['padding-left'],
  'padding-inline-end': ['padding-right'],
  'padding-block-start': ['padding-top'],
  'padding-block-end': ['padding-bottom'],
  'inline-size': ['width'],
  'block-size': ['height'],
  'min-inline-size': ['min-width'],
  'max-inline-size': ['max-width'],
  'min-block-size': ['min-height'],
  'max-block-size': ['max-height'],
};

/** Shorthands of two values, the second being the first when it is left out. */
const PAIRED: Readonly<Record<string, readonly [string, string]>> = {
  'place-items': ['align-items', 'justify-items'],
  'place-content': ['align-content', 'justify-content'],
  'place-self': ['align-self', 'justify-self'],
};

/** What `transition: all` moves here: what an app changes with it, but for the color of its words. */
const ALL_BUT_COLOR = [
  'opacity', 'transform', 'background-color', 'border-color', 'width', 'height', 'top', 'right', 'bottom', 'left',
];

/**
 * A transition, or its `transition-property`, without `color`. While Lynx moves the color of a box, the words in it
 * keep the one from before, and for good: the word on a button that turns black stayed black too. So a color changes
 * at once here.
 */
function withoutColor(transition: string): string {
  if (/^(?:none|inherit|initial|unset)$/.test(transition)) {
    return transition;
  }
  const kept = commaParts(transition).flatMap((one) => {
    const parts = words(one);
    // Without a name, as in `transition: 200ms`, it is for all.
    const at = parts.findIndex((part) => /^[a-z-]+$/.test(part) && !/^(?:ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|allow-discrete|normal)$/.test(part));
    const name = at === -1 ? 'all' : parts[at]!;
    if (name === 'color') {
      return [];
    }
    const others = parts.filter((_part, index) => index !== at);
    return (name === 'all' ? ALL_BUT_COLOR : [name]).map((moved) => [moved, ...others].join(' '));
  });
  return kept.length === 0 ? 'none' : kept.join(', ');
}

/** What Lynx takes for one declaration: one or more, or none. */
export function nativeDeclarations(
  property: string,
  written: string,
  variables: ReadonlyMap<string, string>,
  mixes: ReadonlyMap<string, string> = new Map(),
  paints: ReadonlyMap<string, Paint> = new Map(),
): Pair[] {
  const value = withPlainChoices(nativeValue(written, variables, mixes));

  // `translate`, `rotate` and `scale` by themselves are a `transform` here. An element with two of them keeps the last.
  if (/^(?:translate|rotate|scale)$/.test(property) && value !== 'none') {
    return [['transform', `${property}(${words(value).join(', ')})`]];
  }
  if (property === 'accent-color' && value !== 'auto') {
    // For the controls that `lynx/styles/html.css` draws.
    return [['--aw-accent', value]];
  }
  if (/^transition(?:-property)?$/.test(property)) {
    return [[property, withoutColor(value.replace(/(^|[\s,])(?:translate|rotate|scale)(?=$|[\s,])/g, '$1transform'))]];
  }

  if (property === 'display' && /^(?:block|flow-root|list-item)$/.test(value)) {
    // Lynx has a `block`, whose children are only as wide as what is in them. Its `linear` lays out as a browser's
    // block does: one under another, each as wide as the box.
    return [[property, 'linear']];
  }
  if (/^max-(?:width|height)$/.test(property) && value === 'none') {
    // Lynx has no such value, and kept the limit that a smaller window has.
    return [[property, NO_LIMIT]];
  }
  if (property === 'aspect-ratio' && value === 'auto') {
    // Likewise. This is what it has for "none" itself.
    return [[property, '-1']];
  }
  if (/\dch\b/.test(value)) {
    // How wide the font's "0" is, which Lynx does not tell. In most fonts that is about 0.6 of the size of the letters.
    const wide = value.replace(/([\d.]+)ch\b/g, (_whole, count: string) => `${Math.round(Number(count) * 600) / 1000}em`);
    return nativeDeclarations(property, wide, variables, mixes, paints);
  }
  if (property === 'display' && /^inline(?:-block)?$/.test(value)) {
    // Lynx passes over these, and a label with `display: none` stayed hidden where a wider window says `inline`. Which
    // boxes stand in a line is worked out by the page (`lynx/layout/flow.ts`), so here it only has to be shown.
    return [[property, 'linear']];
  }
  if (property === 'display' && value === 'inline-flex') {
    // Lynx does not support `inline-flex` and silently drops it; `flex` preserves horizontal row layout and alignment.
    return [[property, 'flex']];
  }
  if (property === 'display' && value === 'inline-grid') {
    return [[property, 'grid']];
  }

  if (property === 'grid-area' && /^[\w-]+(?: \d+)?(?:\s*\/\s*[\w-]+(?: \d+)?)*$/.test(value) && value !== 'auto') {
    // A build that makes the CSS short writes `grid-row: 1; grid-column: 1` as `grid-area: 1 / 1`. One with a name is a
    // number by now (`css-areas.ts`).
    const [row, column, rowEnd, columnEnd] = value.split('/').map((part) => part.trim());
    return ([['grid-row-start', row], ['grid-column-start', column], ['grid-row-end', rowEnd], ['grid-column-end', columnEnd]] as const)
      .flatMap(([side, line]) => (line === undefined ? [] : [[side, line] as const]));
  }

  if (property === 'outline' && /^(?:none|0(?:px)?)$/.test(value)) {
    // Lynx passes over `outline: none`, and an outline another rule gives would stay.
    return [['outline', '0px solid transparent']];
  }

  if (value.includes('var(')) {
    const parts = withVariableByPart(property, value, paints);
    if (parts !== undefined) {
      return parts;
    }
  }

  if ((property === 'padding' || property === 'margin') && value.includes('calc(')) {
    return bySide(value, (side) => `${property}-${side}`);
  }

  if (property === 'inset') {
    return bySide(value, (side) => side);
  }
  const paired = PAIRED[property];
  if (paired !== undefined) {
    const [first, second = first] = words(value);
    return [[paired[0], first!], [paired[1], second!]];
  }
  const logical = LOGICAL[property];
  if (logical !== undefined) {
    const [first, second = first] = words(value);
    return logical.map((side, index) => [side, (index === 0 ? first : second)!] as const);
  }
  // The columns of a grid keep theirs: the page counts them itself (`AS_MANY_AS_FIT` in `css-hints.ts`).
  return limited(property, value) ?? [[property, property.startsWith('grid-') ? value : chosenSize(value)]];
}

/** What a variable holds, as far as `background: var(--it)` has to know. */
export type Paint = 'color' | 'image';

/**
 * A shorthand with a variable in it, as the properties it stands for. Lynx reads such a one only once it knows the
 * variable, and then has it win over every rule there is, whatever their weight and order: a button's
 * `background: var(--surface)` showed through the `background: transparent` of its quiet kind. It does so for
 * `background`, `border-color` and `margin`, and for none of the properties they stand for.
 *
 * Undefined for any other property, and for a background with a part that is neither a color nor an image for sure.
 */
function withVariableByPart(property: string, value: string, paints: ReadonlyMap<string, Paint>): Pair[] | undefined {
  if (property === 'margin') {
    return bySide(value, (side) => `margin-${side}`);
  }
  if (property === 'border-color') {
    return bySide(value, (side) => `border-${side}-color`);
  }
  return property === 'background' ? backgroundByPart(value, paints) : undefined;
}

/** One to four values, for the four sides of a box. */
function bySide(value: string, nameOf: (side: string) => string): Pair[] {
  const [top, right = top, bottom = top, left = right] = words(value);
  return [[nameOf('top'), top!], [nameOf('right'), right!], [nameOf('bottom'), bottom!], [nameOf('left'), left!]];
}

/** A `background` as its color and its image, with the image's place and size. Undefined where a part is unknown. */
function backgroundByPart(value: string, paints: ReadonlyMap<string, Paint>): Pair[] | undefined {
  const layers = commaParts(value);
  if (layers.length > 1) {
    const areImages = layers.every((layer) => words(layer).length === 1 && paintOf(layer, paints) === 'image');
    return areImages ? [['background-color', 'transparent'], ['background-image', layers.join(', ')]] : undefined;
  }

  // `center / cover`: where the image is, and how large.
  const [placed = '', size] = partsBy(/\//, value);
  let color = 'transparent';
  let image = 'none';
  let repeat: string | undefined;
  const place: string[] = [];
  for (const word of words(placed)) {
    const paint = paintOf(word, paints);
    if (paint === 'color') {
      color = word;
    } else if (paint === 'image') {
      image = word;
    } else if (/^(?:no-repeat|repeat(?:-[xy])?|space|round)$/.test(word)) {
      repeat = word;
    } else if (/^(?:left|right|top|bottom|center|-?[\d.]+(?:px|rem|em|%)?|calc\(.*\))$/.test(word)) {
      place.push(word);
    } else if (word !== 'none' && word !== 'scroll') {
      return undefined;
    }
  }
  return [
    ['background-color', color],
    ['background-image', image],
    ...(place.length === 0 ? [] : [['background-position', place.join(' ')] as const]),
    ...(size === undefined ? [] : [['background-size', size] as const]),
    ...(repeat === undefined ? [] : [['background-repeat', repeat] as const]),
  ];
}

/** Whether one word of a background is a color or an image, by its look or by what its variable holds. */
function paintOf(word: string, paints: ReadonlyMap<string, Paint>): Paint | undefined {
  const variable = /^var\(\s*(--[\w-]+)\s*(?:,(.*))?\)$/s.exec(word);
  if (variable !== null) {
    return paints.get(variable[1]!) ?? (variable[2] === undefined ? undefined : paintOf(variable[2].trim(), paints));
  }
  if (/^(?:url|(?:repeating-)?(?:linear|radial|conic)-gradient)\(/.test(word)) {
    return 'image';
  }
  return /^(?:#[\da-f]{3,8}|(?:rgba?|hsla?|color-mix)\(.*\)|transparent|black|white|currentcolor)$/is.test(word) ? 'color' : undefined;
}

/** What each variable holds in all the places that set it: a color, an image, or left out where that is not sure. */
export function paintsOf(definitions: ReadonlyMap<string, readonly string[]>): Map<string, Paint> {
  const paints = new Map<string, Paint>();
  // A variable may hold another one, so this goes on until nothing new is learned.
  for (let known = -1; known !== paints.size;) {
    known = paints.size;
    for (const [name, values] of definitions) {
      const [first, ...others] = values.map((value) => paintOf(value, paints));
      if (first !== undefined && others.every((paint) => paint === first)) {
        paints.set(name, first);
      }
    }
  }
  return paints;
}

/** The value of a variable, in Lynx's words as far as those do not depend on where it is used. */
export function nativeVariable(written: string, variables: ReadonlyMap<string, string>, mixes: ReadonlyMap<string, string>): string {
  // A text or an address is no size and no color.
  return /["']|\burl\(/.test(written) ? written : chosenSize(withPlainChoices(nativeValue(written, variables, mixes)));
}

/**
 * `width: min(100%, 420px)` as `width: 100%; max-width: 420px`, and `max()` and `clamp()` likewise. Null for any
 * property but the width and the height, and when there is none of these.
 */
function limited(side: string, value: string): Pair[] | null {
  const whole = /^(min|max|clamp)\((.*)\)$/s.exec(value);
  if (whole === null || !/^(?:width|height)$/.test(side)) {
    return null;
  }
  // A sum needs no `calc()` in here, and does outside: `min(440px, 100vw - 24px)`.
  const parts = commaParts(whole[2]!).map((text) => (/\s[-+*/]\s/.test(text) && !/^[\w-]+\(/.test(text) ? `calc(${text})` : text));
  if (whole[1] === 'clamp') {
    const [least, wanted, most] = parts;
    return [[side, wanted!], [`min-${side}`, least!], [`max-${side}`, most!]];
  }
  if (parts.length !== 2) {
    return null;
  }
  const [first, second] = parts;
  // When `min(100vw, …)` or `min(100%, …)` bounds a smaller intrinsic/calc size, use the smaller
  // expression as `width`/`height` and cap it with `max-width: 100vw` so Lynx flexbox centering
  // measures the actual box width instead of `100vw`.
  const full = /^100(?:%|vw|vh|dvh|svh|lvh|dvw|svw|lvw)$/;
  if (whole[1] === 'min' && full.test(first!) && !full.test(second!)) {
    return [[side, second!], [`max-${side}`, first!]];
  }
  return [[side, first!], [`${whole[1] === 'min' ? 'max' : 'min'}-${side}`, second!]];
}

/**
 * The gradients of a small picture that repeats, with their stops in percent: Lynx takes no lengths there, and leaves
 * the whole gradient out. `tile` is the picture's size in pixels (`background-size`), which the lengths are a part of:
 * in a tile of 20 pixels, the line of `linear-gradient(red 1px, transparent 1px)` ends at 5%.
 */
export function stopsInPercent(images: string, tile: readonly [width: number, height: number]): string {
  return images.replace(GRADIENT, (whole, sort: string, inside: string) => {
    const parts = commaParts(inside);
    const length = sort === 'linear' ? linearLength(parts[0]!, tile) : radialLength(parts[0]!, tile);
    if (length === undefined) {
      return whole;
    }
    return `${sort}-gradient(${parts.map((part) => (
      part.replace(LENGTH_OF_STOP, (_stop, size: string, unit: string) => ` ${Number(((pixelsOf(size, unit) / length) * 100).toFixed(2))}%`)
    )).join(', ')})`;
  });
}

const GRADIENT = /\b(linear|radial)-gradient\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g;

/** Where a stop is as a length, of which it may have two: `red 1px`, `red 0 10px`. */
const LENGTH_OF_STOP = /\s([\d.]+)(px|rem)(?=\s|$)/g;

function pixelsOf(size: string, unit: string): number {
  return Number(size) * (unit === 'rem' ? 16 : 1);
}

/** A stop that is so many pixels along a line, which is `across` times the box's width and `down` times its height long. */
export interface MeasuredStop {
  /** The variable that the page gives its place in percent, once it knows how large the box is (`lynx/layout/measured.ts`). */
  readonly name: string;
  readonly pixels: number;
  readonly across: number;
  readonly down: number;
}

/**
 * The gradients of a box whose size only the page knows, with a variable for each stop that is a length. `tile` is how much
 * of the box a picture takes: `[1, 1]`, or `[0.1, 0.1]` for `background-size: 10% 10%`. Radial ones stay as they are.
 */
export function stopsByBox(images: string, tile: readonly [width: number, height: number]): { readonly images: string; readonly stops: readonly MeasuredStop[] } {
  const stops = new Map<string, MeasuredStop>();
  const written = images.replace(GRADIENT, (whole, sort: string, inside: string) => {
    const parts = commaParts(inside);
    const line = sort === 'linear' ? linearParts(parts[0]!) : undefined;
    if (line === undefined) {
      return whole;
    }
    const [across, down] = [line[0] * tile[0], line[1] * tile[1]].map((part) => Number(part.toFixed(6))) as [number, number];
    return `linear-gradient(${parts.map((part) => part.replace(LENGTH_OF_STOP, (_stop, size: string, unit: string) => {
      const pixels = pixelsOf(size, unit);
      // The same place has the same name in every rule. A name takes no point.
      const name = `--aw-stop-${[pixels, across, down].join('-').replaceAll('.', '_')}`;
      stops.set(name, { name, pixels, across, down });
      // Until it is measured, at the start, where a pattern shows nothing.
      return ` var(${name}, 0%)`;
    })).join(', ')})`;
  });
  return { images: written, stops: [...stops.values()] };
}

/** How much of the width and of the height the line of a linear gradient is long, by its first part. Undefined for one to a corner. */
function linearParts(direction: string): readonly [across: number, down: number] | undefined {
  if (/^to (?:left|right)$/.test(direction)) {
    return [1, 0];
  }
  if (/^to \w+ \w+$/.test(direction)) {
    return undefined;
  }
  const degrees = Number(/^(-?[\d.]+)deg$/.exec(direction)?.[1] ?? 180);
  const angle = (degrees * Math.PI) / 180;
  return [Math.abs(Math.sin(angle)), Math.abs(Math.cos(angle))];
}

function linearLength(direction: string, [width, height]: readonly [number, number]): number | undefined {
  const parts = linearParts(direction);
  return parts === undefined ? undefined : parts[0] * width + parts[1] * height;
}

/** How far a radial gradient reaches, from its middle to the farthest corner. Undefined for one with a size of its own. */
function radialLength(shape: string, [width, height]: readonly [number, number]): number | undefined {
  const isShape = /^(?:circle|ellipse|at)\b/.test(shape);
  if ((!isShape && /^[\d.]+(?:px|%)|^(?:closest|farthest)-/.test(shape)) || /^(?:circle|ellipse) (?!at\b)/.test(shape)) {
    return undefined;
  }
  const [, x = '50', y = '50'] = /\bat ([\d.]+)% ([\d.]+)%/.exec(shape) ?? [];
  const farthest = (size: number, percent: number) => size * (Math.max(percent, 100 - percent) / 100);
  return Math.hypot(farthest(width, Number(x)), farthest(height, Number(y)));
}

/** A value with its units and colors in the words Lynx knows. */
function nativeValue(value: string, variables: ReadonlyMap<string, string>, mixes: ReadonlyMap<string, string>): string {
  const mixed = value.replace(COLOR_MIX, (mix) => {
    const variable = mixes.get(sameMix(mix));
    // Where nothing sets a color for it, the variables have none that can be mixed.
    return variable === undefined || colorOfMix(mix, variables) === null ? mix : `var(${variable})`;
  });
  return withPlainColors(mixed.replace(/([\d.]+)[dsl]v(h|w|min|max)\b/g, '$1v$2'), variables);
}

/** `rgb(255 255 255 / 0.7)` as `rgba(255, 255, 255, 0.7)`, and `color-mix()` as the color it gives. */
function withPlainColors(value: string, variables: ReadonlyMap<string, string>): string {
  return value
    .replace(/\brgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+%?)\s*)?\)/g, (_whole, red, green, blue, alpha?: string) => (
      alpha === undefined ? `rgb(${red}, ${green}, ${blue})` : `rgba(${red}, ${green}, ${blue}, ${part(alpha)})`
    ))
    .replace(COLOR_MIX, (mix) => colorOfMix(mix, variables) ?? mix);
}

/** A `color-mix(in srgb, …)`, with what it mixes. */
export const COLOR_MIX = /\bcolor-mix\(\s*in\s+[\w-]+\s*,((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g;

/** The color a `color-mix()` gives with these variables, or null when they have none for it. */
export function colorOfMix(mix: string, variables: ReadonlyMap<string, string>): string | null {
  const mixed = new RegExp(COLOR_MIX.source).exec(mix)?.[1];
  return mixed === undefined ? null : mixOf(commaParts(mixed), variables);
}

/** A mix as it is written everywhere, however its spaces were. */
export function sameMix(mix: string): string {
  return mix.replace(/\s+/g, ' ').replace(/\s*([(),])\s*/g, '$1').replace(/%\s+/g, '%');
}

interface Color {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
}

/**
 * The color two make. A variable among them counts as what `variables` has for it.
 */
function mixOf(parts: readonly string[], variables: ReadonlyMap<string, string>): string | null {
  if (parts.length !== 2) {
    return null;
  }
  const [first, second] = parts.map((text) => {
    // The share stands before the color or after it. `css-tree` leaves no space behind a bracket: `var(--paper)92%`.
    const [, before, color, after] = /^(?:([\d.]+)%\s*)?(.*?)(?:(?:\s+|(?<=\)))([\d.]+)%)?$/s.exec(text.trim())!;
    const share = before ?? after;
    return { color: colorOf(color!.trim(), variables), share: share === undefined ? undefined : Number(share) / 100 };
  }) as [{ color: Color | null; share: number | undefined }, { color: Color | null; share: number | undefined }];
  if (first.color === null || second.color === null) {
    return null;
  }

  const wanted = first.share ?? (second.share === undefined ? 0.5 : 1 - second.share);
  const total = wanted + (second.share ?? 1 - wanted);
  if (total === 0) {
    return null;
  }
  // Two shares that make more than a whole are parts of what they make. Two that make less leave the rest see-through.
  const share = wanted / total;
  const covered = first.color.alpha * share + second.color.alpha * (1 - share);
  const alpha = covered * Math.min(total, 1);
  const channel = (name: 'red' | 'green' | 'blue') => (covered === 0
    ? 0
    : Math.round((first.color![name] * first.color!.alpha * share + second.color![name] * second.color!.alpha * (1 - share)) / covered));
  return `rgba(${channel('red')}, ${channel('green')}, ${channel('blue')}, ${Math.round(alpha * 1000) / 1000})`;
}

const NAMED: Readonly<Record<string, Color>> = {
  transparent: { red: 0, green: 0, blue: 0, alpha: 0 },
  black: { red: 0, green: 0, blue: 0, alpha: 1 },
  white: { red: 255, green: 255, blue: 255, alpha: 1 },
};

function colorOf(text: string, variables: ReadonlyMap<string, string>): Color | null {
  const variable = /^var\(\s*(--[\w-]+)/.exec(text);
  if (variable !== null) {
    const value = variables.get(variable[1]!);
    return value === undefined ? null : colorOf(value, new Map([...variables].filter(([name]) => name !== variable[1])));
  }
  if (text in NAMED) {
    return NAMED[text]!;
  }

  const hex = /^#([\da-f]{3,8})$/i.exec(text)?.[1];
  if (hex !== undefined) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join('') : hex;
    const [red, green, blue, alpha = 255] = (full.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
    return { red: red!, green: green!, blue: blue!, alpha: alpha / 255 };
  }
  const numbers = /^rgba?\(([^)]*)\)$/.exec(withPlainColors(text, variables))?.[1]?.split(',').map(Number);
  return numbers === undefined || numbers.some(Number.isNaN)
    ? null
    : { red: numbers[0]!, green: numbers[1]!, blue: numbers[2]!, alpha: numbers[3] ?? 1 };
}

/** `70%` or `0.7`, as a number from 0 to 1. */
function part(text: string): string {
  return text.endsWith('%') ? String(Number(text.slice(0, -1)) / 100) : text;
}

/** The parts of a value that spaces keep apart, with what is in brackets left whole. */
export function words(value: string): string[] {
  // `css-tree`'s `generate()` can omit spaces after `)` (e.g. `calc(…)0`) or before a signed
  // second length/percentage (e.g. `translate: 0 -50%` → `0-50%`). Split outside parentheses only.
  const spaced = value.trim()
    .replace(/\)(?=[^\s),/])/g, ') ')
    .replace(/\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|(\d|%|(?:px|em|rem|vw|vh|dvh|svh|lvh|vmin|vmax|ch|ex|cm|mm|in|pt|pc))(?=-\d|-\.\d)/g, (match, unit?: string) => (
      unit === undefined ? match : `${unit} `
    ));
  return partsBy(/\s/, spaced);
}

/** A declaration's value as text. */
export function valueOf(declaration: Declaration): string {
  return generate(declaration.value);
}

/** One declaration, read from text. */
export function declarationOf([property, value]: Pair): CssNode {
  return parse(`${property}:${value}`, { context: 'declaration' });
}
