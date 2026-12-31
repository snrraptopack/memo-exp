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
 * **An app that says itself how its pages move**, by a `<Transition>` around them, has that and none of this
 * (`view-transition.ts`), on the desktop and between tabs too.
 *
 * Only the part that changed moves: in a layout with a bar that stays, the page beside it. A
 * navigation that swaps nothing, such as a new query, moves nothing.
 *
 * The design is the coming half of Material's shared axis:
 * https://m3.material.io/styles/motion/transitions/transition-patterns
 */
import {
  commit,
  installRouteHost,
  readRouteTransition,
  runWithApplicationRuntime,
  type ApplicationRuntime,
  type RouteTransition,
  type TransitionLocation,
} from '@auwla/runtime/client';
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { RouteHistory } from '@auwla/router';
import { ElementAnimation, type Frame } from '../tree/animate';
import { hangAgainSoon } from '../layout/fixed';
import { mayBeLayer } from '../layout/piles';
import { beforeFlush, flushPage } from '../tree/flush';
import { watchTree, type NativeNode } from '../tree/native-tree';
import { pagePlace, pageScrollTop, rememberPagePlace, showPagePlace } from '../layout/page-scroll';
import { rememberScroll, restoreScroll } from './scroll-memory';
import { setMoving } from './still';
import { KeptPages } from './kept-pages';
import { deviceNow } from '../window/device';
import { asPageChange, endPageTransition } from './view-transition';
import { afterMicrotasks } from '../web-platform/microtasks';

/** Lynx calls back at its next frame, as a browser does. */
declare function requestAnimationFrame(callback: (time: number) => void): number;

/** How long it takes, in milliseconds. */
const DURATION = 240;

/** Time for Lynx to draw the end of it, before the animation is let go. */
const LAST_FRAMES = 60;

/** How long a suspended page's content may arrive after a loading view and still fade in smoothly. */
const SUSPEND_WINDOW = 2500;

/** How long a suspended page's content takes to fade in once the transition has already settled. */
const FADE_DURATION = 140;

/** How deep beneath a class-changing ancestor to look for panes switching `display: none`. */
const VISIBILITY_DEPTH = 3;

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
  /** Whether a page that is left may rest behind the next, in place of ending (`kept-pages.ts`). */
  readonly keepsPages?: boolean;
  /** Gets how to end the pages that rest, for when someone signs in or out. */
  readonly onKeep?: (endAll: () => void) => void;
}

/**
 * Take over going between `app`'s pages from now on. Without `moves`, a page takes the other's place
 * at once. Returns how to stop.
 *
 * The router asks the active application runtime how to move. That is the app's inside its handlers,
 * and the page's own once the router has waited for a page's data, so both are told.
 */
export function startPageMotion(
  app: ApplicationRuntime,
  history: RouteHistory,
  options: MotionOptions,
  /** The ids of the routes the address leads to now. */
  routeIds: () => readonly string[] = () => [],
): () => void {
  let move: Move | undefined;
  let shownIndex = history.location.index;
  let shownKey = history.location.key;

  const kept = options.keepsPages === true ? new KeptPages(app, routeIds) : undefined;
  options.onKeep?.(() => {
    endPageTransition();
    kept?.endAll();
  });

  /** Which way the last one went. */
  let went: Direction = 'replace';
  const removals = [
    // Asked outside the app, where its `<Transition>` is not known.
    installRouteHost(() => runWithApplicationRuntime(app, readRouteTransition)!),
    runWithApplicationRuntime(app, () => installRouteHost(wayBetween)),
  ];

  /**
   * What the router goes by: the app's own `<Transition>` if it has one that follows the pages. Where that has nothing for
   * two pages, as `change` says the same of both, nothing moves, as in a browser.
   */
  function wayBetween(own: RouteTransition | undefined): RouteTransition {
    if (own === undefined) {
      return (_from, to, publish, isCurrent) => goTo(to, publish, isCurrent, false);
    }
    return (from, to, publish, isCurrent) => runWithApplicationRuntime(app, () => asPageChange(
      () => own(from, to, () => swapTo(to.href, publish, true), isCurrent, () => {}, () => went),
    )) ?? goTo(to, publish, isCurrent, true);
  }

  /**
   * Publish the page just after the code that navigated is done, as a browser's view transition
   * does: a handler's writes settle only as it ends, so within it nothing has been swapped yet.
   */
  function goTo<T>(to: TransitionLocation, publish: () => T, isCurrent: () => boolean, movesByApp: boolean): Promise<T> {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (isDestroyed() || !isCurrent()) {
          reject(new DOMException('Route navigation was superseded', 'AbortError'));
          return;
        }
        try {
          resolve(swapTo(to.href, publish, movesByApp));
        } catch (error) {
          // A browser tells of a navigation that failed where nobody waits for it. Here it left a blank page and no word.
          console.error(`auwla: the page at ${to.href} could not be shown.`, error);
          reject(error);
        }
        // With what the effects of the page do.
        afterMicrotasks(flushPage);
      }, 0);
    });
  }

  /** Publish the page, and set in motion what that swaps, unless the app sees to that itself (`view-transition.ts`). */
  function swapTo<T>(href: string, publish: () => T, movesByApp: boolean): T {
    move?.end();
    endPageTransition();
    options.leaves?.();
    kept?.beforeSwap();

    const wasAt = pageScrollTop();
    const swap: Swap = { left: [], entered: [] };
    const wasHidden = new Map<NativeNode, boolean>();
    watchTree({
      entered: (parent, node) => {
        swap.entered.push({ parent, node });
      },
      leaves: (parent, node) => {
        swap.left.push({ parent, node });
      },
      changingClasses: (node) => {
        recordVisibility(node, wasHidden, VISIBILITY_DEPTH);
      },
    });
    try {
      const show = (): T => {
        const published = publish();
        commit();
        return published;
      };
      return runWithApplicationRuntime(app, () => {
        return kept === undefined ? show() : kept.during({
          from: shownKey,
          to: () => history.location.key,
          direction: () => directionTo(href),
          byTab: atOnce === href,
        }, show);
      });
    } finally {
      watchTree(null);
      options.left?.();
      const direction = directionTo(href);
      went = direction;
      const page = pageIn(swap);
      const revealed = revealedIn(wasHidden);
      if (page !== undefined) {
        rememberScroll(shownKey, page.old);
        restoreScroll(history.location.key, page.entered);
      }
      rememberPagePlace(shownKey, wasAt);
      showPagePlace(history.location.key, href);
      shownIndex = history.location.index;
      shownKey = history.location.key;
      const moves = options.moves && !deviceNow().reducedMotion && !movesByApp && atOnce !== href;
      atOnce = undefined;
      if (moves) {
        const target = transitionTarget(page, revealed);
        if (target !== undefined) {
          const middle = pagePlace(history.location.key) + (globalThis as unknown as { readonly innerHeight: number }).innerHeight / 2;
          move = begin(target.node, target.watchParent, target.initialChild, direction, middle);
        }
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

  /** Bring `target` in, and smoothly transition suspended content that replaces `initialChild` in `watchParent`. */
  function begin(
    target: NativeNode,
    watchParent: NativeNode | undefined,
    initialChild: NativeNode | undefined,
    direction: Direction,
    middle: number,
  ): Move {
    /** When the first frame drew `target`. Building and laying out a page may take longer than the whole motion does. */
    let started: number | undefined;
    let slideDone = false;
    let initialLeft = false;
    let slideTimer: ReturnType<typeof setTimeout> | undefined;
    let suspendTimer: ReturnType<typeof setTimeout> | undefined;
    let fadeTimer: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    let incoming: ElementAnimation | undefined;
    let fading: ElementAnimation | undefined;
    /** The views those animate. */
    const moved = new Set<NativeNode>();

    /** Let both go. What is fixed in a view that moved goes back to the window then (`fixed.ts`). */
    function letGo(): void {
      incoming?.cancel();
      incoming = undefined;
      fading?.cancel();
      moved.forEach(hangAgainSoon);
      moved.clear();
    }

    /**
     * Attach an animation once the current flush's dirty `Flow`s have settled, so we never run
     * `Flow.settle()` synchronously inside a commit/update and `node.outerElement` is already final.
     */
    function onceSettled(run: () => void): void {
      beforeFlush(() => {
        if (!ended) {
          run();
        }
      });
    }

    /** Slide `node` in from the start, or join the slide already in progress. */
    function slide(node: NativeNode, joinDelay?: number): void {
      onceSettled(() => {
        const element = node.outerElement;
        if (element === undefined) {
          return;
        }
        moved.add(node);
        mayBeLayer(node);
        incoming = new ElementAnimation(element, framesIn(direction, middle), {
          duration: DURATION,
          easing: EASING,
          fill: 'backwards',
          delay: joinDelay ?? 0,
        });
      });
    }

    /** Cross-fade suspended content arriving after the page container has already slid in. */
    function fadeIn(node: NativeNode): void {
      onceSettled(() => {
        const element = node.outerElement;
        if (element === undefined) {
          return;
        }
        fading?.cancel();
        moved.add(node);
        mayBeLayer(node);
        fading = new ElementAnimation(element, framesFade(), {
          duration: FADE_DURATION,
          easing: EASING,
          fill: 'backwards',
        });
        clearTimeout(fadeTimer);
        fadeTimer = setTimeout(() => {
          if (!ended) {
            next.end();
          }
        }, FADE_DURATION + LAST_FRAMES);
      });
    }

    const next: Move = {
      end() {
        if (ended) {
          return;
        }
        ended = true;
        clearTimeout(slideTimer);
        clearTimeout(suspendTimer);
        clearTimeout(fadeTimer);
        watchTree(null);
        if (move === next) {
          move = undefined;
        }
        letGo();
        setMoving(false);
      },
    };

    if (watchParent !== undefined && initialChild !== undefined) {
      // A suspended page removes its loading view (`initialChild`) and inserts its real content
      // in `watchParent` once its data arrives.
      watchTree({
        entered: (into, node) => {
          if (into !== watchParent || !initialLeft || ended || isHiddenTree(node)) {
            return;
          }
          watchTree(null);
          clearTimeout(suspendTimer);
          if (slideDone || target === watchParent || target.contains(watchParent)) {
            fadeIn(node);
          } else {
            const elapsed = started === undefined ? 0 : Date.now() - started;
            slide(node, -Math.min(elapsed, DURATION * 0.5));
          }
        },
        leaves: (from, node) => {
          if (from === watchParent && node === initialChild) {
            initialLeft = true;
          }
        },
      });
      suspendTimer = setTimeout(() => {
        watchTree(null);
        if (slideDone && fading === undefined) {
          next.end();
        }
      }, SUSPEND_WINDOW);
    }

    slide(target);
    setMoving(true);
    // The first frame is the one Lynx draws the new page in, and the motion begins with it.
    requestAnimationFrame(() => {
      if (!ended) {
        started = Date.now();
        slideTimer = setTimeout(() => {
          slideDone = true;
          incoming?.cancel();
          incoming = undefined;
          setMoving(false);
          if (watchParent === undefined && fading === undefined) {
            next.end();
          } else {
            // The page's content may come long after.
            moved.forEach(hangAgainSoon);
          }
        }, DURATION + LAST_FRAMES);
      }
    });
    return next;
  }

  return () => {
    move?.end();
    endPageTransition();
    kept?.close();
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

/**
 * A page that enters from the leading side (`shiftX` positive for forward, negative for back) while
 * scaled slightly above 1 around the middle of the visible viewport.
 *
 * Because the old page leaves immediately, a bare `translateX` exposes a vertical strip of the bare
 * window background on the leading edge. Pairing `translateX(±shiftX%)` with `scale >= 1 + 2 * |shiftX|`
 * keeps all four edges at or past the viewport bounds (`-0.3%`..`108.7%` forward, `-6.7%`..`100.3%` back)
 * so no white strip can ever flash while still delivering clear directional forward and back motion.
 *
 * `middle` is how far down the page the middle of the screen is, in pixels, so long scrolling pages
 * stay anchored around the visible viewport instead of dropping from above.
 */
function enterTransform(direction: 'forward' | 'back', middle: number): string {
  const scale = direction === 'forward' ? 1.09 : 1.07;
  const shiftX = direction === 'forward' ? 4.2 : -3.2;
  const more = scale - 1;
  return `translateX(${shiftX}%) translateY(${rounded(more * 50)}%) translateY(${rounded(-more * middle)}px) scale(${scale})`;
}

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The new page: enters directionally (from the right going forward, from the left going back) with a
 * subtle fade-in and edge-safe over-scale so neither edge exposes a bare background strip.
 */
function framesIn(direction: Direction, middle: number): Frame[] {
  if (direction === 'replace') {
    return [
      { offset: 0, opacity: 0.88 },
      { offset: 1, opacity: 1 },
    ];
  }
  return [
    { offset: 0, opacity: direction === 'forward' ? 0.86 : 0.88, transform: enterTransform(direction, middle) },
    { offset: 1, opacity: 1, transform: 'translateX(0%) translateY(0%) translateY(0px) scale(1)' },
  ];
}

/** Suspended content arriving after the page container is already in place settles in without flashing blank. */
function framesFade(): Frame[] {
  return [
    { offset: 0, opacity: 0.75 },
    { offset: 1, opacity: 1 },
  ];
}

/** Whether `node` or any of its ancestors shows nothing now. */
function isHiddenTree(node: NativeNode): boolean {
  for (let current: NativeNode | null = node; current !== null; current = current.parentNode) {
    if (current.isUnshown) {
      return true;
    }
  }
  return false;
}

/** Snapshot visibility of `node` and nearby element descendants before its classes change. */
function recordVisibility(node: NativeNode, map: Map<NativeNode, boolean>, depth: number): void {
  if (node.outerElement !== undefined && !map.has(node)) {
    map.set(node, node.isUnshown);
  }
  if (depth <= 0) {
    return;
  }
  for (const child of node.childNodes) {
    if (child.outerElement !== undefined) {
      recordVisibility(child, map, depth - 1);
    }
  }
}

/** The largest element that switched from `display: none` to visible during this navigation swap. */
function revealedIn(wasHidden: ReadonlyMap<NativeNode, boolean>): NativeNode | undefined {
  let best: NativeNode | undefined;
  let largest = 0;
  for (const [node, hiddenBefore] of wasHidden) {
    if (!hiddenBefore || !node.isConnected || isHiddenTree(node)) {
      continue;
    }
    const size = sizeOf(node);
    if (size > largest) {
      best = node;
      largest = size;
    }
  }
  return best;
}

/** Pick the visible view to animate, handling both direct route swaps and responsive master-detail panes. */
function transitionTarget(
  page: Page | undefined,
  revealed: NativeNode | undefined,
): { readonly node: NativeNode; readonly watchParent: NativeNode | undefined; readonly initialChild: NativeNode | undefined } | undefined {
  if (page !== undefined) {
    if (isHiddenTree(page.entered)) {
      // The swapped route view sits in a pane that just became `display: none` (e.g. going back
      // from a detail view to a list pane): slide the newly revealed sibling pane instead.
      return revealed === undefined ? undefined : { node: revealed, watchParent: undefined, initialChild: undefined };
    }
    if (revealed !== undefined && (revealed === page.parent || revealed.contains(page.parent))) {
      // A hidden detail pane just became visible with the new route inside it: slide the pane
      // itself so a suspended skeleton→content swap inside it does not restart the slide.
      return { node: revealed, watchParent: page.parent, initialChild: page.entered };
    }
    return { node: page.entered, watchParent: page.parent, initialChild: page.entered };
  }
  return revealed === undefined ? undefined : { node: revealed, watchParent: undefined, initialChild: undefined };
}
