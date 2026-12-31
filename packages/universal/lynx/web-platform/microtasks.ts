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
 * https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#microtask-queuing
 */

type Ask = (...given: never[]) => unknown;

/** `queueMicrotask`, and `ask` (Lynx's `__InvokeUIMethod`), in whose time it runs nothing. */
export function webMicrotasks<T extends Ask>(ask: T): { readonly queueMicrotask: (run: () => void) => void; readonly ask: T } {
  let asking = 0;
  let waiting: (() => void)[] = [];

  const queue = (run: () => void): void => {
    void Promise.resolve().then(() => {
      if (asking > 0) {
        waiting.push(run);
      } else {
        run();
      }
    });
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
        all.forEach(queue);
      }
    }
  };

  return { queueMicrotask: queue, ask: asked as T };
}
