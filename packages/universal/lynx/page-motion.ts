/**
 * How one page gives way to the next in a phone's app: the new page comes in from the side and fades
 * in as it does. Going back, it comes from the other side. An app does nothing for it.
 *
 * It uses the router's own hook for moving between pages, which `<Transition>` uses in a browser
 * (`runtime/src/route-transition.ts`). The router publishes the new page, the app swaps it in, and the
 * native tree tells this file what left and what came (`TreeWatcher`). The new one then plays an
 * animation. A page that comes in two steps, first a loading sign and then its content, has the second
 * join the motion where it is.
 *
 * **The page left goes at once, and nothing about the layout changes for the motion.** Keeping the old
 * page beside the new one means taking it out of the layout while both move. On a phone that failed,
 * and two pages then shared the screen, half each. The new page alone moves by its `opacity` and
 * `transform`, which touch no layout, so whatever happens to the animation, the page is where it
 * belongs.
 *
 * Where pages do not move, as on the desktop, the new one is simply there. Either way, going back to
 * a page finds its lists where they were left (`scroll-memory.ts`).
 *
 * **Between the tabs of an app nothing moves**: a link in a `<nav>` shows its page at once (`switchAtOnce`).
 *
 * Only the part that changed moves: in a layout with a bar that stays, the page beside it. A
 * navigation that swaps nothing, such as a new query, moves nothing.
 *
 * The design is the coming half of Material's shared axis:
 * https://m3.material.io/styles/motion/transitions/transition-patterns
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
import { flushPage } from './flush';
import { watchTree, type NativeNode } from './native-tree';
import { rememberScroll, restoreScroll } from './scroll-memory';
import { setMoving } from './still';

/** Lynx calls back at its next frame, as a browser does. */
declare function requestAnimationFrame(callback: (time: number) => void): number;

/** How long it takes, in milliseconds. */
const DURATION = 300;

/** Time for Lynx to draw the end of it, before the animation is let go. */
const LAST_FRAMES = 60;

/** How far a page slides, in CSS pixels: as far as Android's own screens do. */
const DISTANCE = 96;

/** The part of the time, from 0 to 1, after which the page is fully seen. */
const SEEN = 0.5;

/** Material's standard easing: quick to start, slow to settle. */
const EASING = 'cubic-bezier(0.2, 0, 0, 1)';

/** Which way the pages move: to a page after this one, back to one before it, or in place of it. */
export type Direction = 'forward' | 'back' | 'replace';

/** A view that left or came, and the view it was or is in. */
interface Change {
  readonly parent: NativeNode;
  readonly node: NativeNode;
}

/** What left and what came while the router published a page. */
interface Swap {
  readonly left: Change[];
  readonly entered: Change[];
}

/** A page that left, and the one that took its place. */
interface Page {
  readonly old: NativeNode;
  readonly entered: NativeNode;
  readonly parent: NativeNode;
}

/** One move from page to page, while it goes. */
interface Move {
  end(): void;
}

/** The address the next move leads to, when it is one without motion. */
let atOnce: string | undefined;

/**
 * Go to the page at `href` without motion, when that is next. Tabs are pages beside one another: a page that slides in
 * at each press on one makes the app feel slow, and as if it went somewhere deeper.
 */
export function switchAtOnce(href: string): void {
  atOnce = href;
}

export interface MotionOptions {
  /** Whether pages move into one another. */
  readonly moves: boolean;
  /** Runs just before a page gives way to another, and just after. */
  readonly leaves?: () => void;
  readonly left?: () => void;
}

/**
 * Take over going between `app`'s pages from now on. Without `moves`, a page takes the other's place
 * at once. Returns how to stop.
 *
 * The router asks the active application runtime how to move. That is the app's inside its handlers,
 * and the page's own once the router has waited for a page's data, so both are told.
 */
export function startPageMotion(app: ApplicationRuntime, history: RouteHistory, options: MotionOptions): () => void {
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
    options.leaves?.();

    const swap: Swap = { left: [], entered: [] };
    watchTree({
      entered: (parent, node) => {
        swap.entered.push({ parent, node });
      },
      leaves: (parent, node) => {
        swap.left.push({ parent, node });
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
      options.left?.();
      const direction = directionTo(href);
      const page = pageIn(swap);
      if (page !== undefined) {
        rememberScroll(shownKey, page.old);
        restoreScroll(history.location.key, page.entered);
      }
      shownIndex = history.location.index;
      shownKey = history.location.key;
      const moves = options.moves && atOnce !== href;
      atOnce = undefined;
      if (moves && page !== undefined) {
        move = begin(page, direction);
      }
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

  /** Bring the new page of `page` in. */
  function begin({ entered, parent }: Page, direction: Direction): Move {
    /** When it was first seen. Building and laying out a page may take longer than the whole motion does. */
    let started: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    let incoming: ElementAnimation;

    /** Move `node` as the new page moves by now: from the start, or from where it has got to. */
    function join(node: NativeNode): void {
      incoming = new ElementAnimation(node.outerElement!, framesIn(direction), {
        duration: DURATION, easing: EASING, fill: 'backwards', delay: started === undefined ? 0 : started - Date.now(),
      });
    }

    const next: Move = {
      end() {
        ended = true;
        clearTimeout(timer);
        watchTree(null);
        if (move === next) {
          move = undefined;
        }
        incoming.cancel();
        setMoving(false);
      },
    };

    // What takes the new page's place while it comes in, comes in with it.
    watchTree({
      entered: (into, node) => {
        if (into === parent) {
          join(node);
        }
      },
      leaves: () => undefined,
    });
    join(entered);
    setMoving(true);
    // The first frame is the one Lynx draws the new page in, and the motion begins with it.
    requestAnimationFrame(() => {
      if (!ended) {
        started = Date.now();
        timer = setTimeout(() => next.end(), DURATION + LAST_FRAMES);
      }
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

/**
 * The page in `swap`: a view that left, and one that came in its place. Other parts of the app may
 * have changed with it, such as a button only one page has; the largest is the page.
 *
 * A page brings hundreds of views and takes hundreds away, so each list is gone through once.
 */
function pageIn(swap: Swap): Page | undefined {
  const left = onlyChanges(swap.left);
  const entered = onlyChanges(swap.entered.filter(({ parent, node }) => node.parentNode === parent));

  let page: Page | undefined;
  let largest = 0;
  for (const [parent, old] of left) {
    const next = entered.get(parent);
    // Several views side by side in place of one another are no page.
    if (old === null || next === undefined || next === null) {
      continue;
    }

    const size = sizeOf(old) + sizeOf(next);
    if (size > largest) {
      page = { old, entered: next, parent };
      largest = size;
    }
  }
  return page;
}

/** By each parent, the one view that changed in it, or null when several did. */
function onlyChanges(changes: readonly Change[]): Map<NativeNode, NativeNode | null> {
  const only = new Map<NativeNode, NativeNode | null>();
  for (const { parent, node } of changes) {
    only.set(parent, only.has(parent) ? null : node);
  }
  return only;
}

/** How many nodes a view holds. */
function sizeOf(node: NativeNode): number {
  return node.childNodes.reduce((sum, child) => sum + sizeOf(child), 1);
}

/** The new page: from the side it comes from to its place, and seen before it gets there. */
function framesIn(direction: Direction): Frame[] {
  const way = { forward: 1, back: -1, replace: 0 }[direction];
  return [
    { offset: 0, opacity: 0, transform: `translateX(${way * DISTANCE}px)` },
    { offset: SEEN, opacity: 1 },
    { offset: 1, opacity: 1, transform: 'translateX(0px)' },
  ];
}
