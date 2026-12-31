/**
 * `requestAnimationFrame` as a browser has it, over Lynx's own.
 *
 * - Lynx tells a callback the time since the device started. In a browser it is on `performance.now()`'s clock, and an
 *   app that takes one from the other gets how long something has been going on.
 * - A browser draws what the callback changed with that same frame. Lynx draws only what the page has flushed, so the page
 *   does so right after the callback (`flush.ts`).
 * - A browser asks for no new frame while the last one is still being drawn. Lynx does at each tick of the screen, and an app
 *   whose 3D is too much for the phone's graphics chip then had the page wait for the chip, with no time left for a touch:
 *   the phone said that the app does not respond (2026-12-31). Here the callback waits, and the page is free.
 */
type NextFrame = (callback: (time: number) => void) => number;

let showChanges: () => void = () => {};
let isBehind: () => boolean = () => false;

/** Have `show` put on the screen what a frame's callback changed. */
export function afterEachFrame(show: () => void): void {
  showChanges = show;
}

/** Have no callback run while `test` says that what draws beside the page is still at an earlier frame. */
export function holdFramesWhile(test: () => boolean): void {
  isBehind = test;
}

export interface WebFrames {
  readonly requestAnimationFrame: NextFrame;
  readonly cancelAnimationFrame: (frame?: unknown) => void;
}

/** The web's two functions over `nextFrame` and `cancelFrame`, Lynx's. */
export function webFrames(nextFrame: NextFrame, cancelFrame: (frame: number) => void): WebFrames {
  /** Of the frames that wait longer than a tick, by the number that the app has: the one Lynx has for them now. */
  const waiting = new Map<number, number>();

  const requestAnimationFrame: NextFrame = (callback) => {
    let frame = 0;
    const run = (): void => {
      if (isBehind()) {
        waiting.set(frame, nextFrame(run));
        return;
      }
      waiting.delete(frame);
      try {
        callback(performance.now());
      } finally {
        showChanges();
      }
    };
    frame = nextFrame(run);
    return frame;
  };

  return {
    requestAnimationFrame,
    /** Anything but a frame's number names none, so there is nothing to cancel. */
    cancelAnimationFrame(frame) {
      if (typeof frame !== 'number') return;
      cancelFrame(waiting.get(frame) ?? frame);
      waiting.delete(frame);
    },
  };
}
