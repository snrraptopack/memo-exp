/**
 * The event a handler receives on a native host: Lynx's event, in the shape of the web's.
 *
 * On the web, `onClick` gives a `MouseEvent` and `onPointerDown` a `PointerEvent`. Lynx sends its
 * own events instead (a `tap`, a `touchstart`, on the desktop a `mousedown`), with the touch's position in `touches` and
 * `detail`. The native tree turns each into this event before the author's handlers see it
 * (`native-tree.ts`), so a handler written for the web reads the same fields:
 *
 * - `type`, `target`, `currentTarget`, `timeStamp`, `eventPhase`, `bubbles`, `cancelable`
 * - `preventDefault()`, `defaultPrevented`, `stopPropagation()`, `stopImmediatePropagation()`,
 *   `composedPath()`
 * - a pointer's position: `clientX`, `clientY`, `pageX`, `pageY`, `screenX`, `screenY`, `x`, `y`
 * - which pointer: `pointerId`, `pointerType` (`touch`, or `mouse` on the desktop), `isPrimary`, `button`, `buttons`
 * - the fingers, in an event such as `touchmove`: `touches`, `changedTouches`, `targetTouches`
 * - the keys held: `altKey`, `ctrlKey`, `metaKey`, `shiftKey` (false for a touch and a click: Lynx says it only of a mouse)
 *
 * `nativeEvent` is Lynx's own event, for anything it has that the web's does not.
 *
 * https://lynxjs.org/api/lynx-api/event/touch-event
 */
import type { ElementEvent } from '@lynx-js/type-element-api';
import { markHandle } from '@auwla/runtime/client';
import { Event } from '../web-platform/events';
import { isMouseEvent } from './mouse';

/** The phases of a dispatch, numbered as the DOM numbers them. */
export const CAPTURING_PHASE = 1;
export const AT_TARGET = 2;
export const BUBBLING_PHASE = 3;

/** One touch point, as Lynx reports it in `touches` and `changedTouches`. */
interface LynxTouch {
  readonly identifier?: number;
  readonly clientX?: number;
  readonly clientY?: number;
  readonly pageX?: number;
  readonly pageY?: number;
  readonly x?: number;
  readonly y?: number;
}

/** Where a finger or the mouse is, in the words of the web. */
interface PointerPlace {
  readonly identifier?: number | undefined;
  /** In the page, from its left and top edge as it stands on the screen. */
  readonly clientX?: number | undefined;
  readonly clientY?: number | undefined;
  /** In the window, with the phone's own bars. */
  readonly screenX?: number | undefined;
  readonly screenY?: number | undefined;
}

/** What the event needs of the nodes it passes: any object works as a target. */
export type EventTargetNode = object;

export class NativeEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable = true;
  readonly isTrusted = true;
  readonly timeStamp: number;
  /** For a click, how many clicks it was, as on the web: always one. Otherwise zero. */
  readonly detail: number;

  /** The element the event happened on. */
  readonly target: EventTargetNode;
  /** The element whose handler is running. The native tree moves it as the event bubbles. */
  currentTarget: EventTargetNode | null;
  eventPhase = AT_TARGET;

  readonly clientX: number;
  readonly clientY: number;
  readonly pageX: number;
  readonly pageY: number;
  readonly screenX: number;
  readonly screenY: number;
  readonly pointerId: number;
  readonly pointerType: 'touch' | 'mouse';
  readonly isPrimary = true;
  /** The button of the mouse that went down or up. The main one, zero, for a finger. */
  readonly button: number;
  /** Which buttons are held: the main one while a finger is down. */
  readonly buttons: number;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  /** The fingers that are down, for an event such as `touchmove`. Others have none, as code asks for them to tell the two. */
  declare readonly touches?: readonly WebTouch[];
  declare readonly changedTouches?: readonly WebTouch[];
  declare readonly targetTouches?: readonly WebTouch[];

  /** Lynx's own event, as it arrived. */
  readonly nativeEvent: ElementEvent;

  /** @internal The elements the event passes, from its target up: set by the native tree. */
  path: EventTargetNode[] = [];
  /** @internal Read by the native tree as it passes the event on. */
  propagationStopped = false;
  /** @internal */
  immediatePropagationStopped = false;

  private canceled = false;

  constructor(type: string, nativeEvent: ElementEvent, target: EventTargetNode, options: { readonly bubbles: boolean }) {
    // The runtime looks into an app's data for changes. A browser's event shows it nothing, and this one has fields: after
    // each handler it went through those of every touch that was not yet cleared from the memory.
    markHandle(this);
    this.type = type;
    this.bubbles = options.bubbles;
    this.nativeEvent = nativeEvent;
    this.target = target;
    this.currentTarget = target;

    const timestamp = nativeEvent.timestamp;
    this.timeStamp = typeof timestamp === 'number' ? timestamp : Date.now();
    this.detail = type === 'click' ? 1 : 0;

    const point = touchOf(nativeEvent);
    this.clientX = point.clientX ?? 0;
    this.clientY = point.clientY ?? 0;
    this.screenX = point.screenX ?? this.clientX;
    this.screenY = point.screenY ?? this.clientY;
    // With what is scrolled away above it (`layout/page-scroll.ts`). A page never scrolls to the side.
    this.pageX = this.clientX;
    this.pageY = this.clientY + ((globalThis as { scrollY?: number }).scrollY ?? 0);
    this.pointerId = fingerOf(point);

    const isMouse = isMouseEvent(nativeEvent);
    this.pointerType = isMouse ? 'mouse' : 'touch';
    // A finger is down from `pointerdown` until `pointerup` or `pointercancel`, and a mouse moves without a button too.
    const fingerDown = type === 'pointerdown' || type === 'pointermove' ? 1 : 0;
    this.buttons = isMouse ? Number(nativeEvent.buttons ?? 0) : fingerDown;
    this.button = isMouse ? buttonOf(type, nativeEvent) : 0;
    this.altKey = nativeEvent.altKey === true;
    this.ctrlKey = nativeEvent.ctrlKey === true;
    this.metaKey = nativeEvent.metaKey === true;
    this.shiftKey = nativeEvent.shiftKey === true;
    if (type.startsWith('touch')) {
      Object.assign(this, touchesOf(nativeEvent, target, type === 'touchend' || type === 'touchcancel'));
    }
  }

  get x(): number {
    return this.clientX;
  }

  get y(): number {
    return this.clientY;
  }

  get defaultPrevented(): boolean {
    return this.canceled;
  }

  /**
   * Mark the event canceled. A native element has no default action for a handler to stop
   * (no link to follow, no form to send), so this only sets `defaultPrevented`.
   */
  preventDefault(): void {
    this.canceled = true;
  }

  /** Do not pass the event on to the element's ancestors. */
  stopPropagation(): void {
    this.propagationStopped = true;
  }

  /** Run none of the remaining handlers, on this element or its ancestors. */
  stopImmediatePropagation(): void {
    this.propagationStopped = true;
    this.immediatePropagationStopped = true;
  }

  /** @internal The event now reaches `node` on its way up from the target. */
  reach(node: EventTargetNode, phase: number): void {
    this.currentTarget = node;
    this.eventPhase = phase;
  }

  /** @internal The dispatch is over: as on the web, `currentTarget` is null afterwards. */
  finish(): void {
    this.currentTarget = null;
    this.eventPhase = 0;
  }

  /** The elements the event passes, from its target up. */
  composedPath(): EventTargetNode[] {
    return [...this.path];
  }
}

/** The highest number a phone gives a finger, of those that are down at once. */
const LAST_FINGER = 31;

/**
 * The number of the finger `touch` is about, the same from its press to its lift. An app that follows a finger compares it.
 *
 * Lynx has such numbers only for a page that asks for several fingers. For one finger it gives a place in its own memory,
 * which may be another one for each event. On Android it was, and no swipe that compared the numbers followed the finger.
 */
export function fingerOf(touch: PointerPlace): number {
  const { identifier } = touch;
  return identifier !== undefined && identifier >= 0 && identifier <= LAST_FINGER ? identifier : 1;
}

/** Which button of the mouse an event is about: none of them (-1) for a pointer that only moves, as on the web. */
function buttonOf(type: string, { button }: ElementEvent): number {
  return /^pointer(?:move|enter|leave)$/.test(type) ? -1 : Number(button ?? 0);
}

/**
 * The touch an event is about: the one that changed (the finger lifted, for a `touchend`), else
 * the first one down, else the position in `detail`, which a `tap` carries. An event of a mouse has it itself.
 *
 * `clientX` and `clientY` are in the page, as in a browser and as the boxes of the elements are. For Lynx those are
 * `pageX` and `pageY`, whatever is scrolled. Its own `clientY` counts from the top of the phone's window, with the status
 * bar: a picture painted at `clientY` less the canvas's `top` was painted a finger's breadth too low.
 */
export function touchOf(event: ElementEvent): PointerPlace {
  if (isMouseEvent(event)) {
    return event as PointerPlace;
  }
  const changed = event.changedTouches as readonly LynxTouch[] | undefined;
  const touches = event.touches as readonly LynxTouch[] | undefined;
  return placeOf(changed?.[0] ?? touches?.[0] ?? (event.detail as LynxTouch | undefined) ?? {});
}

function placeOf(touch: LynxTouch): PointerPlace {
  return {
    identifier: touch.identifier,
    clientX: touch.pageX ?? touch.clientX ?? touch.x,
    clientY: touch.pageY ?? touch.clientY ?? touch.y,
    screenX: touch.clientX,
    screenY: touch.clientY,
  };
}

/** One finger, as a `TouchEvent` has it. */
interface WebTouch {
  readonly identifier: number;
  readonly target: EventTargetNode;
  readonly clientX: number;
  readonly clientY: number;
  readonly pageX: number;
  readonly pageY: number;
  readonly screenX: number;
  readonly screenY: number;
}

/** The three lists of a `TouchEvent`. A finger that `isUp` is only in the list of what changed. */
function touchesOf(event: ElementEvent, target: EventTargetNode, isUp: boolean): Pick<NativeEvent, 'touches' | 'changedTouches' | 'targetTouches'> {
  const scrolled = (globalThis as { scrollY?: number }).scrollY ?? 0;
  const list = (name: 'touches' | 'changedTouches') => ((event[name] ?? []) as readonly LynxTouch[]).map((touch): WebTouch => {
    const place = placeOf(touch);
    const { clientX = 0, clientY = 0, screenX = clientX, screenY = clientY } = place;
    return { identifier: fingerOf(place), target, clientX, clientY, pageX: clientX, pageY: clientY + scrolled, screenX, screenY };
  });
  const changed = list('changedTouches');
  const down = list('touches').filter(({ identifier }) => !isUp || !changed.some((touch) => touch.identifier === identifier));
  // Lynx names only the fingers that are down in some of its events, and only those that changed in others.
  const touches = down.length > 0 || isUp ? down : changed;
  return { touches, changedTouches: changed.length > 0 ? changed : touches, targetTouches: touches };
}

// It has all of an `Event` itself, and is one to code that asks: `event instanceof Event`.
Object.setPrototypeOf(NativeEvent.prototype, Event.prototype);
