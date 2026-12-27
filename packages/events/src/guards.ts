/**
 * Guard and selector modifiers: `when`, `sel`, `closest`, `mod`, and `key`.
 */
import { liveModifier, type Live } from './chain';
import type { EventHandler, EventModifier, GenericEventModifier, ModifierContext } from './types';

/**
 * Programmatic guard modifier (equivalent to `.if(condition)` in `.auwla`). The JSX+ compiler also
 * emits it for `.if(...)` in a chain with runtime modifiers, with the inline modifiers around it.
 */
export function when<E extends Event = Event>(
  predicate: (event: E) => unknown,
): EventModifier<E> {
  return liveModifier(predicate, createWhen);
}

function createWhen(
  live: Live<(event: any) => unknown>,
  next: EventHandler<unknown>,
): EventHandler<unknown> {
  return (event) => {
    if (!live.args(event)) return;
    return next(event);
  };
}

function matchesTarget(event: Event, selector: string): boolean {
  const target = event.target;
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return false;
  }
  return target.matches(selector);
}

/** Pass only when `event.target` itself matches the CSS `selector`. */
export function sel(selector: string): GenericEventModifier {
  return liveModifier(() => selector, createSel);
}

/** Compiler-targeted `sel` whose selector expression evaluates at event time. */
export function selLazy<E extends Event = Event>(
  read: (event: E) => string,
): EventModifier<E> {
  return liveModifier(read, createSel);
}

function createSel(
  live: Live<(event: any) => string>,
  next: EventHandler<unknown>,
): EventHandler<unknown> {
  return (event) => {
    if (!matchesTarget(event as Event, live.args(event))) return;
    return next(event);
  };
}

function matchesClosest(event: Event, context: ModifierContext, selector: string): boolean {
  const target = event.target;
  if (typeof Element === 'undefined' || !(target instanceof Element)) {
    return false;
  }

  const matched = target.closest(selector);
  if (matched === null) {
    return false;
  }

  // Bound ancestor matching to the owning container so an ancestor outside the
  // element cannot falsely satisfy the selector.
  if (typeof Node !== 'undefined' && context.element instanceof Node) {
    return context.element.contains(matched);
  }

  return true;
}

/** Pass when `event.target` has an ancestor matching `selector` inside the owning element. */
export function closest(selector: string): GenericEventModifier {
  return liveModifier(() => selector, createClosest);
}

/** Compiler-targeted `closest` whose selector expression evaluates at event time. */
export function closestLazy<E extends Event = Event>(
  read: (event: E) => string,
): EventModifier<E> {
  return liveModifier(read, createClosest);
}

function createClosest(
  live: Live<(event: any) => string>,
  next: EventHandler<unknown>,
  context: ModifierContext,
): EventHandler<unknown> {
  return (event) => {
    if (!matchesClosest(event as Event, context, live.args(event))) return;
    return next(event);
  };
}

/** Detect Apple platforms (macOS / iOS) safely without crashing under SSR. */
export function isMac(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const platform = (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform
    || navigator.platform
    || navigator.userAgent
    || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** Require the platform primary shortcut key (`metaKey` on Apple, `ctrlKey` elsewhere). */
export function mod(): GenericEventModifier {
  return <E = Event>(next: EventHandler<E>): EventHandler<E> => {
    return (event: E): unknown => {
      const keyboardOrMouse = event as unknown as { metaKey?: boolean; ctrlKey?: boolean };
      const pressed = isMac() ? keyboardOrMouse.metaKey === true : keyboardOrMouse.ctrlKey === true;
      if (!pressed) return;
      return next(event);
    };
  };
}

/** Match `event.key` against one or more exact key values (e.g. `key('s')`, `key('ArrowUp', 'k')`). */
export function key(...keys: readonly string[]): GenericEventModifier {
  return liveModifier(() => keys, createKey);
}

/** Compiler-targeted `key` whose key list evaluates at event time. */
export function keyLazy<E extends Event = Event>(
  read: (event: E) => readonly string[],
): EventModifier<E> {
  return liveModifier(read, createKey);
}

function createKey(
  live: Live<(event: any) => readonly string[]>,
  next: EventHandler<unknown>,
): EventHandler<unknown> {
  return (event) => {
    const actual = (event as { key?: string }).key;
    if (actual === undefined || !live.args(event).includes(actual)) return;
    return next(event);
  };
}
