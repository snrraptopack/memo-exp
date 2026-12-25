/**
 * `setPointerCapture`: an element has the rest of a touch for itself, and what it is in does not scroll meanwhile.
 *
 * A row that is swiped to the side takes the pointer for itself. The list around it would go on listening to the
 * finger, which never moves quite straight, and a list that scrolls a little closes the row again.
 */
import { letPageScroll } from '../layout/page-scroll';
import { ancestorsOf } from './ancestors';
import { isPhone } from '../platform';
import { bind, hearHeld } from './event-delivery';
import { holdMouse, releaseMouse, type MouseHolder } from './mouse';
import type { NativeNode } from './native-tree';
import { noteCapture } from './touch-notes';

/** The touch each element has for itself, and the scroll views that stand still meanwhile. */
const captures = new WeakMap<NativeNode, { readonly pointerId: number; readonly scrollers: readonly NativeNode[]; readonly mouse: MouseHolder }>();

export function capture(node: NativeNode, pointerId: number): void {
  if (captures.has(node)) {
    return;
  }
  const scrollers = ancestorsOf(node).filter(({ isScrollable }) => isScrollable);
  const mouse: MouseHolder = {
    moved: (event) => hearHeld(node, ['pointermove', 'mousemove'], event),
    left: (event) => hearHeld(node, ['pointerup', 'mouseup'], event),
  };
  captures.set(node, { pointerId, scrollers, mouse });
  if (!isPhone()) {
    holdMouse(mouse);
  }
  noteCapture(scrollers.length);
  for (const { element } of scrollers) {
    __SetAttribute(element!, 'enable-scroll', false);
  }
  letPageScroll(false);
  // It ends with the touch, whether the app listens for that or not.
  for (const event of ['pointerup', 'pointercancel']) {
    if (!node.events.has(event)) {
      bind(node, event);
    }
  }
}

export function releaseCapture(node: NativeNode): void {
  const held = captures.get(node);
  if (held === undefined) {
    return;
  }
  captures.delete(node);
  releaseMouse(held.mouse);
  held.scrollers.forEach(letScroll);
  letPageScroll(true);
}

export function hasCapture(node: NativeNode, pointerId: number): boolean {
  return captures.get(node)?.pointerId === pointerId;
}

/** Let a scroll view scroll again, unless the app itself has said that it is not to. */
function letScroll(scroller: NativeNode): void {
  if (scroller.element === undefined) {
    return;
  }
  __SetAttribute(scroller.element, 'enable-scroll', true);
  for (const name of ['scrollenabled', 'scrollEnabled', 'enable-scroll']) {
    if (scroller.hasAttribute(name)) {
      scroller.applyAttribute(name);
    }
  }
}
