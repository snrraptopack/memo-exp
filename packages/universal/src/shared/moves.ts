/**
 * `translate`, `rotate` and `scale`, which Lynx does not know. A browser puts them before the `transform` of the same
 * element, in this order, so here they are written into that one:
 *
 *     rotate: 6deg; scale: 1.2; transform: skewX(4deg)   →   transform: rotate(6deg) scale(1.2) skewX(4deg)
 *
 * The build does it for the rules of an app (`src/css/css-moves.ts`), and the page for an element's own `style` and for
 * `element.animate()` (`lynx/styles/own-moves.ts`).
 */

/** What moves an element, in the order a browser does it. */
export const MOVES = ['translate', 'rotate', 'scale', 'transform'] as const;

export type Move = (typeof MOVES)[number];

/** What is said of each, as CSS has it: `{ translate: '0 -50%', scale: '1.2' }`. */
export type Moves = { readonly [name in Move]?: string };

/** Whether a property is one of the three that Lynx lacks. */
export function isOwnMove(name: string): name is Exclude<Move, 'transform'> {
  return name === 'translate' || name === 'rotate' || name === 'scale';
}

/** A value's parts, by the spaces that are not in brackets. */
function partsOf(value: string): string[] {
  return value.trim().match(/(?:[^\s()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))+/g) ?? [];
}

/** `120%` as `1.2`. */
function asNumber(size: string): string {
  return /^[-+.\d]+%$/.test(size) ? String(Number((parseFloat(size) / 100).toFixed(4))) : size;
}

/** One of them as what a `transform` calls it. Empty where it moves nothing. */
function asFunction(name: Move, value: string): string {
  if (/^(?:none|initial|unset|revert)?$/.test(value.trim())) {
    return '';
  }
  if (name === 'transform') {
    return value.trim();
  }
  const parts = partsOf(value);
  if (name === 'translate') {
    return parts.length === 3 ? `translate3d(${parts.join(', ')})` : `translate(${parts.join(', ')})`;
  }
  if (name === 'scale') {
    // The third is for the depth, which a page here has none of.
    return `scale(${parts.slice(0, 2).map(asNumber).join(', ')})`;
  }

  const angle = parts.at(-1)!;
  // `y 40deg`, or `0 1 0 40deg`.
  const axis = parts.length === 4 ? 'xyz'[parts.slice(0, 3).findIndex((part) => Number(part) !== 0)] : parts.length === 2 ? parts[0] : 'z';
  return axis === 'x' || axis === 'y' ? `rotate${axis.toUpperCase()}(${angle})` : `rotate(${angle})`;
}

/** `rotate(calc(var(--i) * 10deg))`: Lynx works that out for a length alone, and draws nothing of a `transform` with it. */
const IS_LOST = /^(?:rotate|scale|skew)\w*\(.*\bcalc\(.*\bvar\(/;

/** The one `transform` that does what `moves` say. A part that Lynx can't draw is left out, for the others to be drawn. */
export function asTransform(moves: Moves): string {
  const functions = MOVES.flatMap((name) => partsOf(asFunction(name, moves[name] ?? '')));
  return functions.filter((one) => !IS_LOST.test(one)).join(' ') || 'none';
}

/** What an animation says at one moment, from 0 to 1. */
export interface MovedMoment {
  readonly at: number;
  readonly moves: Moves;
}

/**
 * The `transform` of each moment of an animation. A browser moves each of the four by itself: one that a moment does not
 * name goes on from the last moment that has it to the next. Here every moment names all, as Lynx moves from one
 * `transform` to the next only where both have the same functions. At the start and the end, what is not named is as the
 * element has it (`resting`).
 */
export function transformsOf(moments: readonly MovedMoment[], resting: Moves = {}): string[] {
  const used = MOVES.filter((name) => resting[name] !== undefined || moments.some(({ moves }) => moves[name] !== undefined));
  const filled = used.map((name) => {
    const said = moments.flatMap(({ at, moves }) => (moves[name] === undefined ? [] : [{ at, value: moves[name] }]));
    const atRest = resting[name] ?? 'none';
    const known = [
      ...(said[0]?.at === 0 ? [] : [{ at: 0, value: atRest }]),
      ...said,
      ...(said.at(-1)?.at === 1 ? [] : [{ at: 1, value: atRest }]),
    ];
    // One that never moves is said as it is, and `none` as what moves nothing beside the others.
    const like = known.find(({ value }) => asFunction(name, value) !== '')?.value;
    const values = known.map(({ at, value }) => ({ at, value: asFunction(name, value) === '' && like !== undefined ? unmoved(name, like) : value }));
    return { name, values };
  });

  return moments.map(({ at }) => asTransform(Object.fromEntries(filled.map(({ name, values }) => [name, valueAt(values, at)]))));
}

/** What moves nothing, in as many parts as `like` has: `0 0` for a `translate: 10px 20px`. */
function unmoved(name: Move, like: string): string {
  if (name === 'transform') {
    return 'none';
  }
  if (name === 'rotate') {
    return partsOf(like).map((part, index, all) => (index === all.length - 1 ? '0deg' : part)).join(' ');
  }
  return partsOf(like).map(() => (name === 'scale' ? '1' : '0px')).join(' ');
}

/** The value at a moment, between those that are known. */
function valueAt(known: readonly { readonly at: number; readonly value: string }[], at: number): string {
  const next = known.findIndex((one) => one.at >= at);
  const after = known[next === -1 ? known.length - 1 : next]!;
  const before = known[next - 1];
  if (after.at === at || before === undefined || before.value === after.value) {
    return after.value;
  }
  return between(before.value, after.value, (at - before.at) / (after.at - before.at)) ?? before.value;
}

/** What lies between two values whose numbers have the same units. Undefined for any others, as `50%` and `10px`. */
function between(from: string, to: string, share: number): string | undefined {
  const [first, second] = [partsOf(from), partsOf(to)];
  if (first.length !== second.length) {
    return undefined;
  }
  const parts = first.map((part, index) => {
    const [one, other] = [part, second[index]!].map((text) => /^([-+]?[\d.]+)([a-z%]*)$/.exec(text));
    if (one == null || other == null) {
      return part === second[index] ? part : undefined;
    }
    const [a, b] = [Number(one[1]), Number(other[1])];
    const isSame = one[2] === other[2] || a === 0 || b === 0;
    return isSame ? `${Number((a + (b - a) * share).toFixed(4))}${one[2] || other[2]}` : undefined;
  });
  return parts.includes(undefined) ? undefined : parts.join(' ');
}
