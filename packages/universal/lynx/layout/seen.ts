/** Which part of the window something on the page is seen in: what scrolls it, as far as that is in the window. */
import { placeNow } from '../tree/measure';
import type { NativeNode } from '../tree/native-tree';
import { windowSize } from '../window/device';

export interface Seen {
  readonly top: number;
  readonly bottom: number;
}

/** What scrolls the content of `box`, which may be the box itself. Undefined where that is the page. */
export function scrollerOf(box: NativeNode): NativeNode | undefined {
  for (let around: NativeNode | null = box; around !== null; around = around.parentNode) {
    if (around.flow?.scrolls === 'y') {
      return around;
    }
  }
  return undefined;
}

/** The part of the window where what `scroller`, or the page, scrolls can be seen. Undefined where there is none. */
export function seenIn(scroller: NativeNode | undefined): Seen | undefined {
  const at = scroller?.outerElement === undefined ? undefined : placeNow(scroller.outerElement);
  const { height } = windowSize();
  const top = at === undefined ? 0 : Math.max(0, at.top);
  const bottom = at === undefined ? height : Math.min(height, at.top + at.height);
  return bottom > top ? { top, bottom } : undefined;
}
