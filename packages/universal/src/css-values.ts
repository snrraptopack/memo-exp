/**
 * What Lynx's CSS lacks, written with what it has. A browser takes these as they are; Lynx leaves out
 * a declaration it does not know, in silence.
 */
import { generate, parse, type CssNode, type Declaration } from 'css-tree';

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
): Pair[] {
  const value = nativeValue(written, variables, mixes);

  // `translate`, `rotate` and `scale` by themselves are a `transform` here. An element with two of them keeps the last.
  if (/^(?:translate|rotate|scale)$/.test(property) && value !== 'none') {
    return [['transform', `${property}(${words(value).join(', ')})`]];
  }
  if (property === 'accent-color' && value !== 'auto') {
    // For the controls that `lynx/html.css` draws.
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
    return [[property, '100000px']];
  }
  if (property === 'aspect-ratio' && value === 'auto') {
    // Likewise. This is what it has for "none" itself.
    return [[property, '-1']];
  }
  if (/\dch\b/.test(value)) {
    // How wide the font's "0" is, which Lynx does not tell. In most fonts that is about 0.6 of the size of the letters.
    const wide = value.replace(/([\d.]+)ch\b/g, (_whole, count: string) => `${Math.round(Number(count) * 600) / 1000}em`);
    return nativeDeclarations(property, wide, variables, mixes);
  }
  if (property === 'display' && /^inline(?:-block)?$/.test(value)) {
    // Lynx passes over these, and a label with `display: none` stayed hidden where a wider window says `inline`. Which
    // boxes stand in a line is worked out by the page (`lynx/flow.ts`), so here it only has to be shown.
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
    // A build that makes the CSS short writes `grid-row: 1; grid-column: 1` as `grid-area: 1 / 1`.
    const [row, column, rowEnd, columnEnd] = value.split('/').map((part) => part.trim());
    return ([['grid-row-start', row], ['grid-column-start', column], ['grid-row-end', rowEnd], ['grid-column-end', columnEnd]] as const)
      .flatMap(([side, line]) => (line === undefined ? [] : [[side, line] as const]));
  }

  if (property === 'outline' && /^(?:none|0(?:px)?)$/.test(value)) {
    // Lynx passes over `outline: none`, and an outline another rule gives would stay.
    return [['outline', '0px solid transparent']];
  }

  if (property === 'padding' || property === 'margin') {
    if (value.includes('calc(')) {
      const [top, right = top, bottom = top, left = right] = words(value);
      return [
        [`${property}-top`, top!],
        [`${property}-right`, right!],
        [`${property}-bottom`, bottom!],
        [`${property}-left`, left!],
      ];
    }
  }

  if (property === 'inset') {
    const [top, right = top, bottom = top, left = right] = words(value);
    return [['top', top!], ['right', right!], ['bottom', bottom!], ['left', left!]];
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
  return limited(property, value) ?? [[property, value]];
}

/**
 * `width: min(100%, 420px)` as `width: 100%; max-width: 420px`, and `max()` and `clamp()` likewise. Any
 * other property gets the one length that suits a phone. Null when there is none of these.
 */
function limited(property: string, value: string): Pair[] | null {
  const whole = /^(min|max|clamp)\((.*)\)$/s.exec(value);
  if (whole === null) {
    return null;
  }
  // A sum needs no `calc()` in here, and does outside: `min(440px, 100vw - 24px)`.
  const parts = commaParts(whole[2]!).map((text) => (/\s[-+*/]\s/.test(text) && !/^[\w-]+\(/.test(text) ? `calc(${text})` : text));
  // Lengths alone Lynx compares itself, but not with a share of the parent among them.
  if (whole[1] !== 'clamp' && parts.every((part) => /^[\d.]+(?:px|rem|em)$/.test(part))) {
    return null;
  }

  const side = /^(?:width|height)$/.test(property) ? property : undefined;
  if (whole[1] === 'clamp') {
    const [least, wanted, most] = parts;
    return side === undefined ? [[property, least!]] : [[side, wanted!], [`min-${side}`, least!], [`max-${side}`, most!]];
  }
  const [first, second] = parts.length === 2 ? parts : [value, value];
  const fixed = parts.find((part) => /^[\d.]+(?:px|rem|em)$/.test(part)) ?? first!;
  if (side === undefined) {
    return [[property, fixed]];
  }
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
    const inPercent = parts.map((part) => (
      part.replace(/\s([\d.]+)px$/, (_stop, pixels: string) => ` ${Number(((Number(pixels) / length) * 100).toFixed(2))}%`)
    ));
    return `${sort}-gradient(${inPercent.join(', ')})`;
  });
}

const GRADIENT = /\b(linear|radial)-gradient\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g;

/** How long the line of a linear gradient is, by its first part. Undefined for one to a corner. */
function linearLength(direction: string, [width, height]: readonly [number, number]): number | undefined {
  if (/^to (?:left|right)$/.test(direction)) {
    return width;
  }
  if (/^to \w+ \w+$/.test(direction)) {
    return undefined;
  }
  const degrees = Number(/^(-?[\d.]+)deg$/.exec(direction)?.[1] ?? 180);
  const angle = (degrees * Math.PI) / 180;
  return Math.abs(width * Math.sin(angle)) + Math.abs(height * Math.cos(angle));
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
  return mix.replace(/\s+/g, ' ').replace(/\s*([(),])\s*/g, '$1');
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
    const share = /\s([\d.]+)%\s*$/.exec(text);
    return { color: colorOf(text.replace(/\s[\d.]+%\s*$/, '').trim(), variables), share: share === null ? undefined : Number(share[1]) / 100 };
  }) as [{ color: Color | null; share: number | undefined }, { color: Color | null; share: number | undefined }];
  if (first.color === null || second.color === null) {
    return null;
  }

  const share = first.share ?? (second.share === undefined ? 0.5 : 1 - second.share);
  const alpha = first.color.alpha * share + second.color.alpha * (1 - share);
  const channel = (name: 'red' | 'green' | 'blue') => (alpha === 0
    ? 0
    : Math.round((first.color![name] * first.color!.alpha * share + second.color![name] * second.color!.alpha * (1 - share)) / alpha));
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
function words(value: string): string[] {
  // `css-tree`'s `generate()` can omit spaces after `)` (e.g. `calc(…)0`) or before a signed
  // second length/percentage (e.g. `translate: 0 -50%` → `0-50%`). Split outside parentheses only.
  const spaced = value.trim()
    .replace(/\)(?=[^\s),/])/g, ') ')
    .replace(/\((?:[^()]|\([^()]*\))*\)|(\d|%|(?:px|em|rem|vw|vh|dvh|svh|lvh|vmin|vmax|ch|ex|cm|mm|in|pt|pc))(?=-\d|-\.\d)/g, (match, unit?: string) => (
      unit === undefined ? match : `${unit} `
    ));
  return spaced.match(/(?:[^\s(]|\((?:[^()]|\([^()]*\))*\))+/g) ?? [];
}

/** The same for commas. */
function commaParts(value: string): string[] {
  return (value.match(/(?:[^,(]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))+/g) ?? []).map((text) => text.trim());
}

/** A declaration's value as text. */
export function valueOf(declaration: Declaration): string {
  return generate(declaration.value);
}

/** One declaration, read from text. */
export function declarationOf([property, value]: Pair): CssNode {
  return parse(`${property}:${value}`, { context: 'declaration' });
}
