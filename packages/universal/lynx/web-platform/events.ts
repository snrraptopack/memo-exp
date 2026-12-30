/**
 * `Event` and `EventTarget`, for the objects that send events outside the element tree:
 * `AbortSignal`'s `abort` event (`abort.ts`), which Auwla's data and router listen for to stop
 * work that is no longer wanted. The native elements send their own events (`native-tree.ts`).
 *
 * These targets are not in a tree, so an event reaches only the target it is dispatched on:
 * there is no capturing or bubbling phase to pass through. One that code dispatches on an element does pass
 * through the tree (`tree/event-delivery.ts`), and has what is needed for that.
 *
 * https://dom.spec.whatwg.org/#interface-event
 * https://dom.spec.whatwg.org/#interface-eventtarget
 */

export interface EventInit {
  readonly bubbles?: boolean;
  readonly cancelable?: boolean;
  readonly composed?: boolean;
}

/** The phases of an event's dispatch. Without a tree an event is only ever at its target. */
const NONE = 0;
const AT_TARGET = 2;

export class Event {
  static readonly NONE = 0;
  static readonly CAPTURING_PHASE = 1;
  static readonly AT_TARGET = 2;
  static readonly BUBBLING_PHASE = 3;

  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly composed: boolean;
  /** When the event was made, in milliseconds since the page started (here: since 1970). */
  readonly timeStamp = Date.now();
  /** Only an event the platform itself sends is trusted. Every event made with `new` is not. */
  readonly isTrusted = false;

  /** @internal Set while the event is dispatched (`EventTarget.dispatchEvent`). */
  target: EventTarget | null = null;
  /** @internal */
  currentTarget: EventTarget | null = null;
  /** @internal */
  eventPhase = NONE;
  /** @internal Whether a listener called `stopPropagation`, or `stopImmediatePropagation`. */
  propagationStopped = false;
  /** @internal */
  immediatePropagationStopped = false;
  /** @internal The elements it passes, from its target up. None for a target outside the page's elements. */
  path: readonly object[] = [];

  private canceled = false;

  constructor(type: string, init: EventInit = {}) {
    if (arguments.length === 0) {
      throw new TypeError("auwla: Event needs a type, as in new Event('abort').");
    }

    this.type = String(type);
    this.bubbles = init.bubbles === true;
    this.cancelable = init.cancelable === true;
    this.composed = init.composed === true;
  }

  /** Whether a listener called `preventDefault` on a cancelable event. */
  get defaultPrevented(): boolean {
    return this.canceled;
  }

  /** Cancel the event's default action, when it is cancelable. */
  preventDefault(): void {
    if (this.cancelable) {
      this.canceled = true;
    }
  }

  /** Do not pass the event on to the element's ancestors. */
  stopPropagation(): void {
    this.propagationStopped = true;
  }

  /** Run none of the target's remaining listeners for this event. */
  stopImmediatePropagation(): void {
    this.propagationStopped = true;
    this.immediatePropagationStopped = true;
  }

  /** The targets the event passes through, while it is dispatched. */
  composedPath(): object[] {
    return this.currentTarget === null ? [] : this.path.length > 0 ? [...this.path] : [this.currentTarget];
  }

  /** @internal The event now reaches `node`, on its way through the elements around its target. */
  reach(node: object, phase: number): void {
    this.currentTarget = node as EventTarget;
    this.eventPhase = phase;
  }

  /** @internal The dispatch is over. The same event may be dispatched again. */
  finish(): void {
    this.currentTarget = null;
    this.eventPhase = NONE;
    this.propagationStopped = false;
    this.immediatePropagationStopped = false;
  }
}

/** A listener: a function, or an object with a `handleEvent` method. */
export type EventListenerOrObject =
  | ((event: Event) => unknown)
  | { handleEvent(event: Event): unknown };

export interface AddEventListenerOptions {
  /** Listen in the capturing phase. Kept apart from bubbling listeners, as in the DOM. */
  readonly capture?: boolean;
  /** Remove the listener after it has run once. */
  readonly once?: boolean;
  /** Accepted for code written for the DOM. Nothing here waits on a listener. */
  readonly passive?: boolean;
  /** Remove the listener when this signal aborts. */
  readonly signal?: { readonly aborted: boolean; addEventListener(type: 'abort', listener: () => void): void };
}

/** One registered listener. `removed` stops a listener taken away while its event is dispatched. */
interface Registration {
  readonly callback: EventListenerOrObject;
  readonly capture: boolean;
  readonly once: boolean;
  removed: boolean;
}

export class EventTarget {
  /** The listeners by event type, in the order they were added. */
  private readonly registrations = new Map<string, Registration[]>();

  /** What code knows this target as. For the window it is the global object (`window/outside-events.ts`). */
  protected get self(): EventTarget {
    return this;
  }

  addEventListener(
    type: string,
    callback: EventListenerOrObject | null,
    options: boolean | AddEventListenerOptions = {},
  ): void {
    if (callback === null) {
      return;
    }

    const settings = typeof options === 'boolean' ? { capture: options } : options;
    const capture = settings.capture === true;
    if (settings.signal?.aborted === true) {
      return;
    }

    const listeners = this.registrations.get(type) ?? [];
    // The same callback for the same phase is added once, as in the DOM.
    if (listeners.some((listener) => listener.callback === callback && listener.capture === capture)) {
      return;
    }

    listeners.push({ callback, capture, once: settings.once === true, removed: false });
    this.registrations.set(type, listeners);

    settings.signal?.addEventListener('abort', () => {
      this.removeEventListener(type, callback, { capture });
    });
  }

  removeEventListener(
    type: string,
    callback: EventListenerOrObject | null,
    options: boolean | { readonly capture?: boolean } = {},
  ): void {
    const capture = typeof options === 'boolean' ? options : options.capture === true;
    const listeners = this.registrations.get(type);
    const index = listeners?.findIndex((listener) => listener.callback === callback && listener.capture === capture) ?? -1;
    if (listeners === undefined || index === -1) {
      return;
    }

    listeners[index]!.removed = true;
    listeners.splice(index, 1);
  }

  /** Whether something listens for `type` on the way down to an element. */
  protected hasCapturing(type: string): boolean {
    return this.registrations.get(type)?.some(({ capture }) => capture) === true;
  }

  /**
   * Run this target's listeners for `event`, in the order they were added. Returns false when a
   * listener canceled the event (`preventDefault`). A listener that throws is reported, and the
   * others still run, as in a browser.
   */
  dispatchEvent(event: Event): boolean {
    if (!(event instanceof Event)) {
      throw new TypeError('auwla: dispatchEvent takes an Event.');
    }
    if (event.eventPhase !== NONE) {
      throw new DOMException('The event is already being dispatched.', 'InvalidStateError');
    }

    event.target = this.self;
    this.deliver(event);
    event.finish();
    return !event.defaultPrevented;
  }

  /** Take `event` to this target. One that stands in something else takes it past that too (`window/outside-events.ts`). */
  protected deliver(event: Event): void {
    event.reach(this.self, AT_TARGET);
    for (const capture of [true, false]) {
      if (!event.propagationStopped) {
        this.tell(event, () => event.immediatePropagationStopped, capture);
      }
    }
  }

  /**
   * Run the listeners for `event`, until one has `stopped` it: those that listen on the way down to an element
   * (`capture`), or those on the way up from it.
   */
  protected tell(event: { readonly type: string }, stopped: () => boolean, capture: boolean): void {
    // A listener added during the dispatch waits for the next event; one removed does not run.
    for (const listener of [...(this.registrations.get(event.type) ?? [])]) {
      if (listener.removed || listener.capture !== capture) {
        continue;
      }
      if (listener.once) {
        this.removeEventListener(event.type, listener.callback, { capture: listener.capture });
      }

      try {
        if (typeof listener.callback === 'function') {
          listener.callback.call(this.self, event as Event);
        } else {
          listener.callback.handleEvent(event as Event);
        }
      } catch (error) {
        reportError(error);
      }

      if (stopped()) {
        break;
      }
    }
  }
}

/**
 * Report a listener's error without stopping the dispatch: thrown later, on its own, so it reaches
 * the host's error report as an uncaught error does in a browser.
 */
function reportError(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}
