/**
 * Keeping a pile in its order: boxes over each other by their `z-index`, in a box that comes and goes as a layer.
 *
 * Lynx sorts what is in a layer by its `z-index`, and marks the layer for that. As the box is a layer no more, Lynx takes
 * it off the list of those to sort and leaves the mark on it. So when it is one again, by the same `opacity`, `transform`
 * or animation, it seems to be on the list already and is never sorted: a deck of cards lay upside down, and what has a
 * `z-index` of -1 lay over the others (`ElementContainer::ZIndexChanged`, Lynx 4.3).
 *
 * So such a box stays a layer from the first time on, by a `z-index` of 0. That is only for one that holds two different
 * levels, or one below 0, which lies in another order than it comes in. The build says which classes may make a layer
 * (`noteLifts`, `src/css/css-layers.ts`), and an app without such levels has none of this.
 *
 * **What lies below 0 shows where the layer is**: in a box that is none, a glow of -1 is behind the background of the box,
 * and in a layer it is before that. So a box with such a level stays a layer only where nothing is painted that it would
 * come out from behind. Else it is right as it rests, and Lynx has it in front once the box is moved a second time.
 */
import { hasPiles, hintsAt, mayPaint } from '../styles/style-notes';
import { beforeFlush } from '../tree/flush';
import { saidIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';

const ELEMENT = 1;

/** The first level that each box was seen to hold, of those that may be a layer. */
const levelsIn = new WeakMap<NativeNode, number>();

/** Those with a level that are new, have another one or stand elsewhere, until all are where they belong. */
let waiting = new Set<NativeNode>();
/** Those that were not on the page then, and how many: they are asked again as they come. */
const apart = new WeakSet<NativeNode>();
let numberApart = 0;

/** The `z-index` of `node`, or undefined where it has none. What is fixed is in the window, and in no box. */
function levelOf(node: NativeNode): number | undefined {
  const { level, fixed } = hintsAt(node);
  if (fixed === true) {
    return undefined;
  }
  const own = saidIn(node.getAttribute('style') ?? '', 'z-index');
  return own === 'auto' ? undefined : own === undefined || !/^-?\d+$/.test(own) ? level : Number(own);
}

/** The classes, the `style` or the place of `node` may give it another level, or another box to have it in. */
export function levelMayDiffer(node: NativeNode): void {
  if (waiting.size === 0) {
    beforeFlush(() => {
      const nodes = waiting;
      waiting = new Set();
      nodes.forEach(tellThoseAround);
    });
  }
  waiting.add(node);
}

/** `node` was put in something. `isMoved` is for one that stood elsewhere on the page, and is told of by nothing else. */
export function levelsArrived(node: NativeNode, isMoved: boolean): void {
  if (!isMoved && numberApart === 0) {
    return;
  }
  if (apart.delete(node)) {
    numberApart--;
    levelMayDiffer(node);
  } else if (isMoved && node.nodeType === ELEMENT && levelOf(node) !== undefined) {
    levelMayDiffer(node);
  }
  node.childNodes.forEach((child) => levelsArrived(child, isMoved));
}

function tellThoseAround(node: NativeNode): void {
  const level = levelOf(node);
  if (level === undefined || level === 0) {
    return;
  }
  if (!node.isConnected && !apart.has(node)) {
    apart.add(node);
    numberApart++;
  }
  // A box with a level of its own is a layer for good, and so is a pile.
  for (let box = node.parentNode; box !== null && !box.isPile && levelOf(box) === undefined; box = box.parentNode) {
    if (box.isLifted) {
      const other = levelsIn.get(box) ?? level;
      levelsIn.set(box, other);
      if (staysLayer(box, [level, other])) {
        keepLayer(box);
        return;
      }
    }
  }
}

/** `box` may be a layer from now on: by its classes, its own `style` or `animate()`. */
export function mayBeLayer(box: NativeNode): void {
  if (box.isLifted || !hasPiles()) {
    return;
  }
  box.isLifted = true;
  if (!box.isPile && levelOf(box) === undefined) {
    const levels = new Set<number>();
    findLevels(box, levels);
    const [first] = levels;
    if (first !== undefined) {
      levelsIn.set(box, first);
    }
    if (staysLayer(box, [...levels])) {
      keepLayer(box);
    }
  }
}

function findLevels(box: NativeNode, levels: Set<number>): void {
  for (const child of box.childNodes) {
    if (levels.size > 1) {
      return;
    }
    if (child.nodeType === ELEMENT) {
      const level = levelOf(child);
      if (level !== undefined && level !== 0) {
        levels.add(level);
      }
      if (level === undefined && !child.isPile) {
        findLevels(child, levels);
      }
    }
  }
}

/** Whether Lynx would lose the order of `levels` in `box`, and nothing is seen of it that it stays a layer. */
function staysLayer(box: NativeNode, levels: readonly number[]): boolean {
  const isAnyBelow = levels.some((level) => level < 0);
  return (isAnyBelow || new Set(levels).size > 1) && !(isAnyBelow && isPaintedBehind(box));
}

/** Whether `box` may have a background or an edge, or one of those around it that are no layer for good. */
function isPaintedBehind(box: NativeNode): boolean {
  for (let around: NativeNode | null = box; around !== null && !around.isPage; around = around.parentNode) {
    if (mayPaint(around.shownClasses) || /(?:^|[;\s])(?:background|border|box-shadow)/.test(around.getAttribute('style') ?? '')) {
      return true;
    }
    if (around.isPile || levelOf(around) !== undefined) {
      return false;
    }
  }
  return false;
}

function keepLayer(box: NativeNode): void {
  box.isPile = true;
  if (box.element !== undefined) {
    box.showStyle();
  }
}
