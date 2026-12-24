/**
 * Where each page was scrolled to, so that going back to a list finds it where it was left. A page
 * is built anew when it is shown again, and its lists with it, so they would start at their top.
 *
 * A page's `<ScrollView>`s are told apart by their order in it. The places are kept by the page's
 * entry in the history, not by its address: opening the same page from a link starts at the top, as
 * in a browser.
 */
import type { NativeNode } from '../tree/native-tree';
import { scrollingOf, type ScrollPlace } from '../tree/scrolling';

/** How long, in milliseconds, content may take to come before a list stops waiting for it. */
const PATIENCE = 1000;

/** How far from its top, in pixels, a list may be and still count as being there. */
const NEAR = 2;

const places = new Map<string, readonly ScrollPlace[]>();

/** Remember how far the lists in `page` are scrolled, for the history entry with this key. */
export function rememberScroll(key: string, page: NativeNode): void {
  const views = scrollViewsIn(page).map((view) => scrollingOf(view).place);
  if (views.some(({ top }) => top > 0)) {
    places.set(key, views);
  } else {
    places.delete(key);
  }
}

/**
 * Open the lists in `page` where they were when its history entry was left. The page has just been
 * built and is not on the screen yet, so Lynx itself puts each list there as it first draws it, or
 * as soon as the list has content enough to reach that far.
 */
export function restoreScroll(key: string, page: NativeNode): void {
  const saved = places.get(key);
  if (saved === undefined) {
    return;
  }

  const waiting: { readonly view: NativeNode; readonly top: number }[] = [];
  for (const [index, view] of scrollViewsIn(page).entries()) {
    const place = saved[index];
    if (place !== undefined && place.top > 0 && !scrollingOf(view).openListAt(place)) {
      scrollingOf(view).openAt(place.top);
      waiting.push({ view, top: place.top });
    }
  }

  setTimeout(() => {
    for (const { view, top } of waiting) {
      stopWaiting(view, top);
    }
  }, PATIENCE);
}

/**
 * Lynx would wait for good, and move a list that grows long enough much later under the person's
 * finger. So the waiting ends here, and a list that came back shorter shows its end, the nearest
 * there is to where it was.
 */
function stopWaiting(view: NativeNode, top: number): void {
  if (!view.isConnected) {
    return;
  }

  scrollingOf(view).openAt(0);
  // Still at its top: Lynx has not moved it, and neither has the person or the app.
  if (view.scrollTop <= NEAR) {
    view.scrollTo({ top: Math.min(top, Math.max(0, view.scrollHeight - view.clientHeight)) });
  }
}

function scrollViewsIn(node: NativeNode): NativeNode[] {
  return node.localName === 'scrollview' || node.isScrollable === true ? [node] : node.childNodes.flatMap(scrollViewsIn);
}
