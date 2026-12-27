/**
 * Side-effecting action modifiers: `log`, `emit`, and `flag`.
 *
 * Each provides a direct form for static arguments and JS/TS callers, plus a
 * `*Lazy` form used by the JSX+ compiler when modifier arguments read reactive
 * state or `$event` so values are always fresh at event time.
 */
import { liveModifier, type Live } from './chain';
import type { EmitOptions, EventHandler, EventModifier, GenericEventModifier, ModifierContext } from './types';

/**
 * Always log via `console.log` in both development and production (DX-53).
 * With no arguments, logs the event itself.
 */
export function log(...args: readonly unknown[]): GenericEventModifier {
  return liveModifier(() => args, createLog);
}

/** Compiler-targeted `log` whose arguments evaluate on every accepted event. */
export function logLazy<E extends Event = Event>(
  read: (event: E) => readonly unknown[],
): EventModifier<E> {
  return liveModifier(read, createLog);
}

function createLog(
  live: Live<(event: any) => readonly unknown[]>,
  next: EventHandler<unknown>,
): EventHandler<unknown> {
  return (event) => {
    const values = live.args(event);
    if (values.length === 0) {
      console.log(event);
    } else {
      console.log(...values);
    }
    return next(event);
  };
}

type EmitArgs = readonly [name: string, detail?: unknown, options?: EmitOptions];

/** Dispatch a bubbling, cancelable `CustomEvent` from the owning element. */
export function emit(
  name: string,
  detail?: unknown,
  options?: EmitOptions,
): GenericEventModifier {
  return liveModifier((): EmitArgs => [name, detail, options], createEmit);
}

/** Compiler-targeted `emit` whose arguments evaluate on every accepted event. */
export function emitLazy<E extends Event = Event>(
  read: (event: E) => EmitArgs,
): EventModifier<E> {
  return liveModifier(read, createEmit);
}

function createEmit(
  live: Live<(event: any) => EmitArgs>,
  next: EventHandler<unknown>,
  context: ModifierContext,
): EventHandler<unknown> {
  return (event) => {
    const [name, detail, options] = live.args(event);
    dispatchCustom(context, event as Event, name, detail, options);
    return next(event);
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

type FlagArgs = readonly [className: string, duration?: number];

/**
 * Add `className` to the owning element while the handler (or its returned
 * Promise) runs, and for `duration` ms after it completes. Several classes can
 * be given at once, separated by spaces.
 */
export function flag(className: string, duration?: number): GenericEventModifier {
  return liveModifier((): FlagArgs => [className, duration], createFlag);
}

/** Compiler-targeted `flag` whose class name / duration evaluate on every event. */
export function flagLazy<E extends Event = Event>(
  read: (event: E) => FlagArgs,
): EventModifier<E> {
  return liveModifier(read, createFlag);
}

function createFlag(
  live: Live<(event: any) => FlagArgs>,
  next: EventHandler<unknown>,
  context: ModifierContext,
): EventHandler<unknown> {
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
      element.classList.remove(...counts.keys());
    }
    counts.clear();
  });

  return (event) => {
    if (disposed) return;

    const [className, duration] = live.args(event);
    const element = targetOf(event as Event);
    const names = new Set(className.split(/\s+/).filter((name) => name !== ''));

    if (element === null || names.size === 0) {
      return next(event);
    }

    // Reference-count each class name so overlapping async calls do not remove
    // the class until every active call and minimum duration has finished.
    for (const name of names) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    element.classList.add(...names);

    const release = (): void => {
      if (disposed) return;
      for (const name of names) {
        const remaining = (counts.get(name) ?? 1) - 1;
        if (remaining <= 0) {
          counts.delete(name);
          element.classList.remove(name);
        } else {
          counts.set(name, remaining);
        }
      }
    };

    const scheduleRelease = (): void => {
      if (disposed) return;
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

    if (!isPromiseLike(result)) {
      scheduleRelease();
      return result;
    }

    // The promise handed on still rejects when the handler's does. Watching the handler's promise
    // and returning that one would count as handling its error, and nothing would report it.
    return result.then(
      (value) => {
        scheduleRelease();
        return value;
      },
      (error: unknown) => {
        scheduleRelease();
        throw error;
      },
    );
  };
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null
    && (typeof value === 'object' || typeof value === 'function')
    && typeof (value as { then?: unknown }).then === 'function'
  );
}
