/** What a shape shows on its way from one value to another: a color, a number, a list of them, or a `transform`. */
import { colorText, mixed, type Rgba } from '../../src/shared/colors';
import { unmovedAs } from '../../src/shared/moves';
import { words } from '../../src/shared/value-parts';
import { matrixOf } from './placing';

const NUMBER = /[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/gi;
/** With what it counts in, where that is a unit and not the next letter of a path. */
const MEASURE = /([-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?)(px|%|deg|grad|rad|turn|r?em)?/gi;

/**
 * The value at `share` of the way, or undefined where there is none between them, as for `none` and a color. `colorOf` reads
 * a paint. An easing may go beyond either end.
 */
export function between(name: string, from: string, to: string, share: number, colorOf: (paint: string) => Rgba | undefined): string | undefined {
  if (/^(?:fill|stroke|stop-color|flood-color|color)$/.test(name)) {
    const [one, other] = [colorOf(from), colorOf(to)];
    return one === undefined || other === undefined ? undefined : colorText(mixed(one, other, share).map((part, index) => (
      index === 3 ? Math.min(1, Math.max(0, part)) : Math.min(255, Math.max(0, Math.round(part)))
    )) as unknown as Rgba);
  }
  if (name === 'transform') {
    return betweenMoves(from, to, share);
  }
  return name === 'stroke-dasharray' ? betweenDashes(from, to, share) : betweenNumbers(from, to, share);
}

/** Two texts that differ in their numbers only: `10px` and `4px`, or two paths with the same letters. */
function betweenNumbers(from: string, to: string, share: number): string | undefined {
  const plain = (text: string) => text.replace(NUMBER, '#').replace(/#(?:px)?/g, '#').replace(/[\s,]+/g, '');
  const others = [...to.matchAll(MEASURE)];
  const [first, second] = [plain(from), plain(to)];
  // A zero is one in any unit.
  const isAlike = first === second || (others.length === 1 && [first, second].every((text) => /^#[a-z%]*$/i.test(text)) && (Number.parseFloat(from) === 0 || Number.parseFloat(to) === 0));
  if (!isAlike) {
    return undefined;
  }
  let index = 0;
  return from.replace(MEASURE, (_whole, size: string, unit: string | undefined) => {
    const [, other, otherUnit] = others[index++]!;
    return ` ${mix(Number(size), Number(other), share)}${unit ?? otherUnit ?? ''}`;
  }).trim();
}

function mix(from: number, to: number, share: number): number {
  return Math.round((from + (to - from) * share) * 1e4) / 1e4;
}

/** Lists that are not as long are gone through until both end at once. */
function betweenDashes(from: string, to: string, share: number): string | undefined {
  if (from === 'none' || to === 'none') {
    return undefined;
  }
  const [one, other] = [from, to].map((text) => text.trim().split(/[\s,]+/)) as [string[], string[]];
  let length = Math.max(one.length, other.length);
  while (length % one.length !== 0 || length % other.length !== 0) {
    length++;
  }
  const filled = (list: readonly string[]) => Array.from({ length }, (_, index) => list[index % list.length]).join(' ');
  return betweenNumbers(filled(one), filled(other), share);
}

const FUNCTIONS = /[a-z]+(?=\()/gi;

function betweenMoves(from: string, to: string, share: number): string {
  // What moves nothing has the other's functions, or a whole turn would be none.
  const one = from === 'none' ? unmovedAs(to) : from;
  const other = to === 'none' ? unmovedAs(from) : to;
  const names = (text: string) => (text.match(FUNCTIONS) ?? []).join();
  const said = names(one) === names(other) ? functionsBetween(one, other, share) : undefined;
  return said ?? betweenNumbers(asMatrix(one), asMatrix(other), share) ?? to;
}

/** Each function by itself: `scale(1)` and `scale(1, 2)` are alike too. */
function functionsBetween(from: string, to: string, share: number): string | undefined {
  const [one, other] = [words(from), words(to)];
  const parts = one.map((part, index) => betweenNumbers(part, other[index] ?? '', share));
  return one.length !== other.length || parts.includes(undefined) ? undefined : parts.join(' ');
}

/** With other functions there is only where both put the shape. */
function asMatrix(transform: string): string {
  return matrixOf(transform, '0 0', undefined, { localName: '', nodeName: '', data: '', attributes: new Map(), childNodes: [] }, [0, 0]);
}
