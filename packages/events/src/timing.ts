/**
 * Timing modifiers: `debounce`, `throttle`, `cooldown`, and `delay`.
 *
 * Every timer registered here belongs to its element's `ModifierContext` and is
 * cancelled automatically when that element, branch, list row, or component
 * unmounts. Durations accept a plain number or a getter `() => number` so
 * reactive wait times stay fresh without tearing down pending timers.
 */
import { liveModifier, type Live } from './chain';
import type {
  DebounceOptions,
  Duration,
  EventHandler,
  GenericEventModifier,
  ModifierContext,
  ThrottleOptions,
} from './types';

function readDuration(wait: Duration): number {
  const value = typeof wait === 'function' ? wait() : wait;
  return value > 0 ? value : 0;
}

/**
 * Hand a DOM event on after its dispatch ended. The browser has set `currentTarget` back to `null`
 * by then, so for this call it is the element the listener was written on, as its type says.
 */
function runLate<E>(next: EventHandler<E>, event: E, context: ModifierContext): void {
  const { element } = context;
  const native = event as { eventPhase?: number };
  // A component's payload is not an event, and one dispatched again right now has its own target.
  if (element === undefined || typeof event !== 'object' || event === null || native.eventPhase !== 0) {
    next(event);
    return;
  }

  Object.defineProperty(event, 'currentTarget', { configurable: true, value: element });
  try {
    next(event);
  } finally {
    // The event object is the browser's again: other listeners may hold it too.
    delete (event as { currentTarget?: unknown }).currentTarget;
  }
}

interface TimingArgs<Options> {
  readonly wait: Duration;
  readonly options: Options;
}

/**
 * Debounce an event stream. Defaults to trailing execution after `wait` ms of
 * quiet; supports optional `leading`, `trailing`, and `maxWait`.
 */
export function debounce(
  wait: Duration = 250,
  options: DebounceOptions = {},
): GenericEventModifier {
  return liveModifier({ wait, options }, createDebounce);
}

function createDebounce(
  live: Live<TimingArgs<DebounceOptions>>,
  next: EventHandler<unknown>,
  context: ModifierContext,
): EventHandler<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingEvent: unknown;
  let hasPending = false;
  let disposed = false;

  const clearTimers = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (maxTimer !== undefined) {
      clearTimeout(maxTimer);
      maxTimer = undefined;
    }
  };

  /** The quiet window, or the longest wait, is over. */
  const finish = (): void => {
    clearTimers();
    if (disposed || !hasPending) return;
    const event = pendingEvent;
    pendingEvent = undefined;
    hasPending = false;
    runLate(next, event, context);
  };

  context.onCleanup(() => {
    disposed = true;
    hasPending = false;
    pendingEvent = undefined;
    clearTimers();
  });

  return (event): void => {
    if (disposed) return;

    const { wait, options } = live.args;
    const leading = options.leading === true;
    const trailing = options.trailing !== false;
    const { maxWait } = options;
    const ms = readDuration(wait);
    const isFirstInBurst = timer === undefined;

    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(finish, ms);

    if (leading && isFirstInBurst) {
      // Run immediately on the leading edge; suppress trailing unless another
      // event arrives before the quiet window finishes.
      hasPending = false;
      pendingEvent = undefined;
      next(event);
      return;
    }

    if (!trailing) return;
    pendingEvent = event;
    hasPending = true;

    if (maxWait !== undefined && maxWait >= 0 && maxTimer === undefined) {
      maxTimer = setTimeout(finish, maxWait);
    }
  };
}

/**
 * Throttle an event stream so it fires at most once per `wait` ms window.
 * Defaults to `leading: true, trailing: true`.
 */
export function throttle(
  wait: Duration = 250,
  options: ThrottleOptions = {},
): GenericEventModifier {
  return liveModifier({ wait, options }, createThrottle);
}

function createThrottle(
  live: Live<TimingArgs<ThrottleOptions>>,
  next: EventHandler<unknown>,
  context: ModifierContext,
): EventHandler<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastInvoke = 0;
  let pendingEvent: unknown;
  let hasPending = false;
  let disposed = false;

  const clearTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  /** Run the last event of a window when the window ends. */
  const scheduleTrailing = (event: unknown, ms: number, leading: boolean): void => {
    pendingEvent = event;
    hasPending = true;
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (disposed || !hasPending) return;
      lastInvoke = leading ? Date.now() : 0;
      const queued = pendingEvent;
      pendingEvent = undefined;
      hasPending = false;
      runLate(next, queued, context);
    }, ms);
  };

  context.onCleanup(() => {
    disposed = true;
    hasPending = false;
    pendingEvent = undefined;
    clearTimer();
  });

  return (event): void => {
    if (disposed) return;

    const { wait, options } = live.args;
    const leading = options.leading !== false;
    const trailing = options.trailing !== false;
    const ms = readDuration(wait);
    const now = Date.now();

    if (lastInvoke === 0 && !leading) {
      lastInvoke = now;
      if (trailing) scheduleTrailing(event, ms, leading);
      return;
    }

    const elapsed = now - lastInvoke;
    const remaining = ms - elapsed;

    if (timer === undefined && (remaining <= 0 || remaining > ms)) {
      lastInvoke = now;
      hasPending = false;
      pendingEvent = undefined;
      next(event);
      return;
    }

    if (trailing) scheduleTrailing(event, remaining, leading);
  };
}

/**
 * Leading-edge cooldown: run immediately, then ignore every subsequent event
 * until `wait` ms have elapsed (no trailing invocation).
 */
export function cooldown(wait: Duration = 250): GenericEventModifier {
  return liveModifier(wait, createCooldown);
}

function createCooldown(
  live: Live<Duration>,
  next: EventHandler<unknown>,
  context: ModifierContext,
): EventHandler<unknown> {
  let locked = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  context.onCleanup(() => {
    disposed = true;
    locked = false;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  });

  return (event): unknown => {
    if (disposed || locked) return;

    const ms = readDuration(live.args);
    if (ms > 0) {
      locked = true;
      timer = setTimeout(() => {
        timer = undefined;
        locked = false;
      }, ms);
    }

    return next(event);
  };
}

/**
 * Delay every accepted event by `wait` ms. All pending timers are cancelled
 * when the owning element unmounts.
 */
export function delay(wait: Duration = 0): GenericEventModifier {
  return liveModifier(wait, createDelay);
}

function createDelay(
  live: Live<Duration>,
  next: EventHandler<unknown>,
  context: ModifierContext,
): EventHandler<unknown> {
  const active = new Set<ReturnType<typeof setTimeout>>();
  let disposed = false;

  context.onCleanup(() => {
    disposed = true;
    for (const id of active) {
      clearTimeout(id);
    }
    active.clear();
  });

  return (event): void => {
    if (disposed) return;

    const id = setTimeout(() => {
      active.delete(id);
      if (!disposed) runLate(next, event, context);
    }, readDuration(live.args));
    active.add(id);
  };
}
