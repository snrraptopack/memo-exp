/**
 * The padding of a box that scrolls, in an app whose boxes count it outside of their size (`content-box`, a browser's own way).
 *
 *     .list { height: 60px; padding: 8px; overflow: auto; }    76 px tall, and the padding scrolls with what is in it
 *
 * Such a box is two elements here, a `<scroll-view>` with a box in it (`flow.ts`). The padding is the inner one's, so that it
 * scrolls, and so that what is placed at `top: 0` in there stands in the corner. But the outer one has the size, and without a
 * padding it was no more than 60 px tall. So it has the padding too, and the inner one is pulled out over that by as much.
 *
 * With `box-sizing: border-box` the padding is within the size, and the outer one needs none. Most apps have that for all of
 * their boxes, and none of this is asked for then (`needsSides`, `src/css/css-sides.ts`).
 */
import { words } from '../../src/shared/value-parts';
import { overAll } from '../styles/over-all';
import { notesSides, valueAt, type Hints } from '../styles/style-notes';
import { saidIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';

/** What the two elements have for it, in their own styles. */
export interface ScrollerPads {
  readonly outer: string;
  readonly inner: string;
}

/** Above, right, below and left, as CSS writes them. */
type Pads = readonly [string, string, string, string];

const NONE = '0px';

/** What `html.css` gives a tag. */
const LIST: Pads = [NONE, NONE, NONE, '40px'];
const PADS_OF_TAG: Readonly<Record<string, Pads>> = {
  ul: LIST,
  ol: LIST,
  dd: LIST,
  fieldset: ['6px', '12px', '10px', '12px'],
  dialog: ['1em', '1em', '1em', '1em'],
};

/** What a scroller has for its padding. Undefined where the inner box alone can have it. `isAcross`: it scrolls sideways. */
export function scrollerPads(node: NativeNode, hints: Hints, isAcross: boolean): ScrollerPads | undefined {
  const own = node.getAttribute('style') ?? '';
  // A list to pull down has one more element around it, which has the size (`elements/refresh/refresh.ts`).
  if (!notesSides() || node.pull !== undefined || (saidIn(own, 'box-sizing') ?? (hints.sidesWithin === true ? 'border-box' : '')) === 'border-box') {
    return undefined;
  }

  const pads = padsOf(node, hints, own);
  // A part of the room around it is another length in the scroller than in its parent.
  if (pads === undefined || pads.some((pad) => pad.includes('%')) || pads.every(isNothing)) {
    return undefined;
  }
  const [above, right, below, left] = pads;
  const wide = `calc(100% + ${left} + ${right})`;
  const tall = `calc(100% + ${above} + ${below})`;
  return {
    outer: overAll(`padding: ${pads.map((pad) => (pad.startsWith('(') ? `calc${pad}` : pad)).join(' ')};`),
    inner: overAll(`margin: ${pads.map((pad) => `calc(0px - ${pad})`).join(' ')}; ${isAcross ? `height: ${tall}; min-width: ${wide}` : `width: ${wide}; min-height: ${tall}`};`),
  };
}

/** By its tag, its rules and its own `style`, in this order. Undefined where one has a variable that nothing sets. */
function padsOf(node: NativeNode, hints: Hints, own: string): Pads | undefined {
  const [above, right, below, left] = PADS_OF_TAG[node.localName] ?? [NONE, NONE, NONE, NONE];
  const byRules = [hints.padAbove ?? above, hints.padRight ?? right, hints.padBelow ?? below, hints.padLeft ?? left];
  const pads = own.includes('padding') ? withOwn(byRules, own) : byRules;
  const lengths = pads.map((pad) => {
    const length = valueAt(pad, node)?.replaceAll('calc(', '(');
    // In a sum, nothing has to have a unit too.
    return length === '0' ? NONE : length;
  });
  return lengths.includes(undefined) ? undefined : lengths as unknown as Pads;
}

const SIDES = ['top', 'right', 'bottom', 'left'];

/** The same with what an element's own `style` says of its padding: all four, or one alone. */
function withOwn(pads: readonly string[], own: string): string[] {
  const all = saidIn(own, 'padding');
  const [above = NONE, right = above, below = above, left = right] = all === undefined ? pads : words(all);
  return [above, right, below, left].map((pad, at) => saidIn(own, `padding-${SIDES[at]}`) ?? pad);
}

function isNothing(pad: string): boolean {
  return /^0(?:[a-z]+)?$/.test(pad);
}
