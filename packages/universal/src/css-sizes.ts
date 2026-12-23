/**
 * Sizes that a style has the browser choose: `min()`, `max()` and `clamp()`. Lynx has none of the three, not even for
 * plain lengths, and leaves out a declaration with one in it. So the choice is made here:
 *
 * - Between plain lengths, once and for all: `min(50px, 3rem)` is `3rem`.
 * - Between a length and a size that grows with the window, for each width of the window it may have, in `@media`
 *   (`growWithWindow`). This holds for a variable too, which is where an app keeps the sizes of its headings.
 * - Any other gets the one length that suits a phone (`chosenSize`).
 *
 * A `rem` is 16 pixels, as on a page whose own letters have the size a browser gives them.
 */
import { generate, parse, walk, type CssNode, type List, type ListItem } from 'css-tree';

/** A `min()`, `max()` or `clamp()`, with what it chooses from. */
const CHOICE = /(?<![\w-])(min|max|clamp)\(((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*)\)/g;

/** A length as a share of the window, and what is added to it: `1.6rem + 2vw` is 25.6 pixels and 2 of `vw`. */
interface Sum {
  readonly pixels: number;
  readonly vw: number;
  readonly vh: number;
  /** For a number without a unit, which may only multiply or divide. */
  readonly isNumber: boolean;
}

const TOKEN = /\s*(?:(\d*\.?\d+(?:e[+-]?\d+)?)([a-z%]*)|(calc)?\(|([-+*/)]))/iy;

/**
 * What a length comes to, or null for one that is no such sum: a variable, an `em`. A percentage is none either, but
 * where `ofWidth` says so it counts as that part of the window's width.
 */
function sumOf(text: string, ofWidth = false): Sum | null {
  let at = 0;

  function next(): RegExpExecArray | null {
    TOKEN.lastIndex = at;
    const token = TOKEN.exec(text);
    at = token === null ? at : TOKEN.lastIndex;
    return token;
  }

  /** The operator that comes next, if it is one of these. */
  function operator(among: string): string | undefined {
    const before = at;
    const sign = next()?.[4];
    if (sign !== undefined && among.includes(sign)) {
      return sign;
    }
    at = before;
    return undefined;
  }

  function single(): Sum | null {
    const sign = operator('-+');
    if (sign !== undefined) {
      const value = single();
      return value === null ? null : scaled(value, sign === '-' ? -1 : 1);
    }
    const token = next();
    if (token === null || token[4] !== undefined) {
      return null;
    }
    if (token[1] === undefined) {
      const inside = sum();
      return operator(')') === undefined ? null : inside;
    }
    const unit = token[2]!.toLowerCase();
    return lengthOf(Number(token[1]), ofWidth && unit === '%' ? 'vw' : unit);
  }

  function product(): Sum | null {
    let left = single();
    for (let sign = operator('*/'); left !== null && sign !== undefined; sign = operator('*/')) {
      const right = single();
      if (right === null || (sign === '/' && !right.isNumber) || (!right.isNumber && !left.isNumber)) {
        return null;
      }
      if (sign === '/') {
        left = scaled(left, 1 / right.pixels);
      } else {
        left = right.isNumber ? scaled(left, right.pixels) : scaled(right, left.pixels);
      }
    }
    return left;
  }

  function sum(): Sum | null {
    let left = product();
    for (let sign = operator('-+'); left !== null && sign !== undefined; sign = operator('-+')) {
      const right = product();
      if (right === null || right.isNumber !== left.isNumber) {
        return null;
      }
      const added: Sum = scaled(right, sign === '-' ? -1 : 1);
      left = { pixels: left.pixels + added.pixels, vw: left.vw + added.vw, vh: left.vh + added.vh, isNumber: left.isNumber };
    }
    return left;
  }

  const whole = sum();
  return whole === null || text.slice(at).trim() !== '' ? null : whole;
}

function scaled(sum: Sum, by: number): Sum {
  return { pixels: sum.pixels * by, vw: sum.vw * by, vh: sum.vh * by, isNumber: sum.isNumber };
}

function lengthOf(size: number, unit: string): Sum | null {
  const sum: Sum = { pixels: 0, vw: 0, vh: 0, isNumber: false };
  if (unit === '') {
    return { ...sum, pixels: size, isNumber: true };
  }
  if (unit === 'px' || unit === 'rem') {
    return { ...sum, pixels: size * (unit === 'px' ? 1 : 16) };
  }
  const share = /^[dsl]?(vw|vh)$/.exec(unit)?.[1] as 'vw' | 'vh' | undefined;
  return share === undefined ? null : { ...sum, [share]: size };
}

/** Whether a sum is the same in every window. A bare 0 is a length too. */
function isPlain(sum: Sum | null): sum is Sum {
  return sum !== null && sum.vw === 0 && sum.vh === 0 && (!sum.isNumber || sum.pixels === 0);
}

/** The parts of `value` that `separator` keeps apart, with what is in brackets or in quotes left whole. */
export function partsBy(separator: RegExp, value: string): string[] {
  const parts = [''];
  let depth = 0;
  let quote: string | undefined;
  for (const letter of value) {
    if (quote === undefined && depth === 0 && separator.test(letter)) {
      parts.push('');
      continue;
    }
    if (letter === '"' || letter === "'") {
      quote = quote === undefined ? letter : quote === letter ? undefined : quote;
    } else if (quote === undefined) {
      depth += letter === '(' ? 1 : letter === ')' ? -1 : 0;
    }
    parts[parts.length - 1] += letter;
  }
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

export function commaParts(value: string): string[] {
  return partsBy(/,/, value);
}

/** A sum needs no `calc()` within a `min()`, and does outside: `min(440px, 100vw - 24px)`. */
function aloneAs(text: string): string {
  return /\s[-+*/]\s|[*/]/.test(text) && !/^[\w-]+\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)$/.test(text) ? `calc(${text})` : text;
}

/** `value` with each choice between plain lengths made. The other choices stay. */
export function withPlainChoices(value: string): string {
  if (!value.includes('(')) {
    return value;
  }
  return value.replace(CHOICE, (whole, sort: string, inside: string) => {
    const parts = commaParts(withPlainChoices(inside));
    const sums = parts.map((part) => sumOf(part));
    if (parts.length === 0 || !sums.every(isPlain)) {
      return whole;
    }
    const pixels = sums.map((sum) => sum!.pixels);
    if (sort !== 'clamp') {
      return aloneAs(parts[pixels.indexOf(Math[sort as 'min' | 'max'](...pixels))]!);
    }
    if (parts.length !== 3) {
      return whole;
    }
    // Where the two limits contradict each other, the least wins.
    const chosen = Math.max(pixels[0]!, Math.min(pixels[1]!, pixels[2]!));
    return aloneAs(parts[pixels.indexOf(chosen)]!);
  });
}

/**
 * `value` with every choice made that is still in it, for a phone: the least of a `clamp()`, and of the others the
 * length that is no share of something else.
 */
export function chosenSize(value: string): string {
  return value.replace(CHOICE, (_whole, sort: string, inside: string) => {
    const parts = commaParts(inside);
    const chosen = sort === 'clamp' ? parts[0]! : parts.find((part) => /^[\d.]+(?:px|rem|em)$/.test(part)) ?? parts[0]!;
    return aloneAs(chosenSize(chosen));
  });
}

/** The properties whose percentages are a part of the width of the box around. */
const PART_OF_WIDTH = /^(?:(?:min|max)-width|(?:padding|margin)(?:-.+)?)$/;

/** A size that grows with the window, between two that do not. */
interface Growing {
  readonly side: 'width' | 'height';
  /** What it is in a window this wide (or high), in pixels. */
  sizeAt(window: number): string;
  /** Where it changes from one to the next. */
  readonly turns: readonly number[];
}

/** What a `min()`, `max()` or `clamp()` is in each window. Null for one that this cannot tell of. */
function growing(sort: string, inside: string, ofWidth: boolean): Growing | null {
  const parts = commaParts(inside);
  const sums = parts.map((part) => sumOf(part, ofWidth));
  const at = sort === 'clamp' ? 1 : sums.findIndex((sum) => !isPlain(sum));
  const wanted = sums[at];
  if (wanted == null || parts.length !== (sort === 'clamp' ? 3 : 2) || sums.some((sum, index) => index !== at && !isPlain(sum))) {
    return null;
  }
  const side = wanted.vh === 0 ? 'width' : 'height';
  const share = side === 'width' ? wanted.vw : wanted.vh;
  if (share <= 0 || (wanted.vw !== 0 && wanted.vh !== 0)) {
    return null;
  }

  const reaches = (index: number) => Number((((sums[index]!.pixels - wanted.pixels) * 100) / share).toFixed(2));
  const leastAt = sort === 'clamp' ? 0 : sort === 'max' ? 1 - at : undefined;
  const mostAt = sort === 'clamp' ? 2 : sort === 'min' ? 1 - at : undefined;
  const from = leastAt === undefined ? 0 : reaches(leastAt);
  const to = mostAt === undefined ? Infinity : Math.max(from, reaches(mostAt));
  return {
    side,
    turns: [from, to].filter((turn) => turn > 0 && turn !== Infinity),
    sizeAt(window) {
      if (window < from) {
        return aloneAs(parts[leastAt!]!);
      }
      // Where the two limits contradict each other, the least wins.
      const isMost = window >= to;
      const least = isMost && leastAt !== undefined && sums[leastAt]!.pixels > sums[mostAt!]!.pixels;
      return aloneAs(parts[least ? leastAt : isMost ? mostAt! : at]!);
    },
  };
}

/**
 * The value a declaration has in each window: first in the smallest, then from each width (or height) on at which some
 * size in it changes. Null when none in it grows with the window.
 *
 * `ofWidth`: a percentage in it is a part of the width of the box around. That width is not known here, only that it is
 * at most the window's. So `max-width: min(78%, 34rem)` is 78% until 78% of the window is 34rem.
 */
export function sizesByWindow(
  value: string,
  ofWidth = false,
): { readonly side: 'width' | 'height'; readonly sizes: readonly { readonly from: number; readonly value: string }[] } | null {
  const found = [...value.matchAll(CHOICE)].flatMap(([, sort, inside]) => growing(sort!, inside!, ofWidth) ?? []);
  const side = found[0]?.side;
  if (side === undefined) {
    return null;
  }
  const turns = [...new Set([0, ...found.filter((one) => one.side === side).flatMap((one) => one.turns)])].sort((one, other) => one - other);
  const sizes = turns.map((from) => ({
    from,
    // One that grows with the window's other side has its size for the smallest: a declaration cannot follow both.
    value: value.replace(CHOICE, (whole, sort: string, inside: string) => {
      const size = growing(sort, inside, ofWidth);
      return size === null ? whole : size.sizeAt(size.side === side ? from : 0);
    }),
  }));
  return { side, sizes };
}

/**
 * Write a size that grows with the window as the smallest size, then in windows wide enough for more a part of their
 * width, and from some width on the largest:
 *
 *     font-size: clamp(2rem, 1rem + 5vw, 4rem)   →   font-size: 2rem
 *                                                    @media (min-width: 320px) { font-size: calc(1rem + 5vw) }
 *                                                    @media (min-width: 960px) { font-size: 4rem }
 */
export function growWithWindow(ast: CssNode): void {
  const added: { readonly list: List<CssNode>; readonly after: ListItem<CssNode>; readonly css: string }[] = [];
  let outer: { readonly item: ListItem<CssNode>; readonly list: List<CssNode>; readonly query: string } | undefined;
  let inKeyframes = false;

  walk(ast, {
    enter(node: CssNode, item: ListItem<CssNode> | null, list: List<CssNode> | null) {
      if (node.type === 'Atrule' && item !== null && list !== null) {
        if (node.name === 'media') {
          outer = { item, list, query: node.prelude === null ? '' : generate(node.prelude) };
        }
        inKeyframes ||= node.name.endsWith('keyframes');
      }
      // A query of several, `print, (width > 9px)`, is not put together with another. Nor is a step of an animation.
      if (node.type !== 'Rule' || item === null || list === null || inKeyframes || outer?.query.includes(',') === true) {
        return;
      }
      node.block.children.forEach((declaration) => {
        // A width and a height have limits of their own for this (`limited` in `css-values.ts`).
        if (declaration.type !== 'Declaration' || /^(?:width|height)$/.test(declaration.property)) {
          return;
        }
        const byWindow = sizesByWindow(withPlainChoices(generate(declaration.value)), PART_OF_WIDTH.test(declaration.property));
        if (byWindow === null) {
          return;
        }
        const [smallest, ...larger] = byWindow.sizes;
        const important = declaration.important === false ? '' : '!important';
        for (const { from, value } of larger) {
          const query = `${outer === undefined || outer.query === '' ? '' : `${outer.query} and `}(min-${byWindow.side}: ${from}px)`;
          added.push({
            list: outer?.list ?? list,
            after: outer?.item ?? item,
            css: `@media ${query}{${generate(node.prelude)}{${declaration.property}:${value}${important}}}`,
          });
        }
        const written = parse(`${declaration.property}:${smallest!.value}`, { context: 'declaration' });
        if (written.type === 'Declaration') {
          declaration.value = written.value;
        }
      });
    },
    leave(node: CssNode) {
      if (node.type === 'Atrule') {
        if (node.name === 'media') {
          outer = undefined;
        }
        inKeyframes &&= !node.name.endsWith('keyframes');
      }
    },
  });

  // The last first, as each goes right after its rule.
  for (const { list, after, css } of added.reverse()) {
    const sheet = parse(css);
    if (sheet.type === 'StyleSheet' && sheet.children.first !== null) {
      list.insert(list.createItem(sheet.children.first), after.next);
    }
  }
}
