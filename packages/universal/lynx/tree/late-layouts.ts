/**
 * Telling of a layout that Lynx keeps to itself.
 *
 * The desktop tells of an element's size and place (`layoutchange`) only when it was listened to before it was first laid
 * out. A listener that comes later hears nothing, ever: a `ResizeObserver` on what is on the page already, or the box
 * around a menu that has just been opened. No attribute and no style changes that.
 *
 * So after each flush the page looks itself at those that Lynx has told nothing of, and tells their listeners as Lynx would,
 * when they have another place or size. The first word from Lynx ends it for an element. Phones tell late listeners as well.
 */
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { isPhone } from '../platform';
import { placeNow, type Place } from './measure';

type Listener = (event: ElementEvent) => void;

interface Late {
  readonly listeners: Set<Listener>;
  told: Place | undefined;
}

/** The elements listened to that Lynx has said nothing of. */
const late = new Map<ElementRef, Late>();

/** What Lynx is to call for `listener`, which hears of the layouts of `element`. */
export function hearLate(element: ElementRef, listener: Listener): Listener {
  if (isPhone()) {
    return listener;
  }
  const known = late.get(element);
  if (known === undefined) {
    late.set(element, { listeners: new Set([listener]), told: undefined });
  } else {
    known.listeners.add(listener);
  }
  return (event) => {
    late.delete(element);
    listener(event);
  };
}

/** It hears no more. */
export function leaveLate(element: ElementRef, listener: Listener): void {
  const known = late.get(element);
  known?.listeners.delete(listener);
  if (known?.listeners.size === 0) {
    late.delete(element);
  }
}

/** The page begins: nothing has been laid out before, so Lynx tells of all there is by now. */
export function forgetLate(): void {
  late.clear();
}

/** Lynx has laid out the page, and told whom it tells. */
export function tellLate(): void {
  for (const [element, known] of [...late]) {
    const place = placeNow(element);
    const { told } = known;
    if (place === undefined) {
      // It is on no page yet, so its first layout is still to come. Lynx tells of that and all after it.
      late.delete(element);
      continue;
    }
    if (told !== undefined && place.width === told.width && place.height === told.height && place.left === told.left && place.top === told.top) {
      continue;
    }
    known.told = place;
    for (const listener of [...known.listeners]) {
      listener({ type: 'layoutchange', detail: place } as unknown as ElementEvent);
    }
  }
}
