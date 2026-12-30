/**
 * Scrolling the page itself.
 *
 * On the web, a page that is taller than the window simply scrolls: nobody writes a list for it. A Lynx page does not,
 * and what is below its edge cannot be reached. So an app that writes HTML stands in a `<scroll-view>` as big as the
 * page:
 *
 *     page  →  scroll-view  →  the app
 *
 * An app that fits in the page, and has lists of its own that scroll, notices nothing of it.
 *
 * There is one for the whole app, as in a browser. Going to another page starts at its top, and going back finds a
 * page where it was left (`page-motion.ts` calls the two). `window.scrollTo`, `window.scrollY` and the window's
 * `scroll` event are this scroller's.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { afterDrawing } from '../tree/after-drawing';
import { attachedPage } from '../tree/attached-page';
import { Destination, setPageDestination } from '../tree/destination';
import { afterFlush, flushPage } from '../tree/flush';
import { listen } from '../tree/listeners';
import { scrolledNow } from '../tree/measure';
import { mayHaveMoved } from '../tree/moves';
import { makeAhead } from './far-rows';
import { windowSize } from '../window/device';
import { tellPageScrolled } from '../window/document';

/** The scroll view is as big as the page, and lays out what is in it as the page did. */
const AS_BIG_AS_THE_PAGE = 'width: 100%; height: 100%;';

/**
 * When to try again to go back to where a page was, in milliseconds. A page often comes in two steps, first a loading
 * sign and then its content, and only the second is tall enough.
 */
const TRIES = [50, 150, 300, 600, 1000];

/** How far from a place, in pixels, still counts as being there. */
const NEAR = 2;

let scroller: ElementRef | undefined;
/** How far down it is, as Lynx said last. */
let top = 0;
/** Where the app has sent it, until Lynx is there. */
let destination = new Destination(drawnTop, pageScrollTop);

function drawnTop(): number {
  return (scroller === undefined ? undefined : scrolledNow(scroller))?.scrollY ?? top;
}

/** `scrollHeight` of the page: at least as tall as the window. */
export function pageScrollHeight(): number {
  return Math.round(windowSize().height + (scroller === undefined ? 0 : scrolledNow(scroller)?.scrollRange ?? 0));
}

/** Where each page of the history was, by the key of its entry. */
const places = new Map<string, number>();

/** What `window.scrollTo` takes: how far across and down, or an object with `top`. */
interface ScrollTarget {
  readonly top?: number;
  readonly left?: number;
  readonly behavior?: string;
}

/**
 * The class that keeps elements with a `z-index` inside the scroll view they are in (`initial-values.css`).
 */
export const HOLDS_LAYERS = 'aw-holds-layers';

/** Put a scroller in `page`, and give it: the app's elements go in there. */
export function addPageScroller(page: ElementRef): ElementRef {
  const added = __CreateScrollView(__GetElementUniqueID(page));
  __SetAttribute(added, 'scroll-orientation', 'vertical');
  __SetAttribute(added, 'scroll-bar-enable', false);
  __SetInlineStyles(added, AS_BIG_AS_THE_PAGE);
  __SetClasses(added, HOLDS_LAYERS);
  __AppendElement(page, added);
  listen(added, 'scroll', heard, {});

  scroller = added;
  top = 0;
  destination = new Destination(drawnTop, pageScrollTop);
  setPageDestination(destination);
  installOnWindow();
  return added;
}

/** The page's scroll view, for what follows it (`sticky.ts`). */
export function pageScroller(): ElementRef | undefined {
  return scroller;
}

/** Lynx says where the page is now. */
function heard(event: ElementEvent): void {
  const { scrollTop } = (event.detail ?? {}) as { readonly scrollTop?: unknown };
  if (typeof scrollTop !== 'number') {
    return;
  }
  destination.heard(scrollTop);
  if (scrollTop !== top) {
    top = scrollTop;
    mayHaveMoved();
    // Lynx tells of a scroll while it draws, where the app may not change the page.
    afterDrawing(heard, tellApp);
  }
}

/** Run the app's `scroll` listeners on `window` and `document`, once for each frame. */
function tellApp(): void {
  if (!isDestroyed()) {
    tellPageScrolled();
  }
}

/** How far down the page is scrolled, as Lynx said last. */
export function pageScrollTop(): number {
  return top;
}

/** The same for the app: where it has just sent the page, though Lynx is not there yet. */
function readTop(): number {
  return destination.at ?? top;
}

/** Scroll the page to this far down, once the changes being made now are shown. */
export function scrollPageTo(offset: number, smooth = false): void {
  const place = Math.max(0, offset);
  if (smooth || scroller === undefined) {
    destination.end();
  } else {
    destination.start(() => {
      const range = scroller === undefined ? undefined : scrolledNow(scroller)?.scrollRange;
      return range === undefined ? undefined : Math.min(place, range);
    });
  }
  afterFlush(() => {
    if (scroller !== undefined && !isDestroyed()) {
      if (!smooth) {
        makeAhead(() => place - top);
        destination.asked();
      }
      __InvokeUIMethod(scroller, 'scrollTo', { offset: place, smooth }, () => {});
    }
  });
}

/** Whether the page may be scrolled. Not while an element has a finger for itself (`setPointerCapture`). */
export function letPageScroll(may: boolean): void {
  if (scroller !== undefined) {
    __SetAttribute(scroller, 'enable-scroll', may);
  }
}

/** Remember that the page with this key in the history was left `at` this far down. */
export function rememberPagePlace(key: string, at: number): void {
  places.set(key, at);
}

/** How far down the page with this key was left. 0 for a new one. */
export function pagePlace(key: string): number {
  return places.get(key) ?? 0;
}

/** What ends the wait for a page that is not tall enough yet. */
let stopTrying: () => void = () => {};

/**
 * Show a page that was just built where it was left. A new one is shown at its top, or at the element that the address
 * names: `/#how-it-works`.
 */
export function showPagePlace(key: string, href = ''): void {
  stopTrying();
  const hash = /#(.+)$/.exec(href)?.[1];
  const named = hash === undefined || places.has(key) ? undefined : attachedPage()?.querySelector(`[id="${decodeURIComponent(hash)}"]`) ?? undefined;
  if (named !== undefined) {
    afterFlush(() => named.scrollIntoView({ behavior: 'smooth' }));
    return;
  }
  const wanted = places.get(key) ?? 0;
  if (wanted === 0) {
    // Also where it says it is at the top: it may be gliding still.
    scrollPageTo(0);
    return;
  }

  // Where our own last try got to. Anywhere else, the person has moved the page meanwhile, and keeps it.
  let reached: number | undefined;
  const goThere = () => {
    if (isDestroyed()) {
      return;
    }
    if (reached !== undefined && (Math.abs(top - wanted) <= NEAR || Math.abs(top - reached) > NEAR)) {
      stopTrying();
      return;
    }
    scrollPageTo(wanted);
    flushPage();
    reached = top;
  };

  scrollPageTo(wanted);
  const timers = TRIES.map((wait) => setTimeout(goThere, wait));
  stopTrying = () => {
    timers.forEach(clearTimeout);
    stopTrying = () => {};
  };
}

/** `window.scrollTo`, `scrollBy`, `scrollY` and the older name of the last, `pageYOffset`. */
function installOnWindow(): void {
  const targetOf = (across: number | ScrollTarget, down?: number): ScrollTarget => (
    typeof across === 'object' ? across : { left: across, top: down ?? 0 }
  );
  const go = (to: number, { behavior }: ScrollTarget) => {
    stopTrying();
    scrollPageTo(to, behavior === 'smooth');
    // A script may ask for it at any time, where no flush follows by itself.
    setTimeout(() => {
      if (!isDestroyed()) {
        flushPage();
      }
    }, 0);
  };
  const scrollTo = (across: number | ScrollTarget, down?: number) => {
    const target = targetOf(across, down);
    go(target.top ?? readTop(), target);
  };

  Object.assign(globalThis, {
    scrollTo,
    scroll: scrollTo,
    scrollBy(across: number | ScrollTarget, down?: number) {
      const target = targetOf(across, down);
      go(readTop() + (target.top ?? 0), target);
    },
  });
  for (const [name, read] of [['scrollY', readTop], ['pageYOffset', readTop], ['scrollX', () => 0], ['pageXOffset', () => 0]] as const) {
    Object.defineProperty(globalThis, name, { get: read, configurable: true });
  }
}
