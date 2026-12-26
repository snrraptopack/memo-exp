/**
 * What a `calc()` comes to, with its `min()`, `max()`, `clamp()`, `sin()` and the like: `calc(2 * 80ms)` is `160ms`.
 *
 * Lynx works a sum out for a length alone. For an `opacity`, an angle or a time it has none, and a style with one is left
 * out. So the build works out the ones that never change (`src/css/css-sums.ts`), and the page those with a variable in
 * them (`lynx/styles/live-styles.ts`).
 */

interface Amount {
  readonly size: number;
  /** Empty for a plain number. An angle is in `deg` and a time in `ms`. */
  readonly unit: string;
}

const SAME: Readonly<Record<string, readonly [unit: string, times: number]>> = {
  s: ['ms', 1000],
  turn: ['deg', 360],
  rad: ['deg', 180 / Math.PI],
  grad: ['deg', 0.9],
};

const PART = /\s*(?:((?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z%]*)|([a-z][\w-]*)(\()?|([-+*/(),]))/iy;

type Part = { readonly amount: Amount } | { readonly name: string; readonly opens: boolean } | { readonly sign: string };

/** A sum worked out: `1.2`, `40deg`, `160ms`. Undefined where only a browser could, as for `50% + 10px`. */
export function workOut(sum: string): string | undefined {
  try {
    const parts = partsOf(sum);
    const reader = { parts, at: 0 };
    const { size, unit } = readSum(reader);
    return reader.at === parts.length && Number.isFinite(size) ? `${Number(size.toFixed(4)) + 0}${unit}` : undefined;
  } catch {
    // Not a sum of what is known here.
    return undefined;
  }
}

interface Reader {
  readonly parts: readonly Part[];
  at: number;
}

function partsOf(text: string): Part[] {
  const parts: Part[] = [];
  PART.lastIndex = 0;
  while (PART.lastIndex < text.trimEnd().length) {
    const found = PART.exec(text);
    if (found === null) {
      throw new Error('Not a sum.');
    }
    const [, size, unit = '', name, opens, sign] = found;
    if (size !== undefined) {
      const [plain, times] = SAME[unit] ?? [unit, 1];
      parts.push({ amount: { size: Number(size) * times, unit: plain } });
    } else {
      parts.push(name === undefined ? { sign: sign! } : { name: name.toLowerCase(), opens: opens !== undefined });
    }
  }
  return parts;
}

/** Whether `sign` is next, and step over it then. */
function takes(reader: Reader, ...signs: readonly string[]): string | undefined {
  const next = reader.parts[reader.at];
  if (next !== undefined && 'sign' in next && signs.includes(next.sign)) {
    reader.at++;
    return next.sign;
  }
  return undefined;
}

function readSum(reader: Reader): Amount {
  let sum = readProduct(reader);
  for (let sign = takes(reader, '+', '-'); sign !== undefined; sign = takes(reader, '+', '-')) {
    const next = readProduct(reader);
    const unit = sameUnit([sum, next]);
    sum = { size: sum.size + (sign === '+' ? next.size : -next.size), unit };
  }
  return sum;
}

function readProduct(reader: Reader): Amount {
  let product = readOne(reader);
  for (let sign = takes(reader, '*', '/'); sign !== undefined; sign = takes(reader, '*', '/')) {
    const next = readOne(reader);
    if (sign === '*') {
      if (product.unit !== '' && next.unit !== '') {
        throw new Error('Two units.');
      }
      product = { size: product.size * next.size, unit: product.unit || next.unit };
    } else {
      if (next.unit !== '' && next.unit !== product.unit) {
        throw new Error('Two units.');
      }
      product = { size: product.size / next.size, unit: next.unit === '' ? product.unit : '' };
    }
  }
  return product;
}

function readOne(reader: Reader): Amount {
  const sign = takes(reader, '-', '+');
  if (sign !== undefined) {
    const { size, unit } = readOne(reader);
    return { size: sign === '-' ? -size : size, unit };
  }
  if (takes(reader, '(') !== undefined) {
    const inside = readSum(reader);
    close(reader);
    return inside;
  }
  const part = reader.parts[reader.at++];
  if (part !== undefined && 'amount' in part) {
    return part.amount;
  }
  if (part === undefined || !('name' in part)) {
    throw new Error('Not a sum.');
  }
  if (!part.opens) {
    if (part.name === 'pi') {
      return { size: Math.PI, unit: '' };
    }
    throw new Error('An unknown name.');
  }
  const values = [readSum(reader)];
  while (takes(reader, ',') !== undefined) {
    values.push(readSum(reader));
  }
  close(reader);
  return callOf(part.name, values);
}

function close(reader: Reader): void {
  if (takes(reader, ')') === undefined) {
    throw new Error('Not closed.');
  }
}

/** The unit that all have. A zero has any. */
function sameUnit(amounts: readonly Amount[]): string {
  const units = new Set(amounts.filter(({ size, unit }) => size !== 0 || unit !== '').map(({ unit }) => unit));
  if (units.size > 1) {
    throw new Error('Two units.');
  }
  return [...units][0] ?? '';
}

function callOf(name: string, values: readonly Amount[]): Amount {
  const [first, second, third] = values as [Amount, Amount | undefined, Amount | undefined];
  const sizes = values.map(({ size }) => size);
  const radians = first.unit === 'deg' ? (first.size * Math.PI) / 180 : first.size;
  switch (name) {
    case 'calc': return first;
    case 'min': return { size: Math.min(...sizes), unit: sameUnit(values) };
    case 'max': return { size: Math.max(...sizes), unit: sameUnit(values) };
    case 'clamp': return { size: Math.max(first.size, Math.min(second!.size, third!.size)), unit: sameUnit(values) };
    case 'abs': return { size: Math.abs(first.size), unit: first.unit };
    case 'sign': return { size: Math.sign(first.size), unit: '' };
    case 'sin': return { size: Math.sin(radians), unit: '' };
    case 'cos': return { size: Math.cos(radians), unit: '' };
    case 'tan': return { size: Math.tan(radians), unit: '' };
    case 'sqrt': return { size: Math.sqrt(first.size), unit: '' };
    case 'pow': return { size: first.size ** second!.size, unit: '' };
    case 'mod': return { size: first.size - second!.size * Math.floor(first.size / second!.size), unit: sameUnit(values) };
    case 'rem': return { size: first.size % second!.size, unit: sameUnit(values) };
    case 'round': return { size: Math.round(first.size / (second?.size ?? 1)) * (second?.size ?? 1), unit: sameUnit(values) };
    default: throw new Error('An unknown name.');
  }
}

// ---- Where they stand in a style -----------------------------------------------------------------

const BEYOND = 'abs|sign|sin|cos|tan|sqrt|pow|mod|rem|round';
/** The names of all that is a sum, for a pattern. Lynx's own `calc()` has nothing for those of `BEYOND`. */
export const SUMS = `calc|min|max|clamp|${BEYOND}`;
const BEYOND_LYNX = new RegExp(`(?<![\\w-])(?:${BEYOND})\\(`);
const OPENS_SUM = new RegExp(`(?<![\\w-])(?:${SUMS})\\(`, 'g');
const IS_SUM = new RegExp(`^(?:${SUMS})$`);
/** The properties that take a number or a time. */
const NUMBERS = /^(?:opacity|z-index|order|flex(?:-grow|-shrink)?|font-weight|line-height|aspect-ratio|filter|grid-(?:row|column).*|(?:animation|transition)(?:-delay|-duration|-iteration-count)?|scale|rotate)$/;
/** What takes them in any property: a turn, and the parts of a color. The stops of a gradient are in `gradients.ts`. */
const TAKES_NUMBERS = /^(?:rotate|scale|skew)|^(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?$/;

/** A piece of a value: a sum, or what stands between two. */
export interface ValuePiece {
  readonly text: string;
  readonly isSum: boolean;
}

/** `value` in pieces, each sum by itself, with what is in it. */
export function sumsIn(value: string): ValuePiece[] {
  const pieces: ValuePiece[] = [];
  let done = 0;
  for (const { index } of value.matchAll(OPENS_SUM)) {
    if (index < done) {
      // In the one before.
      continue;
    }
    const end = endOf(value, value.indexOf('(', index));
    pieces.push({ text: value.slice(done, index), isSum: false }, { text: value.slice(index, end), isSum: true });
    done = end;
  }
  return [...pieces, { text: value.slice(done), isSum: false }];
}

/** Whether `text` has a sum anywhere in it. */
export function hasSum(text: string): boolean {
  return text.includes('(') && text.search(OPENS_SUM) !== -1;
}

/**
 * What a variable holds, as it is written behind `before`. In a sum it counts as one part: `calc(2 * var(--a))` with
 * `1px + 2px` in it is `calc(2 * (1px + 2px))`. Anywhere else it stands as it is: `translate(var(--at))`, `rgb(var(--ink))`.
 */
export function asPart(value: string, before: string): string {
  const isWhole = !/\s[-+]\s|[*/]/.test(value) || (/^[\w-]*\(/.test(value) && endOf(value, value.indexOf('(')) === value.length);
  return isWhole || !IS_SUM.test(functionAt(before)) ? value : `(${value})`;
}

/** `text` with each sum in it worked out, as far as that can be done here. */
export function withSumsWorkedOut(text: string): string {
  return sumsIn(text).map((piece) => (piece.isSum ? workOut(piece.text) ?? piece.text : piece.text)).join('');
}

/** Behind the bracket that closes the one at `open`. */
export function endOf(text: string, open: number): number {
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if (text[at] === '(') {
      depth++;
    } else if (text[at] === ')' && --depth === 0) {
      return at + 1;
    }
  }
  return text.length;
}

/** Whether Lynx has nothing for a sum here: `before` is what the value of `property` says ahead of it. */
export function isLostSum(property: string, before: string, sum: string): boolean {
  const inside = functionAt(before);
  if (/-gradient$/.test(inside)) {
    // Its direction or the place of a stop, which `gradients.ts` writes.
    return false;
  }
  return NUMBERS.test(property) || BEYOND_LYNX.test(sum) || TAKES_NUMBERS.test(inside);
}

/**
 * The function that a value is still in where `before` ends, empty for none: `hsl` for `red, hsl(calc(1 * 2) `. Brackets
 * alone are a part of the one around them.
 */
function functionAt(before: string): string {
  const open: string[] = [];
  for (const [, name, sign] of before.matchAll(/([\w-]*)([()])/g)) {
    if (sign === '(') {
      open.push(name!);
    } else {
      open.pop();
    }
  }
  return open.findLast((name) => name !== '') ?? '';
}
