/**
 * What Lynx's CSS lacks, written with what it has. A browser takes these as they are; Lynx leaves out
 * a declaration it does not know, in silence.
 */
import { generate, parse, type CssNode, type Declaration } from 'css-tree';
import { isClipBySize } from '../shared/clips.ts';
import { filterByPart } from './css-filters.ts';
import { chosenSize, withPlainChoices } from './css-sizes.ts';
import { isEasing, withEase, withEaseNamed } from '../shared/easings.ts';
import { NO_LIMIT } from '../shared/lynx-names.ts';
import { commaParts, partsBy, words } from '../shared/value-parts.ts';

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
  'inset-block-start': ['top'],
  'inset-block-end': ['bottom'],
  ...Object.fromEntries(['width', 'style', 'color'].flatMap((part) => [
    [`border-inline-${part}`, [`border-left-${part}`, `border-right-${part}`]],
    [`border-block-${part}`, [`border-top-${part}`, `border-bottom-${part}`]],
    [`border-block-start-${part}`, [`border-top-${part}`]],
    [`border-block-end-${part}`, [`border-bottom-${part}`]],
  ])),
};

/** Those that say all of a border at once, the same for each side: `border-block: 1px solid gray`. */
const LOGICAL_BORDERS: Readonly<Record<string, readonly string[]>> = {
  'border-inline': ['border-left', 'border-right'],
  'border-block': ['border-top', 'border-bottom'],
  'border-inline-start': ['border-left'],
  'border-inline-end': ['border-right'],
  'border-block-start': ['border-top'],
  'border-block-end': ['border-bottom'],
};

/** Shorthands of two values, the second being the first when it is left out. */
const PAIRED: Readonly<Record<string, readonly [string, string]>> = {
  'place-items': ['align-items', 'justify-items'],
  'place-content': ['align-content', 'justify-content'],
  'place-self': ['align-self', 'justify-self'],
};

/** Words of a value that Lynx has another one for, which means the same here. `as` is the property that has it. */
const OTHER_WORDS: readonly { readonly of: RegExp; readonly word: RegExp; readonly with: string; readonly as?: string }[] = [
  { of: /^overflow(?:-[xy])?$/, word: /\bclip\b/g, with: 'hidden' },
  // Words for a screen reader alone, and a link that shows itself once it is reached with the keyboard.
  { of: /^clip$/, word: /^rect\((?:[01](?:px)?[\s,]*){4}\)$/, with: '0', as: 'opacity' },
  { of: /^clip$/, word: /^auto$/, with: '1', as: 'opacity' },
  // Of anything but a row of a table, which this has none of.
  { of: /^visibility$/, word: /^collapse$/, with: 'hidden' },
  // The desktop takes the word for a width, and set each letter on a line of its own.
  { of: /^letter-spacing$/, word: /^normal$/, with: '0px' },
  { of: /^(?:justify|place)-(?:content|items|self)$/, word: /\bleft\b/, with: 'start' },
  { of: /^(?:justify|place)-(?:content|items|self)$/, word: /\bright\b/, with: 'end' },
  { of: /^(?:align|justify|place)-(?:items|self)$/, word: /\bself-(start|end)\b/g, with: '$1' },
  { of: /^text-wrap(?:-mode)?$/, word: /^nowrap$/, with: 'nowrap', as: 'white-space' },
  { of: /^text-wrap(?:-mode)?$/, word: /^wrap$/, with: 'normal', as: 'white-space' },
  // A turn around one of the axes, which has a name of its own.
  { of: /^transform$/, word: /\brotate3d\(\s*(?:1\s*,\s*0\s*,\s*0)\s*,/gi, with: 'rotateX(' },
  { of: /^transform$/, word: /\brotate3d\(\s*(?:0\s*,\s*1\s*,\s*0)\s*,/gi, with: 'rotateY(' },
  { of: /^transform$/, word: /\brotate3d\(\s*(?:0\s*,\s*0\s*,\s*1)\s*,/gi, with: 'rotateZ(' },
];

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
    const at = parts.findIndex((part) => /^[a-z-]+$/.test(part) && !isEasing(part) && !/^(?:allow-discrete|normal)$/.test(part));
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

  if (property === 'accent-color' && value !== 'auto') {
    // For the controls that `lynx/styles/html.css` draws.
    return [['--aw-accent', value]];
  }
  if (/^transition(?:-property)?$/.test(property)) {
    const moved = withoutColor(value.replace(/(^|[\s,])(?:translate|rotate|scale)(?=$|[\s,])/g, '$1transform'));
    return [[property, property === 'transition' ? withEase(moved, (name) => variables.get(name)) : moved]];
  }
  if (property === 'animation') {
    return [[property, withEase(value, (name) => variables.get(name))]];
  }
  if (/^(?:transition|animation)-timing-function$/.test(property)) {
    return [[property, withEaseNamed(value)]];
  }

  if (property === 'display' && /^(?:block|flow-root|list-item|table)$/.test(value)) {
    // Lynx has a `block`, whose children are only as wide as what is in them. Its `linear` lays out as a browser's
    // block does: one under another, each as wide as the box.
    return [[property, 'linear']];
  }
  if (property === 'display' && value.startsWith('table-')) {
    // As `html.css` has the parts of a table (`elements/table/table.ts`): a class such as `hidden md:table-cell` shows one again.
    if (value === 'table-row') {
      // Its cells beside one another, which a grid that says nothing of it does not have (`stackPlainGrids`).
      return [[property, 'grid'], ['grid-auto-flow', 'column']];
    }
    return [[property, value === 'table-cell' ? 'flex' : value.startsWith('table-column') ? 'none' : 'linear']];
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
  if (/^(?:min-|max-)?width$/.test(property) && value === 'min-content') {
    // Lynx has none, and made it as wide as there is room.
    return [[property, 'fit-content']];
  }
  if (/^(?:-webkit-)?line-clamp$|^-webkit-box-orient$/.test(property)) {
    // The page tells the text how many lines it has (`Flow.limitLines`).
    return /clamp$/.test(property) && /^\d+$/.test(value) ? [['text-overflow', 'ellipsis'], ['overflow', 'hidden']] : [];
  }
  if (property === 'display' && value === '-webkit-box') {
    return [[property, 'linear']];
  }
  if (property === 'display' && value === 'inline-grid') {
    return [[property, 'grid']];
  }

  const other = OTHER_WORDS.find(({ of, word }) => of.test(property) && value.search(word) !== -1);
  if (other !== undefined) {
    return nativeDeclarations(other.as ?? property, value.replace(other.word, other.with), variables, mixes, paints);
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

  if (property === 'background' && /(?:^|[\s,)])text(?=$|[\s,])/.test(value)) {
    // A gradient for the words. Lynx has this only as a property of its own, and a build that makes the CSS short puts it in here.
    const plain = commaParts(value).map((layer) => words(layer).filter((word) => word !== 'text').join(' ')).join(', ');
    return [...nativeDeclarations(property, plain, variables, mixes, paints), ['background-clip', 'text']];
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

  if (property === 'filter') {
    return filterByPart(value);
  }
  if (/^text-decoration(?:-style)?$/.test(property) && /\b(?:dotted|wavy)\b/.test(value)) {
    // The desktop draws no line at all for these two. A phone's page sets the variables (`pageVariables`, `lynx/layout/sticky.ts`).
    return [[property, value.replace(/\b(dotted|wavy)\b/g, 'var(--aw-$1, dashed)')]];
  }
  if (/^(?:-webkit-)?clip-path$/.test(property)) {
    // One by the size of its box the page writes (`lynx/layout/clips.ts`).
    return [['clip-path', isClipBySize(value) ? 'none' : value]];
  }
  if (/^container(?:-type|-name)?$/.test(property)) {
    return [];
  }
  if (property === 'background-attachment') {
    // A box of Lynx's takes its picture along. With a word for another way, it had none.
    return [];
  }
  if (/^background(?:-image)?$/.test(property) && /(?:^|[\s,)])(?:fixed|local)(?=$|[\s,])/.test(value)) {
    const plain = commaParts(value).map((layer) => words(layer).filter((word) => word !== 'fixed' && word !== 'local').join(' ')).join(', ');
    return nativeDeclarations(property, plain, variables, mixes, paints);
  }

  if (property === 'inset') {
    return bySide(value, (side) => side);
  }
  const paired = PAIRED[property];
  if (paired !== undefined) {
    const [first, second = first] = words(value);
    return [[paired[0], first!], [paired[1], second!]];
  }
  const borders = LOGICAL_BORDERS[property];
  if (borders !== undefined) {
    return borders.map((side) => [side, value] as const);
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
  return /["']|\burl\(/.test(written) ? written : withEaseNamed(chosenSize(withPlainChoices(nativeValue(written, variables, mixes))));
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

/** A declaration's value as text. */
export function valueOf(declaration: Declaration): string {
  return generate(declaration.value);
}

/** One declaration, read from text. */
export function declarationOf([property, value]: Pair): CssNode {
  return parse(`${property}:${value}`, { context: 'declaration' });
}
