/**
 * The events that reach `document` and `window`, which are around all elements. As in a browser, an element's event comes
 * by them first, for those that listen there with `{ capture: true }`, and once more at the end, when it bubbles: a press
 * beside an open menu, which closes it.
 */
import { EventTarget, type AddEventListenerOptions, type Event, type EventListenerOrObject } from '../web-platform/events';

/** An element's event, on its way through the page (`lynx/tree/native-events.ts`), or one that code made. */
export interface PassingEvent {
  readonly type: string;
  readonly propagationStopped: boolean;
  readonly immediatePropagationStopped: boolean;
  /** It is at `node` now. */
  reach(node: object, phase: number): void;
}

/** The ways an event passes, numbered as the DOM numbers its phases. */
const DOWN = 1;
const UP = 3;

/** Hears of each type of event that something listens for out here. */
let heardOutside: (type: string) => void = () => {};
const outsideTypes = new Set<string>();

/** What `document` and `window` have in common. */
export class OutsideTarget extends EventTarget {
  override addEventListener(type: string, listener: EventListenerOrObject | null, options?: boolean | AddEventListenerOptions): void {
    super.addEventListener(type, listener, options);
    if (!outsideTypes.has(type)) {
      outsideTypes.add(type);
      heardOutside(type);
    }
  }

  /** Whether something here is to hear of `type` before the elements do. */
  isFirstToHear(type: string): boolean {
    return this.hasCapturing(type);
  }

  /** An event passes, down to an element or up from it, unless it was stopped before. */
  pass(event: PassingEvent, phase: typeof DOWN | typeof UP): void {
    if (!event.propagationStopped) {
      event.reach(this.self, phase);
      this.tell(event, () => event.immediatePropagationStopped, phase === DOWN);
    }
  }
}

/** Where the window's events go. `window` itself is the global object, which is no `EventTarget` here (`window.ts`). */
class WindowEvents extends OutsideTarget {
  protected override get self(): EventTarget {
    return globalThis as unknown as EventTarget;
  }
}

export const windowEvents = new WindowEvents();

/** What `document` is: all elements stand in it, and it stands in the window. */
export class DocumentEvents extends OutsideTarget {
  protected override deliver(event: Event): void {
    windowEvents.pass(event, DOWN);
    if (!event.propagationStopped) {
      super.deliver(event);
    }
    if (event.bubbles) {
      windowEvents.pass(event, UP);
    }
  }

  /** An element's event sets out: the window and `document` hear of it before any element. */
  passDown(event: PassingEvent): void {
    windowEvents.pass(event, DOWN);
    this.pass(event, DOWN);
  }

  /** It has come up through all elements. */
  passUp(event: PassingEvent): void {
    this.pass(event, UP);
    windowEvents.pass(event, UP);
  }
}

/**
 * Have `call` told each type of event that is listened for out here, now and later. The page then hears of a press that
 * no element wanted.
 */
export function hearOutside(call: (type: string) => void): void {
  heardOutside = call;
  outsideTypes.forEach(call);
}

/** Whether something out here listens for `type`. */
export function isHeardOutside(type: string): boolean {
  return outsideTypes.has(type);
}
