/**
 * What an element's styles say with a variable in it, or beside its own `style`, and Lynx cannot work out itself. The page
 * does it, and gives the element the result:
 *
 * - **A sum that is no length**: `animation-delay: calc(var(--i) * 80ms)`. The rule takes it from a variable of ours
 *   (`src/css/css-sums.ts`).
 * - **A variable in a sum or a `transform` of the element's own `style`**, where Lynx knows none.
 * - **`rotate` and the like in its own `style`**, beside what its classes say of the other three (`src/css/css-moves.ts`).
 * - **A variable in the frames of `element.animate()`**, where Lynx knows none either.
 * - **A gradient that depends on the size of the box**, in the apps that have one (`gradients.ts`).
 *
 * All of it depends on what is around the element, or on its classes. So it is done once the page is put together, before
 * the flush that shows it, and again as a class, a variable or the theme changes. Most elements have none of it, and most
 * apps: the build puts this file into the pages of those that do, and the native tree asks for it in `live-hook.ts`.
 */
import { endOf, isLostSum, sumsIn, withSumsWorkedOut } from '../../src/shared/sums';
import { isOwnMove, MOVES, moveVariable, asTransform, UNMOVED, type Move, type Moves } from '../../src/shared/moves';
import type { Frames } from '../tree/animate';
import { beforeFlush } from '../tree/flush';
import { variablesIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';
import { workOutStylesBy, type LiveStyle } from './live-hook';
import { NAMES_MOVES, movesIn, withoutMoves, withOwnMoves } from './own-moves';
import { hintsOf, movingVariables, stylesMove, sumsFor, valueAt, type PlacedNode } from './style-notes';

/** What writes the gradients. It is only in the pages of apps that have some it is for. */
interface GradientWriter {
  isIn(node: NativeNode, style: string): boolean;
  /** An element's own `style` with its gradients, and the variables that its rules take theirs from. */
  write(node: NativeNode, style: string, live: LiveStyle | undefined): { readonly before: string; readonly style: string };
  /** Write those of the page itself. */
  onPage(): void;
}

let gradients: GradientWriter | undefined;

export function drawGradientsBy(writer: GradientWriter): void {
  gradients = writer;
}

/** The elements on the page that have any of it. */
let live = new Set<NativeNode>();
/** Those to be worked out before the next flush, once all are where they belong. */
let waiting = new Set<NativeNode>();
/** Whether some were not on the page then, and wait to be put there. */
let isAnyApart = false;
const apart = new WeakSet<NativeNode>();

/** Whether an element's own `style` has a variable where Lynx knows none. */
function asksInStyle(style: string): boolean {
  return style.includes('var(') && (/(?:^|[;\s])(?:transform|translate|rotate|scale)\s*:[^;]*var\(/.test(style) || /\b(?:calc|min|max|clamp)\([^;]*var\(/.test(style) || HOLDS_SUM.test(style));
}

const HOLDS_SUM = /--[\w-]+\s*:\s*(?:calc|min|max|clamp)\(/;

function isLive(node: NativeNode, style: string): boolean {
  return node.live !== undefined || sumsFor(node.shownClasses) !== undefined || asksInStyle(style)
    || (stylesMove() && movesOfRules(node) !== undefined) || gradients?.isIn(node, style) === true;
}

function movesOfRules(node: NativeNode): { readonly group: number; readonly said: Moves; readonly plays?: true } | undefined {
  const { shownClasses, parentNode } = node;
  if (shownClasses === '') {
    return undefined;
  }
  const { moves, plays } = hintsOf({ allClasses: shownClasses, shownClasses, parentNode });
  if (plays === undefined || (moves === undefined && plays === true)) {
    return moves;
  }
  return { ...(moves ?? { group: Number(plays), said: {} }), plays: true };
}

/** What a rule says of a move, where that is one of the values that the page works out. */
function workedOut(said: string, node: NativeNode): string {
  const name = /^var\(\s*(--aw-sum-\d+)/.exec(said)?.[1];
  const sum = name === undefined ? undefined : sumsFor(node.shownClasses)?.[name];
  const value = sum === undefined ? undefined : resolved(sum, node);
  return value === undefined ? said : withSumsWorkedOut(value);
}

function liveStyleChanged(node: NativeNode): void {
  if (node.element !== undefined && isLive(node, node.getAttribute('style') ?? '')) {
    wait(node);
  }
}

function wait(node: NativeNode): void {
  if (waiting.size === 0) {
    beforeFlush(() => {
      const nodes = waiting;
      waiting = new Set();
      nodes.forEach(settle);
    });
  }
  waiting.add(node);
}

function settle(node: NativeNode): void {
  if (!node.isConnected) {
    isAnyApart = true;
    apart.add(node);
    return;
  }
  live.add(node);
  node.live ??= { shown: '', moved: new Map() };
  const before = node.live.shown;
  if (liveStyle(node, node.ownStyle()) !== before) {
    node.showStyle();
  }
}

function liveStylesArrived(node: NativeNode): void {
  if (!isAnyApart) {
    return;
  }
  if (apart.delete(node)) {
    wait(node);
  }
  node.childNodes.forEach(liveStylesArrived);
}

function liveStyleLeft(node: NativeNode): void {
  if (node.live !== undefined) {
    live.delete(node);
    waiting.delete(node);
  }
}

function renewLiveStyles(): void {
  gradients?.onPage();
  live.forEach(wait);
}

function renewLiveStylesWithin(node: NativeNode): void {
  live.forEach((one) => {
    if (one !== node && node.contains(one)) {
      wait(one);
    }
  });
}

function tellVariables(node: NativeNode, before: string, now: string): void {
  if (live.size === 0 || !(before.includes('--') || now.includes('--'))) {
    return;
  }
  const [then, since] = [variablesIn(before), variablesIn(now)];
  if (movingVariables().some((name) => then.get(name) !== since.get(name))) {
    renewLiveStylesWithin(node);
  }
}

function liveStyle(node: NativeNode, own: string): string {
  if (!isLive(node, own)) {
    return withOwnMoves(own);
  }
  const written = asksInStyle(own) ? withVariables(own, node) : own;
  let before = '';
  for (const [name, sum] of Object.entries(sumsFor(node.shownClasses) ?? {})) {
    const value = resolved(sum, node);
    if (value !== undefined) {
      before += `${name}: ${withSumsWorkedOut(value)}; `;
    }
  }
  const painted = gradients?.isIn(node, own) === true ? gradients.write(node, written, node.live) : { before: '', style: written };
  const shown = before + painted.before + withMovesBeside(node, painted.style);
  if (node.live !== undefined) {
    node.live.shown = shown;
  }
  return shown;
}

/** `style` with its moves where the rules for `node` take them from, or as its own `transform` where none do. */
function withMovesBeside(node: NativeNode, style: string): string {
  const rules = stylesMove() ? movesOfRules(node) : undefined;
  if (rules === undefined) {
    return withOwnMoves(style);
  }
  const { group, said, plays } = rules;
  const own = movesIn(style);
  const names = Object.keys(own) as Move[];
  const moved = node.live?.moved.get(group) ?? new Set<Move>();
  // What an element around it sets for the same rules is not for this one.
  const around = movedAround(node, group);
  // A `transform` alone takes the place of the one in a rule, as in a browser. Only an animation has to know of it.
  const isBeside = moved.size > 0 || around !== undefined
    || (names.length > 0 && (plays === true || [...names, ...Object.keys(movesBeside(node))].some(isOwnMove)));
  if (!isBeside) {
    return withOwnMoves(style);
  }
  // Its rules move it nowhere, or a library sets one that the app's own code never does: no rule leaves room for that.
  const whole = names.some((name) => said[name] === undefined) ? `; transform: ${asTransform({ ...movesBeside(node), ...own })};` : '';
  if (whole !== '' && plays !== true) {
    return withoutMoves(style) + whole;
  }

  let variables = '';
  for (const name of MOVES) {
    if (own[name] !== undefined) {
      const written = asTransform({ [name]: own[name] });
      moved.add(name);
      variables += `${moveVariable(name, group)}: ${written === 'none' ? UNMOVED[name] : written}; `;
    } else if (moved.has(name) || around?.has(name) === true) {
      variables += `${moveVariable(name, group)}: ${said[name] === undefined ? UNMOVED[name] : workedOut(said[name], node)}; `;
    }
  }
  if (moved.size > 0 && node.live !== undefined && !node.live.moved.has(group)) {
    node.live.moved.set(group, moved);
    renewLiveStylesWithin(node);
  }
  return variables + withoutMoves(style) + whole;
}

/** What moves nothing. */
const IS_STILL = /^(?:translate\(0px,\s*0px\)|rotate\(0deg\)|scale\(1\))$/;

function movedAround(node: NativeNode, group: number): ReadonlySet<Move> | undefined {
  for (let around = node.parentNode; around !== null; around = around.parentNode) {
    const moved = around.live?.moved.get(group);
    if (moved !== undefined) {
      return moved;
    }
  }
  return undefined;
}

function movesBeside(node: NativeNode): Moves {
  const said = stylesMove() ? movesOfRules(node)?.said : undefined;
  return Object.fromEntries(Object.entries(said ?? {}).filter(([, value]) => !IS_STILL.test(value!)).map(([name, value]) => [name, workedOut(value!, node)]));
}

function framesAt(node: NativeNode, frames: Frames): Frames {
  const known = <Value>(value: Value): Value => (
    typeof value === 'string' && value.includes('var(') ? withSumsWorkedOut(resolved(value, node) ?? value) as Value : value
  );
  const knownIn = <Given extends object>(given: Given) => Object.fromEntries(
    Object.entries(given).map(([name, value]) => [name, Array.isArray(value) ? value.map(known) : known(value)]),
  );
  return (Array.isArray(frames) ? frames.map(knownIn) : knownIn(frames)) as Frames;
}

// ---- Variables -----------------------------------------------------------------------------------

/** An element's own `style` with what its variables are, where Lynx would know none. */
function withVariables(style: string, node: NativeNode): string {
  return style.replace(/(^|;)(\s*)([\w-]+)(\s*:)([^;]*)/g, (whole, start: string, space: string, property: string, colon: string, value: string) => {
    if (property.startsWith('--') || !value.includes('var(')) {
      return whole;
    }
    const isMove = NAMES_MOVES.test(property);
    let before = '';
    const written = sumsIn(isMove ? resolved(value, node) ?? value : value).map(({ text, isSum }) => {
      const known = isSum ? resolved(text, node) ?? text : text;
      const result = isSum && isLostSum(property, before, known) ? withSumsWorkedOut(known) : known;
      before += text;
      return result;
    }).join('');
    return `${start}${space}${property}${colon}${written}`;
  });
}

/** `text` with the value of each variable at `node`. Undefined where one has none. */
export function resolved(text: string, node: PlacedNode, depth = 0): string | undefined {
  const at = text.indexOf('var(');
  if (at === -1) {
    return text;
  }
  const end = endOf(text, at + 3);
  const [, name, instead] = /^\s*(--[\w-]+)\s*(?:,(.*))?$/s.exec(text.slice(at + 4, end - 1)) ?? [];
  const value = name === undefined || depth > 20 ? undefined : valueAt(`var(${name})`, node) ?? instead?.trim();
  const inside = value === undefined ? undefined : resolved(value, node, depth + 1);
  if (inside === undefined) {
    return undefined;
  }
  // One that stands in a sum is a part of it by itself.
  const isInSum = /\([^()]*$/.test(text.slice(0, at)) && /[-+*/]/.test(inside.slice(1)) && !/^\w*\(.*\)$/s.test(inside);
  return resolved(`${text.slice(0, at)}${isInSum ? `(${inside})` : inside}${text.slice(end)}`, node, depth + 1);
}

workOutStylesBy({
  style: liveStyle,
  changed: liveStyleChanged,
  arrived: liveStylesArrived,
  left: liveStyleLeft,
  renew: renewLiveStyles,
  renewWithin: renewLiveStylesWithin,
  tellVariables,
  movesBeside,
  framesAt,
});
