/**
 * `queueMicrotask` as a browser has it: what it is given runs once the code that is running has ended, and never in the
 * middle of it.
 *
 * On Lynx's main thread that needs care. Where the page asks an element something, such as its size or a question about its
 * WebGL, Lynx answers with a callback right there, and as that callback ends Lynx runs *all* the promise jobs that wait
 * (`QuickContext::InternalCall`), though the function that asked has yet to go on. Auwla takes a microtask for the end of the
 * turn: it clears up there after a component that threw. In the middle of an effect that asked for a WebGL context, that made
 * the effect forget what it had read, and it opened its 3D view again at each picture (2026-12-31).
 *
 * So what is queued here waits while the page is asking, and runs with the first jobs after that. An app's own `.then` runs
 * where Lynx runs it.
 *
 * A browser also draws only when none are left. A page's effects run in them, and what those do belongs to the page's first
 * drawing. So what puts a new page on the screen waits for them (`afterMicrotasks`).
 *
 * https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#microtask-queuing
 */

type Ask = (...given: never[]) => unknown;

/** How many are queued or running, and what comes after the last. */
let queued = 0;
let following: (() => void)[] = [];

/** Run `call` once nothing is queued any more: at once if nothing is. What they queue in turn is waited for as well. */
export function afterMicrotasks(call: () => void): void {
  if (queued === 0) {
    call();
  } else {
    following.push(call);
  }
}

/** One has run, whether or not it threw. */
function oneIsDone(): void {
  queued--;
  while (queued === 0 && following.length > 0) {
    const call = following.shift()!;
    try {
      call();
    } catch (error) {
      // As from a job of its own: the others still come.
      void Promise.reject(error);
    }
  }
}

/** `queueMicrotask`, and `ask` (Lynx's `__InvokeUIMethod`), in whose time it runs nothing. */
export function webMicrotasks<T extends Ask>(ask: T): { readonly queueMicrotask: (run: () => void) => void; readonly ask: T } {
  let asking = 0;
  let waiting: (() => void)[] = [];

  const start = (run: () => void): void => {
    void Promise.resolve().then(() => {
      if (asking > 0) {
        waiting.push(run);
        return;
      }
      try {
        run();
      } finally {
        oneIsDone();
      }
    });
  };

  const queue = (run: () => void): void => {
    queued++;
    start(run);
  };

  const asked = (...given: never[]): unknown => {
    asking++;
    try {
      return ask(...given);
    } finally {
      asking--;
      if (asking === 0 && waiting.length > 0) {
        const all = waiting;
        waiting = [];
        // Each in a job of its own, so one that throws stops no other.
        all.forEach(start);
      }
    }
  };

  return { queueMicrotask: queue, ask: asked as T };
}
