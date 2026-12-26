/**
 * The events that reach `document` and `window`. An element's event comes to them last, when it bubbles: a press beside an
 * open menu, which closes it.
 */
import { EventTarget, type AddEventListenerOptions, type EventListenerOrObject } from '../web-platform/events';

/** An element's event, on its way out of the page (`lynx/tree/native-events.ts`). */
export interface LeavingEvent {
  readonly type: string;
  readonly propagationStopped: boolean;
  readonly immediatePropagationStopped: boolean;
}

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

  /** An element's event has come this far, or was stopped on the way. */
  reach(event: LeavingEvent): void {
    if (!event.immediatePropagationStopped) {
      this.tell(event, () => event.immediatePropagationStopped, event.propagationStopped);
    }
  }
}

/** Where the window's events go. `window` itself is the global object, which is no `EventTarget` here (`window.ts`). */
export const windowEvents = new OutsideTarget();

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
