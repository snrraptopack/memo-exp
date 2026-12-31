/**
 * Whether a page is moving into its place, for work that can wait until it is there.
 *
 * On Android the page's script, its layout and its drawing share one thread. So anything long that starts while a page
 * slides in stops it half way: asking the server again, or laying out the rest of a long list.
 */

let moving = false;
let waiting: (() => void)[] = [];

/** A page began to move, or stands still again (`page-motion.ts`). */
export function setMoving(isMoving: boolean): void {
  moving = isMoving;
  if (!moving && waiting.length > 0) {
    // Not at once: a motion also ends because the next page is about to come, and that one goes first.
    setTimeout(runWaiting, 0);
  }
}

function runWaiting(): void {
  if (moving) {
    return;
  }
  const calls = waiting;
  waiting = [];
  for (const call of calls) {
    call();
  }
}

/** Whether one is moving now. */
export function isPageMoving(): boolean {
  return moving;
}

/** Run `call` once no page is moving: now, if none is. */
export function whenStill(call: () => void): void {
  if (moving) {
    waiting.push(call);
  } else {
    call();
  }
}
