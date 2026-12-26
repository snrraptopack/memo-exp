/**
 * Shared types for `@auwla/events`.
 *
 * Modifiers wrap a downstream `next` handler and return the handler installed for
 * that stage. Using a bivariant handler type for `next` lets both generic
 * built-in modifiers (`debounce`, `log`) and plain user-written modifiers
 * `(next: (e: Event) => void) => (e: Event) => void` compose cleanly under
 * `strictFunctionTypes` while keeping contextual typing on inline stages and
 * authored handlers.
 */

export type EventHandler<E extends Event = Event> = (event: E) => unknown;

/** Bivariant view of `EventHandler` for modifier `next` parameters. */
export type BivariantEventHandler<E extends Event = Event> = {
  bivariance(event: E): unknown;
}['bivariance'];

/**
 * Lifecycle and target context supplied to each modifier when a listener mounts.
 */
export interface ModifierContext {
  /** DOM event name, e.g. `'click'` or `'keydown'`. */
  readonly event: string;
  /** Owning DOM element when attached via `on()`; undefined for component `pipe()`. */
  readonly element?: EventTarget;
  /**
   * Register a disposer that runs when the owning element, branch, list row,
   * or component unmounts (used to cancel timers and remove temporary classes).
   */
  readonly onCleanup: (disposer: () => void) => void;
  /**
   * Detach the listener immediately without running downstream cleanups.
   * Used by `once()` so a pending downstream timer (such as `.once.debounce(300)`)
   * still finishes while no further DOM events are accepted.
   */
  readonly off: () => void;
}

/** One stage in a left-to-right modifier pipeline. */
export type EventModifier<E extends Event = Event> = (
  next: EventHandler<E>,
  context: ModifierContext,
) => EventHandler<E>;

/**
 * Any modifier accepted by `on()` / `pipe()`. Allows both event-specific
 * modifiers (`EventModifier<E>`) and general `Event` modifiers written by users
 * without generics, while keeping contextual typing on `$event`.
 */
export type ModifierInput<E extends Event = Event> =
  | EventModifier<E>
  | ((next: EventHandler<any>, context: ModifierContext) => EventHandler<E>);

/** A modifier that preserves whatever concrete `Event` subtype flows through it. */
export type GenericEventModifier = <E extends Event>(
  next: EventHandler<E>,
  context: ModifierContext,
) => EventHandler<E>;

/** Native DOM listener options plus `.outside` document-level routing. */
export interface ListenerOptions {
  readonly capture?: boolean;
  readonly passive?: boolean;
  readonly outside?: boolean;
}

/** Map a DOM event name to its platform event type, falling back to `Event`. */
export type EventFor<K extends string> =
  K extends keyof GlobalEventHandlersEventMap
    ? GlobalEventHandlersEventMap[K]
    : Event;

/** Concrete event type received by an element listener, narrowing `currentTarget`. */
export type ElementEvent<K extends string, T> =
  EventFor<K> & { readonly currentTarget: [T] extends [never] ? EventTarget : T };

/** Resolve an HTML or SVG tag name to its platform element type. */
export type TagElement<Tag extends string> =
  Tag extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[Tag]
  : Tag extends keyof SVGElementTagNameMap ? SVGElementTagNameMap[Tag]
  : EventTarget;

/** A millisecond duration, or a getter read on each event for reactive values. */
export type Duration = number | (() => number);

export interface DebounceOptions {
  /** Fire on the leading edge of a burst instead of only after silence. Default: `false`. */
  readonly leading?: boolean;
  /** Fire after `wait` ms of silence. Default: `true`. */
  readonly trailing?: boolean;
  /** Maximum time an invocation may be delayed under continuous events. */
  readonly maxWait?: number;
}

export interface ThrottleOptions {
  /** Fire immediately on the first event of a window. Default: `true`. */
  readonly leading?: boolean;
  /** Fire once more at the end of a window if suppressed events arrived. Default: `true`. */
  readonly trailing?: boolean;
}

export interface EmitOptions {
  readonly bubbles?: boolean;
  readonly cancelable?: boolean;
  readonly composed?: boolean;
}
