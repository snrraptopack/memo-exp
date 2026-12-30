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
import { drawsBox } from '../../src/shared/paints';
import { hasPiles, hintsAt, importantHintsOf, mayPaint } from '../styles/style-notes';
import { beforeFlush } from '../tree/flush';
import { saidIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';

const ELEMENT = 1;

/** The levels that each box was seen to hold, of those that may be a layer. */
const levelsIn = new WeakMap<NativeNode, Set<number>>();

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
  const own = importantHintsOf(node)?.zIndex === true ? undefined : saidIn(node.getAttribute('style') ?? '', 'z-index');
  return own === 'auto' ? undefined : own === undefined || !/^-?\d+$/.test(own) ? level : Number(own);
}

/** The classes, the `style` or the place of `node` may give it another level, or another box to have it in. */
export function levelMayDiffer(node: NativeNode): void {
  if (waiting.size === 0) {
    beforeFlush(() => {
      const nodes = waiting;
      waiting = new Set();
      const changed = [...nodes].filter(tellThoseAround);
      // Once all are told of: one below 0 may come after two others.
      const settled = new Set<NativeNode>();
      changed.forEach((node) => settleThoseAround(node, settled));
    });
  }
  waiting.add(node);
}

/** `node` was put in something. `isMoved` is for one that stood elsewhere on the page, and is told of by nothing else. */
export function levelsArrived(node: NativeNode, isMoved: boolean): void {
  if (!isMoved && !node.hasApartLevel) {
    return;
  }
  if (node.hasApartLevel) {
    if (node.isConnected) {
      collectApartLevels(node);
    } else {
      for (let around = node.parentNode; around !== null && !around.hasApartLevel; around = around.parentNode) {
        around.hasApartLevel = true;
      }
    }
  }
  if (isMoved) {
    collectMovedLevels(node);
  }
}

function collectApartLevels(node: NativeNode): void {
  node.hasApartLevel = false;
  if (apart.delete(node)) {
    numberApart--;
    levelMayDiffer(node);
  }
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.hasApartLevel) {
      collectApartLevels(child);
    }
  }
}

function collectMovedLevels(node: NativeNode): void {
  if (node.nodeType === ELEMENT && levelOf(node) !== undefined) {
    levelMayDiffer(node);
  }
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    collectMovedLevels(children[i]!);
  }
}

/** Tell the boxes around `node` of its level. Whether it has one. */
function tellThoseAround(node: NativeNode): boolean {
  const level = levelOf(node);
  if (level === undefined || level === 0) {
    return false;
  }
  if (!node.isConnected && !apart.has(node)) {
    apart.add(node);
    numberApart++;
    for (let around: NativeNode | null = node; around !== null && !around.hasApartLevel; around = around.parentNode) {
      around.hasApartLevel = true;
    }
  }
  for (const box of layersAround(node)) {
    levelsIn.set(box, (levelsIn.get(box) ?? new Set()).add(level));
  }
  return true;
}

function settleThoseAround(node: NativeNode, settled: Set<NativeNode>): void {
  for (const box of layersAround(node)) {
    if (!settled.has(box)) {
      settled.add(box);
      settle(box);
    }
  }
}

/** The boxes around `node` that may be a layer, up to the first that is one for good: by a level of its own, or as a pile. */
function* layersAround(node: NativeNode): Generator<NativeNode> {
  for (let box = node.parentNode; box !== null && levelOf(box) === undefined; box = box.parentNode) {
    if (box.isLifted) {
      yield box;
    }
    if (box.isPile) {
      return;
    }
  }
}

/** `box` may be a layer from now on: by its classes, its own `style` or `animate()`. */
export function mayBeLayer(box: NativeNode): void {
  if (box.isLifted || !hasPiles()) {
    return;
  }
  box.isLifted = true;
  if (levelOf(box) === undefined) {
    const levels = new Set<number>();
    findLevels(box, levels);
    levelsIn.set(box, levels);
    settle(box);
  }
}

function findLevels(box: NativeNode, levels: Set<number>): void {
  for (const child of box.childNodes) {
    // A new one tells of its level itself, as it is dressed.
    if (child.nodeType === ELEMENT && child.bare === 0) {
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

/** Have `box` stay a layer if Lynx would lose the order of what is in it, and nothing is seen of it that it does. */
function settle(box: NativeNode): void {
  const levels = [...levelsIn.get(box) ?? []];
  const isAnyBelow = levels.some((level) => level < 0);
  const isPile = (isAnyBelow || levels.length > 1) && !(isAnyBelow && isPaintedBehind(box));
  if (isPile !== box.isPile) {
    box.isPile = isPile;
    if (box.element !== undefined) {
      box.showStyle();
    }
  }
}

/** Whether `box` may have a background or an edge, or one of those around it that are no layer for good. */
function isPaintedBehind(box: NativeNode): boolean {
  for (let around: NativeNode | null = box; around !== null && !around.isPage; around = around.parentNode) {
    if (around !== box && (around.isPile || levelOf(around) !== undefined)) {
      // What is below 0 lies before the background of a layer, as in a browser.
      return false;
    }
    if (mayPaint(around.shownClasses) || drawsItself(around.getAttribute('style') ?? '')) {
      return true;
    }
  }
  return false;
}

/** Whether a `style` gives its element a background, an edge or a shadow. */
function drawsItself(style: string): boolean {
  return /background|border|box-shadow/.test(style) && style.split(';').some((declaration) => {
    const colon = declaration.indexOf(':');
    return colon !== -1 && drawsBox(declaration.slice(0, colon).trim().toLowerCase(), declaration.slice(colon + 1).trim().toLowerCase());
  });
}
