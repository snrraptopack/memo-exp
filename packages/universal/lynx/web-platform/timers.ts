/**
 * The web's timers over Lynx's. Lynx has all four, but takes only what they are declared with: it
 * throws for `clearTimeout(undefined)`, which on the web does nothing, and so code everywhere
 * clears a timer without asking whether it set one.
 *
 * https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#timers
 */

type Handler = (...values: unknown[]) => void;
type SetTimer = (handler: () => void, delay: number) => number;
type ClearTimer = (timer: number) => void;

/** Lynx's own timers, under the web's names. */
export interface LynxTimers {
  readonly setTimeout: SetTimer;
  readonly setInterval: SetTimer;
  readonly clearTimeout: ClearTimer;
  readonly clearInterval: ClearTimer;
}

/** The web's timers, made of Lynx's. */
export function webTimers(lynx: LynxTimers) {
  /**
   * Without a delay the handler runs as soon as it can, and any further values go to it. A browser leaves out a part of
   * a millisecond. Lynx takes such a delay for none at all, and an app that waited before it tried again, as Auwla's
   * live data does without a network, tried again at once, for ever.
   */
  const setter = (set: SetTimer) => (handler: Handler, delay?: number, ...values: unknown[]): number => (
    set(() => handler(...values), Math.trunc(Number(delay)) || 0)
  );

  /** Anything but a timer's number names no timer, so there is nothing to clear. */
  const clearer = (clear: ClearTimer) => (timer?: unknown): void => {
    if (typeof timer === 'number') {
      clear(timer);
    }
  };

  return {
    setTimeout: setter(lynx.setTimeout),
    setInterval: setter(lynx.setInterval),
    clearTimeout: clearer(lynx.clearTimeout),
    clearInterval: clearer(lynx.clearInterval),
  };
}
