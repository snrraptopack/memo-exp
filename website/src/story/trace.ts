import { prefersCalm } from '../film/data';

export interface Trace {
  /** Lights the named lines of each step, one step after the other. `then` runs as the last step lights. */
  run(steps: string[][], then?: () => void): void;
  /** Lights these lines for a moment, and longer if it is called again before they go out. */
  touch(names: string[]): void;
  stop(): void;
}

const PACE = 320;
const HOLD = 1100;

/** Follows an action through the code beside a demo. `show` gets the names of the lines that are lit. */
export function createTrace(show: (names: string[]) => void): Trace {
  const timers = new Set<ReturnType<typeof setTimeout>>();

  function later(work: () => void, delay: number) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      work();
    }, delay);
    timers.add(timer);
  }

  function stop() {
    for (const timer of timers) {
      clearTimeout(timer);
    }
    timers.clear();
  }

  return {
    stop,
    touch(names) {
      stop();
      show(names);
      later(() => show([]), HOLD);
    },
    run(steps, then) {
      stop();
      for (const [index, names] of steps.entries()) {
        later(() => {
          show(names);
          if (index === steps.length - 1) {
            then?.();
          }
        }, index * PACE);
      }
      later(() => show([]), (steps.length - 1) * PACE + HOLD);
    },
  };
}

/** Counts from `from` to `to` in `seconds`, one value a frame. Returns a function that stops it. */
export function glide(from: number, to: number, seconds: number, each: (value: number) => void): () => void {
  if (prefersCalm()) {
    each(to);
    return () => {};
  }

  const start = performance.now();
  let request = requestAnimationFrame(function step(now) {
    const k = Math.min(1, Math.max(0, (now - start) / 1000 / seconds));
    each(from + (to - from) * k);
    if (k < 1) {
      request = requestAnimationFrame(step);
    }
  });
  return () => cancelAnimationFrame(request);
}
