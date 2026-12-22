/**
 * Where each page was scrolled to, so that going back to a list finds it where it was left. A page
 * is built anew when it is shown again, and its lists with it, so they would start at their top.
 *
 * A page's `<ScrollView>`s are told apart by their order in it. The places are kept by the page's
 * entry in the history, not by its address: opening the same page from a link starts at the top, as
 * in a browser.
 */
import type { NativeNode, ScrollPlace } from './native-tree';

/** When to try to scroll, in milliseconds: at once, and as content that takes longer arrives. */
const ATTEMPTS = [0, 100, 300, 1000];

/** How close, in pixels, counts as being there. */
const NEAR = 2;

const places = new Map<string, readonly ScrollPlace[]>();

/** Remember how far the lists in `page` are scrolled, for the history entry with this key. */
export function rememberScroll(key: string, page: NativeNode): void {
  const views = scrollViewsIn(page).map((view) => view.scrollPlace);
  if (views.some(({ top }) => top > 0)) {
    places.set(key, views);
  } else {
    places.delete(key);
  }
}

/** Scroll the lists in `page` to where they were when its history entry was left. */
export function restoreScroll(key: string, page: NativeNode): void {
  const saved = places.get(key);
  if (saved === undefined) {
    return;
  }

  // A list opens at the row it was left at, so there is nothing to try.
  const settled = new Set<NativeNode>();
  for (const [index, view] of scrollViewsIn(page).entries()) {
    const place = saved[index];
    if (place !== undefined && place.top > 0 && view.openListAt(place)) {
      settled.add(view);
    }
  }

  /** Where this put each list, to tell when the person, or the app, has moved it since. */
  const put = new Map<number, number>();
  const attempt = () => {
    for (const [index, view] of scrollViewsIn(page).entries()) {
      const top = saved[index]?.top ?? 0;
      const last = put.get(index) ?? 0;
      const movedSince = Math.abs(view.scrollTop - last) > NEAR && Math.abs(view.scrollTop - top) > NEAR;
      if (settled.has(view) || !view.isConnected || top === 0 || Math.abs(view.scrollTop - top) <= NEAR || movedSince) {
        continue;
      }
      view.scrollTo({ top });
      // One whose content is still short stops at its end for now.
      put.set(index, Math.min(top, Math.max(0, view.scrollHeight - view.clientHeight)));
    }
  };
  for (const delay of ATTEMPTS) {
    setTimeout(attempt, delay);
  }
}

function scrollViewsIn(node: NativeNode): NativeNode[] {
  return node.localName === 'scrollview' ? [node] : node.childNodes.flatMap(scrollViewsIn);
}
