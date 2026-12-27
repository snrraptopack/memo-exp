/**
 * `@auwla/events` — tree-shakeable event modifier runtime for Auwla.
 *
 * Basic modifiers (`.prevent`, `.stop`, `.self`, `.shift`, `.enter`, `.if`, ...)
 * compile inline in `@auwla/jsx-plus` with zero runtime imports. Stateful,
 * timing, and utility modifiers import only the individual helpers they use
 * from this package.
 */

export { on, pipe, compose } from './attach';
export { made } from './chain';
export { debounce, throttle, cooldown, delay } from './timing';
export { once } from './once';
export { log, logLazy, emit, emitLazy, flag, flagLazy } from './actions';
export { when, sel, selLazy, closest, closestLazy, mod, isMac, key, keyLazy } from './guards';

export type {
  BivariantEventHandler,
  DebounceOptions,
  Duration,
  ElementEvent,
  EmitOptions,
  EventFor,
  EventHandler,
  EventModifier,
  GenericEventModifier,
  ListenerOptions,
  ModifierContext,
  ModifierInput,
  TagElement,
  ThrottleOptions,
} from './types';
