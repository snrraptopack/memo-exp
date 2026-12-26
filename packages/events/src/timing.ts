/**
 * Timing modifiers: `debounce`, `throttle`, `cooldown`, and `delay`.
 *
 * Every timer registered here belongs to its element's `ModifierContext` and is
 * cancelled automatically when that element, branch, list row, or component
 * unmounts. Durations accept a plain number or a getter `() => number` so
 * reactive wait times stay fresh without tearing down pending timers.
 */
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
 * Debounce an event stream. Defaults to trailing execution after `wait` ms of
 * quiet; supports optional `leading`, `trailing`, and `maxWait`.
 */
export function debounce(
  wait: Duration = 250,
  options: DebounceOptions = {},
): GenericEventModifier {
  const leading = options.leading === true;
  const trailing = options.trailing !== false;
  const maxWait = options.maxWait;

  return <E = Event>(next: EventHandler<E>, context: ModifierContext): EventHandler<E> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let maxTimer: ReturnType<typeof setTimeout> | undefined;
    let pendingEvent: E | undefined;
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

    const flush = (): void => {
      clearTimers();
      if (disposed || !hasPending) return;
      const event = pendingEvent as E;
      pendingEvent = undefined;
      hasPending = false;
      next(event);
    };

    context.onCleanup(() => {
      disposed = true;
      hasPending = false;
      pendingEvent = undefined;
      clearTimers();
    });

    return (event: E): void => {
      if (disposed) return;

      const ms = readDuration(wait);
      const isFirstInBurst = timer === undefined;

      if (timer !== undefined) {
        clearTimeout(timer);
      }

      if (leading && isFirstInBurst) {
        // Run immediately on the leading edge; suppress trailing unless another
        // event arrives before the quiet window finishes.
        hasPending = false;
        pendingEvent = undefined;
        timer = setTimeout(() => {
          if (trailing && hasPending) {
            flush();
          } else {
            clearTimers();
          }
        }, ms);
        next(event);
        return;
      }

      if (trailing) {
        pendingEvent = event;
        hasPending = true;
      }

      timer = setTimeout(() => {
        if (trailing && hasPending) {
          flush();
        } else {
          clearTimers();
        }
      }, ms);

      if (maxWait !== undefined && maxWait >= 0 && maxTimer === undefined && trailing) {
        maxTimer = setTimeout(() => {
          flush();
        }, maxWait);
      }
    };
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
  const leading = options.leading !== false;
  const trailing = options.trailing !== false;

  return <E = Event>(next: EventHandler<E>, context: ModifierContext): EventHandler<E> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastInvoke = 0;
    let pendingEvent: E | undefined;
    let hasPending = false;
    let disposed = false;

    const clearTimer = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    context.onCleanup(() => {
      disposed = true;
      hasPending = false;
      pendingEvent = undefined;
      clearTimer();
    });

    return (event: E): void => {
      if (disposed) return;

      const ms = readDuration(wait);
      const now = Date.now();

      if (lastInvoke === 0 && !leading) {
        lastInvoke = now;
        if (trailing) {
          pendingEvent = event;
          hasPending = true;
          if (timer === undefined) {
            timer = setTimeout(() => {
              timer = undefined;
              if (disposed || !hasPending) return;
              lastInvoke = 0;
              const queued = pendingEvent as E;
              pendingEvent = undefined;
              hasPending = false;
              next(queued);
            }, ms);
          }
        }
        return;
      }

      const elapsed = now - lastInvoke;
      const remaining = ms - elapsed;

      if (timer === undefined && (remaining <= 0 || remaining > ms)) {
        clearTimer();
        lastInvoke = now;
        hasPending = false;
        pendingEvent = undefined;
        next(event);
        return;
      }

      if (trailing) {
        pendingEvent = event;
        hasPending = true;
        if (timer === undefined) {
          timer = setTimeout(() => {
            timer = undefined;
            if (disposed || !hasPending) return;
            lastInvoke = leading ? Date.now() : 0;
            const queued = pendingEvent as E;
            pendingEvent = undefined;
            hasPending = false;
            next(queued);
          }, remaining);
        }
      }
    };
  };
}

/**
 * Leading-edge cooldown: run immediately, then ignore every subsequent event
 * until `wait` ms have elapsed (no trailing invocation).
 */
export function cooldown(wait: Duration = 250): GenericEventModifier {
  return <E = Event>(next: EventHandler<E>, context: ModifierContext): EventHandler<E> => {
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

    return (event: E): unknown => {
      if (disposed || locked) return;

      const ms = readDuration(wait);
      if (ms > 0) {
        locked = true;
        timer = setTimeout(() => {
          timer = undefined;
          locked = false;
        }, ms);
      }

      return next(event);
    };
  };
}

/**
 * Delay every accepted event by `wait` ms. All pending timers are cancelled
 * when the owning element unmounts.
 */
export function delay(wait: Duration = 0): GenericEventModifier {
  return <E = Event>(next: EventHandler<E>, context: ModifierContext): EventHandler<E> => {
    const active = new Set<ReturnType<typeof setTimeout>>();
    let disposed = false;

    context.onCleanup(() => {
      disposed = true;
      for (const id of active) {
        clearTimeout(id);
      }
      active.clear();
    });

    return (event: E): void => {
      if (disposed) return;

      const ms = readDuration(wait);
      const id = setTimeout(() => {
        active.delete(id);
        if (!disposed) {
          next(event);
        }
      }, ms);
      active.add(id);
    };
  };
}
