/**
 * The bullets and the numbers of a `<ul>` and an `<ol>`, which Lynx has none of.
 *
 * Each is a box of its own that the app knows nothing of, as `::before` is (`NativeNode.generate`). It stands beside the
 * item's first line, outside of it, where a browser has it: in the padding that a list begins with.
 */
import { hintsOf } from '../../lynx/styles/style-notes';
import type { NativeNode } from '../../lynx/tree/native-tree';

const LISTS: ReadonlySet<string> = new Set(['ul', 'ol', 'menu']);

/** Whether this is a list, whose items are numbered as it is laid out. */
export function isList({ localName }: NativeNode): boolean {
  return LISTS.has(localName);
}

/** What stands beside an item: `•`, or `3.`. Undefined for one without. */
export function itemMarker(item: NativeNode): readonly string[] | undefined {
  const list = item.parentNode;
  if (item.localName !== 'li' || list === null || !isList(list) || item.allClasses === '') {
    return undefined;
  }
  const { display, list: own, marker } = hintsOf(item);
  if (display !== undefined && marker !== true) {
    // Only what has the `display` of an item has a marker.
    return undefined;
  }
  const type = own ?? hintsOf(list).list ?? (list.localName === 'ol' ? 'decimal' : BULLETS_BY_DEPTH[Math.min(depthOf(list), 2)]!);
  if (type === 'none') {
    return undefined;
  }
  const quoted = /^(["'])(.*)\1$/s.exec(type);
  return [quoted !== null ? quoted[2]! : BULLETS[type] ?? `${counted(numberOf(item, list), type)}.`];
}

/** Put the marker of an item outside of it, or with `list-style-position: inside` in its first line. */
export function showBeside(item: NativeNode, marker: NativeNode): void {
  const isInside = (hintsOf(item).listInside ?? hintsOf(item.parentNode!).listInside) === true;
  // How wide it is and where its words end is a class's (`html.css`), which an app's own `::marker` may add to.
  const style = isInside ? 'margin-right: 0.4em;' : 'position: absolute; left: -10em;';
  if (marker.getAttribute('style') !== style) {
    marker.setAttribute('style', style);
  }
}

const BULLETS: Readonly<Record<string, string>> = { disc: '•', circle: '◦', square: '▪' };
const BULLETS_BY_DEPTH = ['disc', 'circle', 'square'];

/** How many lists it is in. */
function depthOf(list: NativeNode): number {
  let depth = 0;
  for (let around = list.parentNode; around !== null; around = around.parentNode) {
    depth += isList(around) ? 1 : 0;
  }
  return depth;
}

/** The numbers of a list's items while they are all asked for (`numberedOnce`), so that they are counted once. */
let known: { readonly list: NativeNode; readonly numbers: ReadonlyMap<NativeNode, number> } | undefined;
let isKeeping = false;

/** `give` asks for the numbers of many items of a list, which does not change meanwhile. */
export function numberedOnce(give: () => void): void {
  isKeeping = true;
  try {
    give();
  } finally {
    isKeeping = false;
    known = undefined;
  }
}

function numberOf(item: NativeNode, list: NativeNode): number {
  if (!isKeeping) {
    return numbersIn(list).get(item)!;
  }
  if (known?.list !== list) {
    known = { list, numbers: numbersIn(list) };
  }
  return known.numbers.get(item)!;
}

/** The number of each item: one more than the item before it, from the list's `start` on, unless a `value` says another. */
function numbersIn(list: NativeNode): ReadonlyMap<NativeNode, number> {
  const numbers = new Map<NativeNode, number>();
  // Those that are not made yet are counted too (`lynx/layout/far-rows.ts`).
  const items = list.childNodes.filter(({ localName, gap }) => localName === 'li' || gap !== undefined);
  const step = list.hasAttribute('reversed') ? -1 : 1;
  const count = () => items.reduce((sum, { localName, gap }) => sum + (localName === 'li' ? 1 : 0) + (gap?.count ?? 0), 0);
  let number = Number(list.getAttribute('start') ?? (step === 1 ? 1 : count())) - step;
  for (const one of items) {
    number += step * (one.gap?.count ?? 0);
    if (one.localName !== 'li') {
      continue;
    }
    const own = one.getAttribute('value');
    number = own === null ? number + step : Number(own);
    numbers.set(one, number);
  }
  return numbers;
}

const ROMAN: readonly (readonly [number, string])[] = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
];

/** `number` as a `list-style-type` writes it: `iv`, `d`, `04`. A plain number where it has no such way. */
export function counted(number: number, type: string): string {
  const [, upper, way] = /^(upper-|lower-)?(alpha|latin|roman)$/.exec(type) ?? [];
  let written = '';
  if (way === 'roman' && number > 0 && number < 4000) {
    let left = number;
    for (const [worth, letters] of ROMAN) {
      while (left >= worth) {
        written += letters;
        left -= worth;
      }
    }
  } else if (way !== undefined && way !== 'roman' && number > 0) {
    for (let left = number; left > 0; left = Math.floor((left - 1) / 26)) {
      written = String.fromCharCode(97 + ((left - 1) % 26)) + written;
    }
  } else {
    return type === 'decimal-leading-zero' && number >= 0 && number < 10 ? `0${number}` : String(number);
  }
  return upper === 'upper-' ? written.toUpperCase() : written;
}
