/**
 * What an element's styles say with a variable in it, or beside its own `style`, and Lynx cannot work out itself. The page
 * does it, and gives the element the result:
 *
 * - **A sum that is no length**: `animation-delay: calc(var(--i) * 80ms)`. The rule takes it from a variable of ours
 *   (`src/css/css-sums.ts`).
 * - **A sum in the element's own `style`**, as `opacity: sin(1)`, and a variable in one or in a `transform`, where Lynx knows
 *   none.
 * - **`rotate` and the like in its own `style`**, beside what its classes say of the other three (`src/css/css-moves.ts`).
 * - **A variable in the frames of `element.animate()`**, where Lynx knows none either.
 * - **A gradient that depends on the size of the box**, in the apps that have one (`gradients.ts`).
 *
 * All of it depends on what is around the element, or on its classes. So it is done once the page is put together, before
 * the flush that shows it, and again as a class, a variable or the theme changes. Most elements have none of it, and most
 * apps: the build puts this file into the pages of those that do, and the native tree asks for it in `live-hook.ts`.
 */
import { endOf, hasSum, isLostSum, sumsIn, withSumsWorkedOut } from '../../src/shared/sums';
import { isOwnMove, MOVES, moveVariable, asTransform, UNMOVED, type Move, type Moves } from '../../src/shared/moves';
import type { Frames } from '../tree/animate';
import { beforeFlush } from '../tree/flush';
import { variablesIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';
import { workOutStylesBy, type LiveStyle } from './live-hook';
import { NAMES_MOVES, movesIn, withoutMoves, withOwnMoves } from './own-moves';
import { hintsAt, mayHaveMoves, movingVariables, stylesMove, sumsFor, valueAt, type PlacedNode } from './style-notes';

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
/** Those that were not on the page when `settle` ran, and wait to be connected. */
const apart = new WeakSet<NativeNode>();

/** The declarations of a `style`, with what stands around each. */
const DECLARATION = /(^|;)(\s*)([\w-]+)(\s*:)([^;]*)/g;

/** Whether an element's own `style` has something that depends on its variables, and that Lynx cannot work out itself. */
function asksInStyle(style: string): boolean {
  return style.includes('var(') && [...style.matchAll(DECLARATION)].some(([, , , property, , value]) => (
    !property!.startsWith('--') && value!.includes('var(')
      && (NAMES_MOVES.test(property!) || hasSum(value!) || isLostSum(property!, value!.slice(0, value!.indexOf('var(')), ''))
  ));
}

function isLive(node: NativeNode, style: string): boolean {
  return node.live !== undefined || sumsFor(node.shownClasses) !== undefined || asksInStyle(style)
    || (stylesMove() && movesOfRules(node) !== undefined) || gradients?.isIn(node, style) === true;
}

function movesOfRules(node: NativeNode): { readonly group: number; readonly said: Moves; readonly plays?: true } | undefined {
  const classes = node.allClasses !== '' ? node.allClasses : node.shownClasses;
  if (!mayHaveMoves(classes)) {
    return undefined;
  }
  const { moves, plays } = hintsAt(node);
  if (plays === undefined || (moves === undefined && plays === true)) {
    return moves;
  }
  return { ...(moves ?? { group: Number(plays), said: {} }), plays: true };
}

/** What a rule says of a move, where that is one of the values that the page works out. */
function workedOut(said: string, node: NativeNode): string {
  const name = /^var\(\s*(--aw-sum-\d+)/.exec(said)?.[1];
  const sum = name === undefined ? undefined : sumsFor(node.shownClasses)?.[name];
  const value = sum === undefined ? undefined : valueAt(sum, node);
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
    apart.add(node);
    for (let around: NativeNode | null = node; around !== null && !around.hasApartLive; around = around.parentNode) {
      around.hasApartLive = true;
    }
    return;
  }
  live.add(node);
  if (node.live === undefined) {
    node.live = { shown: '', moved: new Map() };
    for (let around: NativeNode | null = node; around !== null && !around.hasLiveDescendant; around = around.parentNode) {
      around.hasLiveDescendant = true;
    }
  }
  const before = node.live.shown;
  if (liveStyle(node, node.ownStyle()) !== before) {
    node.showStyle();
  }
}

function liveStylesArrived(node: NativeNode, isMoved: boolean): void {
  if (node.hasApartLive) {
    if (node.isConnected) {
      collectApartLive(node);
    } else {
      for (let around = node.parentNode; around !== null && !around.hasApartLive; around = around.parentNode) {
        around.hasApartLive = true;
      }
    }
  }
  if (node.hasLiveDescendant) {
    for (let around = node.parentNode; around !== null && !around.hasLiveDescendant; around = around.parentNode) {
      around.hasLiveDescendant = true;
    }
    if (isMoved) {
      collectMovedLive(node);
    }
  }
}

function collectApartLive(node: NativeNode): void {
  node.hasApartLive = false;
  if (apart.delete(node)) {
    wait(node);
  }
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.hasApartLive) {
      collectApartLive(child);
    }
  }
}

function collectMovedLive(node: NativeNode): void {
  if (node.live !== undefined) {
    wait(node);
  }
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.hasLiveDescendant) {
      collectMovedLive(child);
    }
  }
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
  const written = asksInStyle(own) || hasSum(own) ? withVariables(own, node) : own;
  if (!isLive(node, own)) {
    return withOwnMoves(written);
  }
  let before = '';
  for (const [name, sum] of Object.entries(sumsFor(node.shownClasses) ?? {})) {
    const value = valueAt(sum, node);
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
    typeof value === 'string' && value.includes('var(') ? withSumsWorkedOut(valueAt(value, node) ?? value) as Value : value
  );
  const knownIn = <Given extends object>(given: Given) => Object.fromEntries(
    Object.entries(given).map(([name, value]) => [name, Array.isArray(value) ? value.map(known) : known(value)]),
  );
  return (Array.isArray(frames) ? frames.map(knownIn) : knownIn(frames)) as Frames;
}

// ---- Variables -----------------------------------------------------------------------------------

/** An element's own `style` with what its variables are and what its sums come to, where Lynx would know neither. */
function withVariables(style: string, node: NativeNode): string {
  return style.replace(DECLARATION, (whole, start: string, space: string, property: string, colon: string, value: string) => {
    if (property.startsWith('--') || !value.includes('(')) {
      return whole;
    }
    let before = '';
    const written = sumsIn(NAMES_MOVES.test(property) ? valueAt(value, node) ?? value : value).map(({ text, isSum }) => {
      const result = isSum ? sumAt(text, property, before, node) : withHeldSums(text, property, before, node);
      before += text;
      return result;
    }).join('');
    return `${start}${space}${property}${colon}${written}`;
  });
}

function sumAt(sum: string, property: string, before: string, node: PlacedNode): string {
  const value = valueAt(sum, node) ?? sum;
  return isLostSum(property, before, value) ? withSumsWorkedOut(value) : value;
}

/** `text` with what its variables come to that hold a sum, `--delay: calc(var(--i) * 80ms)`. Lynx knows the others itself. */
function withHeldSums(text: string, property: string, before: string, node: PlacedNode): string {
  const at = text.indexOf('var(');
  if (at === -1) {
    return text;
  }
  const end = endOf(text, at + 3);
  const [ahead, variable] = [text.slice(0, at), text.slice(at, end)];
  const value = valueAt(variable, node);
  const isHeld = value !== undefined && hasSum(value) && isLostSum(property, before + ahead, value);
  return ahead + (isHeld ? withSumsWorkedOut(value) : variable) + withHeldSums(text.slice(end), property, before + text.slice(0, end), node);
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
