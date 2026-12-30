/**
 * `IntersectionObserver`: tells an app as an element comes into sight, or leaves it. A feed loads its next part by it, and a
 * carousel knows its slide.
 *
 * Lynx has one of its own, for its other thread alone. So this looks for itself where each element is, once in a frame and only
 * after something moved (`tree/moves.ts`): a change of the page, a scroll, another size of the window. **What a CSS animation
 * moves into sight is seen with the next of those**, as Lynx tells nobody of an animation's steps.
 *
 * An element is out of sight as well when a scroller around it hides it. One that `overflow: hidden` hides counts as in sight:
 * Lynx does not say which elements have that.
 *
 * https://w3c.github.io/IntersectionObserver/#intersection-observer-interface
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { getActiveApplicationRuntime } from '@auwla/runtime/client';
import { afterDrawing } from '../../tree/after-drawing';
import { callMethod } from '../../tree/call-method';
import { boxAt, type Box, type Moves } from '../../tree/element-members';
import { showWhatChanged } from '../../tree/flush';
import { offMoves, onMoves } from '../../tree/moves';
import type { NativeNode } from '../../tree/native-tree';
import { defineMissing } from '../../web-platform/define';
import { windowSize } from '../device';
import { documentElement, nodeOf } from '../html-element';
import { tellObserver } from './tell';

interface Options {
  readonly root?: NativeNode | { readonly nodeType: number } | null;
  readonly rootMargin?: string;
  readonly threshold?: number | readonly number[];
}

/** What an observer is told of an element. */
interface Entry {
  readonly target: NativeNode;
  readonly time: number;
  readonly rootBounds: Box;
  readonly boundingClientRect: Box;
  readonly intersectionRect: Box;
  readonly intersectionRatio: number;
  readonly isIntersecting: boolean;
}

type Callback = (entries: Entry[], observer: IntersectionObserver) => void;

const NOTHING = boxAt({ left: 0, top: 0, width: 0, height: 0 });

/** A distance of `rootMargin`: pixels, or a part of the root's size. */
interface Distance {
  readonly by: number;
  readonly isPart: boolean;
}

/** The four of a `rootMargin`, from the top around by the right, as CSS writes a margin. */
function readMargin(text: string): readonly Distance[] {
  const read = text.trim().split(/\s+/).filter((part) => part !== '').map((part): Distance => {
    const [, by, unit] = /^(-?(?:\d+\.?\d*|\.\d+))(px|%)$/.exec(part) ?? (/^-?0+$/.test(part) ? [part, '0', 'px'] : []);
    if (by === undefined) {
      throw new SyntaxError(`auwla: rootMargin takes pixels and percent, as '0px 0px 25%'. It got '${text}'.`);
    }
    return { by: Number(by), isPart: unit === '%' };
  });
  const [top = { by: 0, isPart: false }, right = top, bottom = top, left = right] = read;
  return [top, right, bottom, left];
}

/** What `a` and `b` have in common. Undefined when they do not even touch. */
function common(a: Box, b: Box): Box | undefined {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const width = Math.min(a.right, b.right) - left;
  const height = Math.min(a.bottom, b.bottom) - top;
  return width < 0 || height < 0 ? undefined : boxAt({ left, top, width, height });
}

/** One look at the page: where each element is now, asked for once however many observers want it. */
class Look {
  private readonly moves: Moves = new Map();
  private readonly boxes = new Map<NativeNode, Box>();
  readonly time = performance.now();

  boxOf(node: NativeNode): Box {
    let box = this.boxes.get(node);
    if (box === undefined) {
      box = nodeOf(node)?.boxIn(this.moves) ?? NOTHING;
      this.boxes.set(node, box);
    }
    return box;
  }
}

/** Those that observe something now. */
const observing = new Set<IntersectionObserver>();

/** Look before the next frame, however often this is called until then. */
function lookSoon(): void {
  afterDrawing(observing, lookNow);
}

function lookNow(): void {
  if (isDestroyed() || observing.size === 0) {
    return;
  }
  const look = new Look();
  for (const observer of [...observing]) {
    observer.look(look);
  }
  // Only when an app changed something: each flush brings a look about.
  showWhatChanged();
}

export class IntersectionObserver {
  readonly root: Options['root'];
  readonly rootMargin: string;
  readonly thresholds: readonly number[];
  private readonly margin: readonly Distance[];
  private readonly runtime = getActiveApplicationRuntime();
  /** Each element observed, with how many of `thresholds` it had reached when the app was told last. -1 before that. */
  private readonly reached = new Map<NativeNode, number>();
  private entries: Entry[] = [];

  constructor(private readonly callback: Callback, { root = null, rootMargin = '0px', threshold = 0 }: Options = {}) {
    this.root = root;
    this.margin = readMargin(rootMargin);
    this.rootMargin = this.margin.map(({ by, isPart }) => `${by}${isPart ? '%' : 'px'}`).join(' ');
    const thresholds = typeof threshold === 'number' ? [threshold] : [...threshold];
    if (thresholds.some((part) => !(part >= 0 && part <= 1))) {
      throw new RangeError('auwla: each threshold is a part of the element, from 0 to 1.');
    }
    this.thresholds = thresholds.length === 0 ? [0] : thresholds.sort((a, b) => a - b);
  }

  observe(target: NativeNode): void {
    if (this.reached.has(target)) {
      return;
    }
    this.reached.set(target, -1);
    observing.add(this);
    onMoves(lookSoon);
    // Lynx answers this once it has laid the element out, which a new one is not yet.
    const node = nodeOf(target);
    if (node !== undefined) {
      callMethod(node, 'boundingClientRect', {}, lookSoon);
    }
    lookSoon();
  }

  unobserve(target: NativeNode): void {
    this.reached.delete(target);
    if (this.reached.size === 0) {
      observing.delete(this);
      if (observing.size === 0) {
        offMoves(lookSoon);
      }
    }
  }

  disconnect(): void {
    [...this.reached.keys()].forEach((target) => this.unobserve(target));
    this.entries = [];
  }

  takeRecords(): Entry[] {
    const { entries } = this;
    this.entries = [];
    return entries;
  }

  /** Tell the app of each element that has come further into sight, or out of it. */
  look(look: Look): void {
    // `document` and `<html>` are as large as the window, and all is in them.
    const { root } = this;
    const rootNode = root == null || root.nodeType !== 1 || root === documentElement ? undefined : root as NativeNode;
    const rootBounds = this.widened(rootNode === undefined ? boxAt({ left: 0, top: 0, ...windowSize() }) : look.boxOf(rootNode));
    for (const [target, before] of this.reached) {
      const box = look.boxOf(target);
      const seen = this.seenPart(target, box, rootNode, rootBounds, look);
      const area = box.width * box.height;
      const ratio = seen === undefined ? 0 : area === 0 ? 1 : Math.min(1, (seen.width * seen.height) / area);
      // As browsers count: one that shows less than the first threshold is not in sight yet.
      const above = this.thresholds.findIndex((threshold) => threshold > ratio);
      const reached = seen === undefined ? 0 : above === -1 ? this.thresholds.length : above;
      if (reached !== before) {
        this.reached.set(target, reached);
        this.entries.push({
          target,
          time: look.time,
          rootBounds,
          boundingClientRect: box,
          intersectionRect: seen ?? NOTHING,
          intersectionRatio: ratio,
          isIntersecting: reached > 0,
        });
      }
    }
    if (this.entries.length > 0) {
      const entries = this.takeRecords();
      tellObserver(this.runtime ?? nodeOf(entries[0]!.target)?.runtime, () => this.callback.call(this, entries, this));
    }
  }

  /** The part of `target` that shows in the root. Undefined when none does, or when it is not laid out. */
  private seenPart(target: NativeNode, box: Box, root: NativeNode | undefined, rootBounds: Box, look: Look): Box | undefined {
    if (box.width === 0 && box.height === 0 && box.left === 0 && box.top === 0) {
      return undefined;
    }
    let seen: Box | undefined = box;
    let around = nodeOf(target)?.parentNode ?? null;
    for (; around !== null && around !== root && seen !== undefined; around = around.parentNode) {
      if (around.isScrollable) {
        seen = common(seen, look.boxOf(around));
      }
    }
    const isInRoot = root === undefined || around === root;
    return seen === undefined || !isInRoot ? undefined : common(seen, rootBounds);
  }

  /** The root's box with `rootMargin` around it. */
  private widened({ left, top, width, height }: Box): Box {
    const [above, right, below, before] = this.margin.map(({ by, isPart }, side) => (isPart ? (by / 100) * (side % 2 === 0 ? height : width) : by));
    return boxAt({ left: left - before!, top: top - above!, width: Math.max(0, width + before! + right!), height: Math.max(0, height + above! + below!) });
  }
}

// Before any of the app's modules run: the page's entry imports this file before them, in an app that uses it (`native-build.ts`).
if (__MAIN_THREAD__) {
  defineMissing('IntersectionObserver', IntersectionObserver);
}
