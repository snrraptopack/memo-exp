/**
 * The desktop's mouse. Lynx tells of a finger by touches and of a mouse by events of its own (`mousedown`, `mousemove`,
 * `mouseup`), and an app hears both as the web's pointer events (`native-kind.ts`).
 *
 * All events of a touch come to the element it began on. Those of a mouse come to whatever is under it, so an element
 * that has it for itself, as a slider that is dragged has, hears of it from the page, where each of them ends up.
 */
import type { ElementEvent } from '@lynx-js/type-element-api';
import { nativePage } from './attached-page';
import { listen, unlisten } from './listeners';

/** Who has the mouse for itself. */
export interface MouseHolder {
  moved(event: ElementEvent): void;
  /** The button is up, and the mouse is everyone's again. */
  left(event: ElementEvent): void;
}

let holder: MouseHolder | undefined;
let letGo: () => void = () => {};

/** Whether an event of Lynx's is one of a mouse. */
export function isMouseEvent(event: ElementEvent): boolean {
  return String(event.type).startsWith('mouse');
}

/** Whether something has the mouse for itself, so that no element is to hear of it by itself. */
export function isMouseHeld(): boolean {
  return holder !== undefined;
}

/** Give all the mouse does from here on to `by`, until its button is up. */
export function holdMouse(by: MouseHolder): void {
  letGo();
  const { element } = nativePage();
  const left = (event: ElementEvent) => {
    by.left(event);
    releaseMouse(by);
  };
  // A button that came up outside the window was never told of: the mouse is back without it.
  const moved = (event: ElementEvent) => (event.buttons === 0 ? left(event) : by.moved(event));

  holder = by;
  listen(element, 'mousemove', moved);
  listen(element, 'mouseup', left);
  letGo = () => {
    unlisten(element, 'mousemove', moved);
    unlisten(element, 'mouseup', left);
    holder = undefined;
    letGo = () => {};
  };
}

/** The mouse is everyone's again, if it was `by`'s. */
export function releaseMouse(by: MouseHolder): void {
  if (holder === by) {
    letGo();
  }
}
