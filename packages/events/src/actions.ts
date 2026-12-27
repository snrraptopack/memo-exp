/**
 * Side-effecting action modifiers: `log`, `emit`, and `flag`.
 *
 * Each provides a direct form for static arguments and JS/TS callers, plus a
 * `*Lazy` form used by the JSX+ compiler when modifier arguments read reactive
 * state or `$event` so values are always fresh at event time.
 */
import type { EmitOptions, EventHandler, EventModifier, GenericEventModifier, ModifierContext } from './types';

/**
 * Always log via `console.log` in both development and production (DX-53).
 * With no arguments, logs the event itself.
 */
export function log(...args: readonly unknown[]): GenericEventModifier {
  return <E = Event>(next: EventHandler<E>): EventHandler<E> => {
    return (event: E): unknown => {
      if (args.length === 0) {
        console.log(event);
      } else {
        console.log(...args);
      }
      return next(event);
    };
  };
}

/** Compiler-targeted `log` whose arguments evaluate on every accepted event. */
export function logLazy<E extends Event = Event>(
  read: (event: E) => readonly unknown[],
): EventModifier<E> {
  return (next) => {
    return (event: E): unknown => {
      const values = read(event);
      if (values.length === 0) {
        console.log(event);
      } else {
        console.log(...values);
      }
      return next(event);
    };
  };
}

function dispatchCustom(
  context: ModifierContext,
  event: Event,
  name: string,
  detail: unknown,
  options?: EmitOptions,
): void {
  const target = context.element ?? event.currentTarget;
  if (target === null || target === undefined || typeof target.dispatchEvent !== 'function') {
    return;
  }

  const custom = new CustomEvent(name, {
    bubbles: options?.bubbles ?? true,
    cancelable: options?.cancelable ?? true,
    composed: options?.composed ?? false,
    detail,
  });
  target.dispatchEvent(custom);
}

/** Dispatch a bubbling, cancelable `CustomEvent` from the owning element. */
export function emit(
  name: string,
  detail?: unknown,
  options?: EmitOptions,
): GenericEventModifier {
  return <E = Event>(next: EventHandler<E>, context: ModifierContext): EventHandler<E> => {
    return (event: E): unknown => {
      dispatchCustom(context, event as unknown as Event, name, detail, options);
      return next(event);
    };
  };
}

/** Compiler-targeted `emit` whose arguments evaluate on every accepted event. */
export function emitLazy<E extends Event = Event>(
  read: (event: E) => readonly [name: string, detail?: unknown, options?: EmitOptions],
): EventModifier<E> {
  return (next, context) => {
    return (event: E): unknown => {
      const [name, detail, options] = read(event);
      dispatchCustom(context, event, name, detail, options);
      return next(event);
    };
  };
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null
    && (typeof value === 'object' || typeof value === 'function')
    && typeof (value as { then?: unknown }).then === 'function'
  );
}

function createFlag<E extends Event>(
  read: (event: E) => readonly [className: string, duration?: number],
  next: EventHandler<E>,
  context: ModifierContext,
): EventHandler<E> {
  const counts = new Map<string, number>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let disposed = false;

  const targetOf = (event?: Event): Element | null => {
    const candidate = context.element ?? event?.currentTarget;
    if (typeof Element !== 'undefined' && candidate instanceof Element) {
      return candidate;
    }
    return null;
  };

  context.onCleanup(() => {
    disposed = true;
    for (const id of timers) {
      clearTimeout(id);
    }
    timers.clear();

    const element = targetOf();
    if (element !== null) {
      for (const name of counts.keys()) {
        element.classList.remove(name);
      }
    }
    counts.clear();
  });

  return (event: E): unknown => {
    if (disposed) return;

    const [className, duration] = read(event);
    const element = targetOf(event);

    if (element === null || className === '') {
      return next(event);
    }

    // Reference-count each class name so overlapping async calls do not remove
    // the class until every active call and minimum duration has finished.
    const nextCount = (counts.get(className) ?? 0) + 1;
    counts.set(className, nextCount);
    element.classList.add(className);

    let released = false;
    const release = (): void => {
      if (released || disposed) return;
      released = true;
      const remaining = (counts.get(className) ?? 1) - 1;
      if (remaining <= 0) {
        counts.delete(className);
        element.classList.remove(className);
      } else {
        counts.set(className, remaining);
      }
    };

    const scheduleRelease = (): void => {
      if (duration !== undefined && duration > 0) {
        const id = setTimeout(() => {
          timers.delete(id);
          release();
        }, duration);
        timers.add(id);
      } else {
        release();
      }
    };

    let result: unknown;
    try {
      result = next(event);
    } catch (error) {
      scheduleRelease();
      throw error;
    }

    if (isPromiseLike(result)) {
      result.then(scheduleRelease, scheduleRelease);
    } else {
      scheduleRelease();
    }

    return result;
  };
}

/**
 * Add `className` to the owning element while the handler (or its returned
 * Promise) runs, or for at least `duration` ms after completion.
 */
export function flag(className: string, duration?: number): GenericEventModifier {
  return <E = Event>(next: EventHandler<E>, context: ModifierContext): EventHandler<E> => {
    return createFlag(() => [className, duration], next as EventHandler<Event>, context) as EventHandler<E>;
  };
}

/** Compiler-targeted `flag` whose class name / duration evaluate on every event. */
export function flagLazy<E extends Event = Event>(
  read: (event: E) => readonly [className: string, duration?: number],
): EventModifier<E> {
  return (next, context) => createFlag(read, next, context);
}
