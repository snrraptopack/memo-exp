/**
 * How one page gives way to the next in a phone's app, as Android moves its own: the page left slides
 * a little to the side and fades, and the new one follows it in from the other. Going back plays it
 * the other way round. An app does nothing for it.
 *
 * It uses the router's own hook for moving between pages, which `<Transition>` uses in a browser
 * (`runtime/src/route-transition.ts`). In order:
 *
 * 1. The router publishes the new page, and the app swaps it in. The native tree tells this file what
 *    left and what came (`TreeWatcher`), and leaves the old page on the screen as it was.
 * 2. The old page is measured, with the new one unseen over it, then taken out of the layout at that
 *    very place. That takes a frame or two, in which nothing seems to change.
 * 3. Both move. A page that comes in two steps, first a loading sign and then its content, has the
 *    second join the motion where it is.
 * 4. The old page goes.
 *
 * Where pages do not move, as on the desktop, the new one is simply there. Either way, going back to
 * a page finds its lists where they were left (`scroll-memory.ts`).
 *
 * Only the part that changed moves: in a layout with a bar that stays, the page beside it. A
 * navigation that swaps nothing, such as a new query, moves nothing.
 *
 * The design is Material's shared axis: https://m3.material.io/styles/motion/transitions/transition-patterns
 */
import {
  commit,
  installRouteTransition,
  runWithApplicationRuntime,
  type ApplicationRuntime,
} from '@auwla/runtime/client';
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { RouteHistory } from '@auwla/router';
import { ElementAnimation, type Frame } from './animate';
import { afterFlush, flushPage } from './flush';
import { watchTree, type FrozenView, type NativeNode } from './native-tree';
import { rememberScroll, restoreScroll } from './scroll-memory';

/** How long the whole takes, in milliseconds. */
const DURATION = 300;

/** Time for Lynx to draw the end of it before the old page goes. */
const LAST_FRAMES = 40;

/** How far a page slides, in CSS pixels. */
const DISTANCE = 30;

/** The moment, in percent, the old page has faded and the new one begins to show. */
const HANDOVER = 30;

/** Material's standard easing: quick to start, slow to settle. */
const EASING = 'cubic-bezier(0.2, 0, 0, 1)';

/** Which way the pages move: to a page after this one, back to one before it, or in place of it. */
export type Direction = 'forward' | 'back' | 'replace';

/** What left and what came while the router published a page. */
interface Swap {
  readonly left: { readonly parent: NativeNode; readonly node: NativeNode }[];
  readonly entered: { readonly parent: NativeNode; readonly node: NativeNode }[];
}

/** A page on its way out, and the one that takes its place. */
interface Page {
  readonly old: FrozenView;
  readonly entered: NativeNode;
}

/** One move from page to page, from the swap to its end. */
interface Move {
  readonly direction: Direction;
  readonly old: FrozenView;
  /** The new page's view, which is another once its content takes the loading sign's place. */
  current: NativeNode;
  /** When the views began to move; undefined while the old page is measured. */
  started: number | undefined;
  end(): void;
}

/**
 * Take over going between `app`'s pages from now on. Without `moves`, a page takes the other's place
 * at once. Returns how to stop.
 *
 * The router asks the active application runtime how to move. That is the app's inside its handlers,
 * and the page's own once the router has waited for a page's data, so both are told.
 */
export function startPageMotion(app: ApplicationRuntime, history: RouteHistory, options: { readonly moves: boolean }): () => void {
  let move: Move | undefined;
  let shownIndex = history.location.index;
  let shownKey = history.location.key;

  const removals = [installRouteTransition(goTo), runWithApplicationRuntime(app, () => installRouteTransition(goTo))];

  /**
   * Publish the page just after the code that navigated is done, as a browser's view transition
   * does: a handler's writes settle only as it ends, so within it nothing has been swapped yet.
   */
  function goTo<T>(_from: unknown, to: { readonly href: string }, publish: () => T, isCurrent: () => boolean): Promise<T> {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (isDestroyed() || !isCurrent()) {
          reject(new DOMException('Route navigation was superseded', 'AbortError'));
          return;
        }
        try {
          resolve(swapTo(to.href, publish));
        } catch (error) {
          reject(error);
        }
        flushPage();
      }, 0);
    });
  }

  /** Publish the page, and set in motion what that swaps. */
  function swapTo<T>(href: string, publish: () => T): T {
    move?.end();

    const swap: Swap = { left: [], entered: [] };
    watchTree({
      entered: (parent, node) => {
        swap.entered.push({ parent, node });
      },
      leaves: (parent, node) => {
        swap.left.push({ parent, node });
        return true;
      },
    });
    try {
      return runWithApplicationRuntime(app, () => {
        const published = publish();
        commit();
        return published;
      });
    } finally {
      watchTree(null);
      const direction = directionTo(href);
      const page = pageIn(swap);
      if (page !== undefined) {
        rememberScroll(shownKey, page.old.node);
        restoreScroll(history.location.key, page.entered);
      }
      shownIndex = history.location.index;
      shownKey = history.location.key;
      move = begin(swap, options.moves ? page : undefined, direction);
    }
  }

  /**
   * Back is a step back in the history, or a link that leads to the page before this one: it reads
   * as going back, whatever the history makes of it.
   */
  function directionTo(href: string): Direction {
    const { index } = history.location;
    if (index < shownIndex) return 'back';
    if (index === shownIndex) return 'replace';
    return index === shownIndex + 1 && history.peek(-2)?.href === href ? 'back' : 'forward';
  }

  /** Move `page`, and let everything else that left go at once. */
  function begin(swap: Swap, page: Page | undefined, direction: Direction): Move | undefined {
    for (const { node } of swap.left) {
      if (node !== page?.old.node) {
        node.frozen?.release();
      }
    }
    if (page === undefined) {
      return undefined;
    }

    const { old, entered } = page;
    const { parent } = old;
    const next: Move = { direction, old, current: entered, started: undefined, end };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let incoming: ElementAnimation | undefined;

    /** Show the new page as the move has it by now: unseen at first, then on its way in. */
    function join(node: NativeNode): void {
      next.current = node;
      if (next.started === undefined) {
        node.overlayStyle(UNSEEN);
      } else {
        incoming = new ElementAnimation(node.element!, framesIn(direction), {
          duration: DURATION, easing: EASING, fill: 'both', delay: next.started - Date.now(),
        });
      }
    }

    function end(): void {
      clearTimeout(timer);
      watchTree(null);
      if (move === next) {
        move = undefined;
      }
      if (isDestroyed()) {
        return;
      }
      next.current.overlayStyle(null);
      incoming?.cancel();
      old.release();
    }

    // What takes the new page's place while it comes in, comes in with it.
    watchTree({
      entered: (into, node) => {
        if (into === parent) {
          join(node);
        }
      },
      leaves: () => false,
    });
    join(entered);

    afterFlush(() => {
      void Promise.all([placeOf(old.element), placeOf(parent.element!)]).then(([box, area]) => {
        if (move !== next || isDestroyed()) {
          return;
        }
        if (box === undefined || area === undefined) {
          end();
          flushPage();
          return;
        }

        // Out of the layout, at the very place it had in it.
        __SetInlineStyles(old.element, `position: absolute; left: ${box.left - area.left}px; top: ${box.top - area.top}px; `
          + `width: ${box.width}px; height: ${box.height}px; margin: 0px;`);
        next.current.overlayStyle(null);
        next.started = Date.now();
        new ElementAnimation(old.element, framesOut(direction), { duration: DURATION, easing: EASING, fill: 'both' });
        join(next.current);
        flushPage();

        timer = setTimeout(() => {
          end();
          flushPage();
        }, DURATION + LAST_FRAMES);
      });
    });
    return next;
  }

  return () => {
    move?.end();
    for (const remove of removals) {
      remove();
    }
    watchTree(null);
  };
}

/** Over the old page, taking no room beside it, and not to be seen yet. */
const UNSEEN = 'position: absolute; left: 0px; top: 0px; width: 100%; height: 100%; opacity: 0;';

/**
 * The page in `swap`: a view that left, and one that came in its place. Other parts of the app may
 * have changed with it, such as a button only one page has; the largest is the page.
 */
function pageIn(swap: Swap): Page | undefined {
  let page: Page & { readonly size: number } | undefined;
  for (const { parent, node } of swap.left) {
    const old = node.frozen;
    const entered = swap.entered.filter((view) => view.parent === parent && view.node.parentNode === parent);
    // Several views side by side in place of one another are no page.
    const alone = swap.left.filter((view) => view.parent === parent).length === 1 && entered.length === 1;
    if (old === undefined || !alone) continue;

    const size = sizeOf(node) + sizeOf(entered[0]!.node);
    if (page === undefined || size > page.size) {
      page = { old, entered: entered[0]!.node, size };
    }
  }
  return page;
}

/** How many nodes a view holds. */
function sizeOf(node: NativeNode): number {
  return node.childNodes.reduce((sum, child) => sum + sizeOf(child), 1);
}

/** The new page: from the side, seen once the old one has faded. */
function framesIn(direction: Direction): Frame[] {
  return [
    { offset: 0, opacity: 0, transform: slide(direction, 1) },
    { offset: HANDOVER / 100, opacity: 0 },
    { offset: 1, opacity: 1, transform: slide(direction, 0) },
  ];
}

/** The old page: to the other side, faded early. */
function framesOut(direction: Direction): Frame[] {
  return [
    { offset: 0, opacity: 1, transform: slide(direction, 0) },
    { offset: HANDOVER / 100, opacity: 0 },
    { offset: 1, opacity: 0, transform: slide(direction, -1) },
  ];
}

/** `side` 1 is where the new page starts, 0 the middle, and -1 where the old one ends. */
function slide(direction: Direction, side: 1 | 0 | -1): string {
  const way = { forward: 1, back: -1, replace: 0 }[direction];
  return `translateX(${side * way * DISTANCE}px)`;
}

interface Place {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Where Lynx laid `element` out, or undefined when it cannot say. */
function placeOf(element: FrozenView['element']): Promise<Place | undefined> {
  return new Promise((resolve) => {
    __InvokeUIMethod(element, 'boundingClientRect', {}, ({ code, data }) => {
      resolve(code === 0 ? data as Place : undefined);
    });
  });
}
