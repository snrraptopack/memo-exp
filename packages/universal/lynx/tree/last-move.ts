/**
 * The move a finger makes last, right before it is lifted.
 *
 * A browser tells of it always: an element hears of a move to the place where the finger goes up, and then that it is
 * up. Lynx tells of a move when it finds the time, and leaves out those that the lift has overtaken. After a quick swipe
 * on Android the app had last heard of the finger a third of the way along, and what it moved sprang back.
 *
 * The lift itself has the right place. So where that is another one than the app last heard of, the move there is told
 * first (`event-delivery.ts`).
 */
import type { ElementEvent } from '@lynx-js/type-element-api';
import { fingerOf, touchOf } from './native-events';

/** What tells of a finger that moves. */
export const MOVES: readonly string[] = ['pointermove', 'touchmove'];

/** Whether `type` is one of those. An element that listens for one hears of the lift too. */
export function isMove(type: string): boolean {
  return MOVES.includes(type);
}

/** What tells of a finger's place while it is down. */
const PLACES = new Set(['pointerdown', 'touchstart', ...MOVES]);

interface Place {
  readonly x: number | undefined;
  readonly y: number | undefined;
  readonly at: number;
}

/** Where the app last heard that each finger was, of those that are down. */
const lastPlaces = new Map<number, Place>();

/** Whether Lynx says that a finger was lifted. One whose touch was taken away (`touchcancel`) made no last move. */
export function isLift(event: ElementEvent): boolean {
  return event.type === 'touchend';
}

/** The app hears of `type`, one of its own events, by `event` of Lynx's. */
export function notePlace(type: string, event: ElementEvent): void {
  if (PLACES.has(type) && !isLift(event)) {
    lastPlaces.set(fingerOf(touchOf(event)), placeIn(event));
  }
}

/**
 * When the move to where the finger was lifted is to have happened, or `undefined` if the app has heard of the finger
 * there. It gives a time once for each lift: several elements hear of one.
 */
export function untoldMove(lift: ElementEvent): number | undefined {
  const finger = fingerOf(touchOf(lift));
  const last = lastPlaces.get(finger);
  lastPlaces.delete(finger);
  const { x, y, at } = placeIn(lift);
  if (last === undefined || x === undefined || y === undefined || (last.x === x && last.y === y)) {
    return undefined;
  }
  // Between the two. An app that asks how fast the finger was divides by the time from one event to the next.
  return Math.max(at - 1, (last.at + at) / 2);
}

function placeIn(event: ElementEvent): Place {
  const { clientX, clientY } = touchOf(event);
  return { x: clientX, y: clientY, at: typeof event.timestamp === 'number' ? event.timestamp : Date.now() };
}
