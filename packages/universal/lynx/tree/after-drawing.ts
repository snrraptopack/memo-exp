/**
 * Running an app's handlers outside the drawing of a frame.
 *
 * Android moves a list that glides on by itself **while it draws it**, and Lynx tells the page of the move right there, on
 * the same thread. The same goes for a picture that is ready as it is about to be drawn. A handler that takes an element
 * off the page then takes a view away that Android is about to draw, and the app closes with "Attempt to read from field
 * 'View.mViewFlags' on a null object reference". A browser runs its `scroll` handlers before it draws the next frame, once
 * for each frame, and so does this.
 *
 * The desktop has the same in another way: Lynxtron tells of a scroll while it moves what is in the scroller. A flush
 * right there that takes an element out of it, as `position: fixed` does, closes the app (0xC0000005). A microtask is
 * too soon as well. So whatever hears of a scroll may note things at once, but changes the page only from here.
 */

import { askAsPage } from '../web-platform/frames';

/** Lynx calls back before it draws its next frame, as a browser does. A test has none. */
declare const requestAnimationFrame: ((callback: (time: number) => void) => number) | undefined;

/** The events Lynx may send while it draws. */
const SENT_WHILE_DRAWING: ReadonlySet<string> = new Set(['scroll', 'scrollend', 'load', 'error']);

/** What waits for the next frame, in the order it came: for each listener only the last, as it tells how things are now. */
let waiting = new Map<object, () => void>();

export function isSentWhileDrawing(event: string): boolean {
  return SENT_WHILE_DRAWING.has(event);
}

/** Run `call` before the next frame is drawn. Another for the same `listener` until then takes its place. */
export function afterDrawing(listener: object, call: () => void): void {
  if (waiting.size === 0) {
    if (typeof requestAnimationFrame === 'function') {
      askAsPage(() => requestAnimationFrame(runWaiting));
    } else {
      setTimeout(runWaiting, 0);
    }
  }
  waiting.set(listener, call);
}

function runWaiting(): void {
  const calls = waiting;
  waiting = new Map();
  for (const call of calls.values()) {
    call();
  }
}
