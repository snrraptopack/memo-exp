/**
 * Keeping a pile in its order: boxes over each other by their `z-index`, in a box that comes and goes as a layer.
 *
 * Lynx sorts what is in a layer by its `z-index`, and marks the layer for that. As the box is a layer no more, Lynx takes
 * it off the list of those to sort and leaves the mark on it. So when it is one again, by the same `opacity`, `transform`
 * or animation, it seems to be on the list already and is never sorted: a deck of cards lay upside down
 * (`ElementContainer::ZIndexChanged`, Lynx 4.3).
 *
 * So such a box stays a layer from the first time on, by a `z-index` of 0, which moves it nowhere. That is only for one
 * that holds two different levels, as two alike lie in the order they come in anyway. The build says which classes may
 * make a layer (`noteLifts`, `src/css/css-layers.ts`), and an app with fewer than two levels has none of this.
 */
import { hasPiles, hintsOf } from '../styles/style-notes';
import { beforeFlush } from '../tree/flush';
import type { NativeNode } from '../tree/native-tree';

const ELEMENT = 1;

/** The first level that each box was seen to hold, of those that may be a layer. */
const levelsIn = new WeakMap<NativeNode, number>();

/** Those with a level that are new or have another one, until all are where they belong. */
let waiting = new Set<NativeNode>();

/** The `z-index` of `node`, or undefined where it has none. What is fixed is in the window, and in no box. */
function levelOf(node: NativeNode): number | undefined {
  const own = /(?:^|;)\s*z-index\s*:\s*(-?\d+)/.exec(node.getAttribute('style') ?? '')?.[1];
  const { level, fixed } = node.allClasses === '' ? {} as ReturnType<typeof hintsOf> : hintsOf(node);
  return fixed === true ? undefined : own === undefined ? level : Number(own);
}

/** The classes or the `style` of `node` may give it another level. */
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

function tellThoseAround(node: NativeNode): void {
  const level = levelOf(node);
  if (level === undefined || level === 0) {
    return;
  }
  // A box with a level of its own is a layer for good, and so is a pile.
  for (let box = node.parentNode; box !== null && !box.isPile && levelOf(box) === undefined; box = box.parentNode) {
    if (box.isLifted) {
      const other = levelsIn.get(box);
      if (other === undefined) {
        levelsIn.set(box, level);
      } else if (other !== level) {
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
    if (levels.size > 1) {
      keepLayer(box);
    } else if (first !== undefined) {
      levelsIn.set(box, first);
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

function keepLayer(box: NativeNode): void {
  box.isPile = true;
  if (box.element !== undefined) {
    box.showStyle();
  }
}
