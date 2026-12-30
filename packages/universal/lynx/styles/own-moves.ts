/**
 * `translate`, `rotate` and `scale` that an app sets while it runs, in an element's own `style` and in
 * `element.animate()`: as the one `transform` that Lynx knows (`src/shared/moves.ts`). The build does it for the CSS.
 */
import { asTransform, isOwnMove, MOVES, transformsOf, type Move, type Moves } from '../../src/shared/moves';

/** The name of a property that moves an element. */
export const NAMES_MOVES = /^(?:translate|rotate|scale|transform)$/;

const NAMES_OWN = /(?:^|[;\s])(?:translate|rotate|scale)\s*:/;
const DECLARATION = /(^|;)\s*(translate|rotate|scale|transform)\s*:([^;]*)/g;

const IMPORTANT_MOVE = /(?:^|;)\s*(?:translate|rotate|scale|transform)\s*:[^;]*!\s*important/;

/** What an element's own `style` says of how it is moved. */
export function movesIn(style: string): Moves {
  const moves: { [name in Move]?: string } = {};
  // Most styles name none, and this runs each time one changes.
  if (/translate|rotate|scale|transform/.test(style)) {
    for (const [, , name, value] of style.matchAll(DECLARATION)) {
      moves[name as Move] = value!.replace(/!important\s*$/, '').trim();
    }
  }
  return moves;
}

/** An element's own `style` without any of the four. */
export function withoutMoves(style: string): string {
  return style.replace(DECLARATION, '');
}

/** An element's own `style`, with one `transform` for the four. */
export function withOwnMoves(given: string): string {
  const style = /transition/.test(given) && /translate|rotate|scale/.test(given)
    ? given.replace(/(\btransition(?:-property)?\s*:)([^;]*)/g, (_all, name: string, value: string) => name + value.replace(/\b(?:translate|rotate|scale)\b/g, 'transform'))
    : given;
  return NAMES_OWN.test(style)
    ? `${withoutMoves(style).replace(/;\s*$/, '')}; transform: ${asTransform(movesIn(style))}${IMPORTANT_MOVE.test(style) ? ' !important' : ''};`
    : style;
}

/** Keyframes as Lynx takes them, by their place in percent, with one `transform` for the four. `resting` is what the element's `style` says. */
export function withOneTransform(
  keyframes: Readonly<Record<string, Readonly<Record<string, string | number>>>>,
  resting: Moves,
): Record<string, Record<string, string | number>> {
  const moments = Object.entries(keyframes)
    .map(([place, style]) => ({ place, at: parseFloat(place) / 100, style, moves: movesOf(style) }))
    .sort((one, other) => one.at - other.at);
  const said = new Set(moments.flatMap(({ moves }) => Object.keys(moves) as Move[]));
  if (said.size === 0 || ![...said, ...Object.keys(resting)].some(isOwnMove)) {
    return keyframes as Record<string, Record<string, string | number>>;
  }

  // Of one kind by itself, a side that is not named is as the element is, which Lynx knows.
  const isOneKind = said.size === 1 && Object.keys(resting).every((name) => said.has(name as Move));
  const moving = moments.filter(({ at, moves }) => Object.keys(moves).length > 0 || (!isOneKind && (at === 0 || at === 1)));
  const transforms = isOneKind ? moving.map(({ moves }) => asTransform(moves)) : transformsOf(moving, resting);
  const written = new Map(moving.map(({ place }, index) => [place, transforms[index]!]));
  return Object.fromEntries(moments.map(({ place, style }) => {
    const others = Object.fromEntries(Object.entries(style).filter(([name]) => !(MOVES as readonly string[]).includes(name)));
    const transform = written.get(place);
    return [place, transform === undefined ? others : { ...others, transform }];
  }));
}

function movesOf(style: Readonly<Record<string, string | number>>): Moves {
  return Object.fromEntries(MOVES.flatMap((name) => (style[name] === undefined ? [] : [[name, String(style[name])]])));
}
