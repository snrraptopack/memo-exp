/**
 * `requestAnimationFrame` as a browser has it, over Lynx's own.
 *
 * - Lynx tells a callback the time since the device started. In a browser it is on `performance.now()`'s clock, and an
 *   app that takes one from the other gets how long something has been going on.
 * - A browser draws what the callback changed with that same frame. Lynx draws only what the page has flushed, so the page
 *   does so right after the callback (`flush.ts`).
 */
type NextFrame = (callback: (time: number) => void) => number;

let showChanges: () => void = () => {};

/** Have `show` put on the screen what a frame's callback changed. */
export function afterEachFrame(show: () => void): void {
  showChanges = show;
}

/** The web's `requestAnimationFrame` over `nextFrame`, Lynx's. */
export function webFrames(nextFrame: NextFrame): NextFrame {
  return (callback) => nextFrame(() => {
    try {
      callback(performance.now());
    } finally {
      showChanges();
    }
  });
}
