/**
 * Children that are out of sight are not searched for what the mouse is over.
 *
 * Lynx's desktop looks for that several times at each turn of the wheel, and again at each move of the mouse. It goes into
 * every element whose content may stand out past its edge, as that of an HTML element may, wherever the element is. A chat
 * with 120 messages has 4,200 elements, and each turn of the wheel took 35 ms. The next frame waits until all the turns so
 * far have had their answer: the chat stood still for two seconds, and then it was at its end.
 *
 * Lynx passes over an element that cannot be touched, with all that is in it (`user-interaction-enabled`). So a box with many
 * children, one below the other, says that of those that are far from what is seen, and takes it back before the reader
 * comes to them. Only the mouse and the finger ask for it, and they are never on something that is out of sight. So neither
 * the app nor its reader can tell.
 *
 * A child is left out only while it is one of such a box, and in line with the others. One that goes to another box is not
 * (`NativeNode.detach`), nor one that comes to stick to an edge or to stand apart: it may be seen from anywhere.
 *
 * A phone has nothing to gain by it: it looks once, as the finger comes down.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { whenStill } from '../pages/still';
import { afterDrawing } from '../tree/after-drawing';
import { pageChanged } from '../tree/flush';
import { placeNow, type Place } from '../tree/measure';
import { offMoves, onMoves } from '../tree/moves';
import type { NativeNode } from '../tree/native-tree';
import { OUT } from './flow';
import { scrollerOf, seenIn, type Seen } from './seen';

/** From this many children on, a box says which of them are out of sight. */
export const MANY_TO_SEARCH = 24;

/**
 * How far from what is seen a child can still be touched, in heights of what is seen. They are worked out again when one that
 * cannot comes nearer than `TOO_NEAR`, or one that can is farther than `TOO_FAR`: every third of a window, and not in each frame.
 */
const NEAR = 0.5;
const TOO_NEAR = 0.2;
const TOO_FAR = 0.9;

/** Of how many children it is asked, before they are left out, whether they are out of sight as those around them say. */
const ASKED = 32;

/** How many may be seen where, by those around them, they are not, such as one that is dragged along as the list scrolls. */
const STRAYS = 2;

/** The boxes on the page that have many children. */
const boxes = new Set<OutOfSight>();

/** Which children of `box` are out of sight. */
export class OutOfSight {
  /** The first and the last child that can be touched, and whether there are some that cannot, before them and after. */
  private first: NativeNode | undefined;
  private last: NativeNode | undefined;
  private hasBefore = false;
  private hasAfter = false;
  /** How many children there were as that was worked out, and whether they may be others now. */
  private count = 0;
  private isChanged = false;
  /** Whether the children turned out to stand in no order, as in a wall of pictures of all heights. */
  private isMixed = false;

  constructor(private readonly box: NativeNode) {}

  /** The box is on the page, and has `count` children by now. They, or their order, may be others than before. */
  follow(count: number): void {
    this.isChanged = true;
    if (Math.abs(count - this.count) >= MANY_TO_SEARCH) {
      this.first = undefined;
      this.isMixed = false;
      this.count = count;
    }
    if (boxes.size === 0) {
      onMoves(lookSoon);
    }
    boxes.add(this);
  }

  /** The box is back on the page as it was. */
  comeBack(): void {
    this.follow(this.count);
  }

  /** The box leaves the page. What was said of its children stays, and holds again when it is back. */
  rest(): void {
    if (boxes.delete(this) && boxes.size === 0) {
      offMoves(lookSoon);
    }
  }

  /** The box has few children now, or they stand another way: all of them can be touched. */
  end(): void {
    this.rest();
    this.letAllIn();
  }

  look(): void {
    const { box } = this;
    if (this.isChanged) {
      this.isChanged = false;
      this.lookThrough();
    }
    const seen = this.isMixed ? undefined : seenIn(scrollerOf(box));
    if (seen === undefined || this.isRight(seen) || placeOf(box) === undefined) {
      return;
    }
    const children = box.childNodes.filter(isInLine);
    const { top, bottom } = around(seen, NEAR);
    const start = firstWhere(children, (place) => place.top + place.height > top);
    const end = firstWhere(children, (place) => place.top >= bottom);
    if (start === undefined || end === undefined || children.length === 0) {
      return;
    }
    // Where the whole box is out of sight, the one that is nearest is in the place of the others.
    const from = Math.min(start, children.length - 1);
    const to = Math.max(end, from + 1);

    const far: NativeNode[] = [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i]!;
      if (i >= from && i < to) {
        letIn(child);
      } else if (child.leftOut === undefined || child.leftOut !== child.outerElement) {
        far.push(child);
      }
    }
    const each = Math.ceil(far.length / ASKED);
    const strays = far.filter((child, index) => index % each === 0 && isIn(child, top, bottom));
    if (strays.length > STRAYS) {
      this.isMixed = true;
      this.letAllIn();
      return;
    }
    for (let i = 0; i < far.length; i += 1) {
      if (!strays.includes(far[i]!)) {
        leaveOut(far[i]!);
      }
    }
    this.first = children[from];
    this.last = children[to - 1];
    this.hasBefore = from > 0;
    this.hasAfter = to < children.length;
  }

  /**
   * The children, or their order, may be others now. One that was out of sight may be between those that are not, as in a list
   * that has another order, or may not stand in line any more.
   */
  private lookThrough(): void {
    const { box: { childNodes }, first, last } = this;
    const from = first === undefined ? -1 : childNodes.indexOf(first);
    const to = last === undefined ? -1 : childNodes.indexOf(last);
    const isKnown = from !== -1 && to >= from;
    this.hasBefore = false;
    this.hasAfter = false;
    let loose = 0;
    for (let i = 0; i < childNodes.length; i += 1) {
      const child = childNodes[i]!;
      const isBetween = isKnown && i >= from && i <= to;
      if (child.leftOut === undefined) {
        loose += !isBetween && isInLine(child) ? 1 : 0;
      } else if (isBetween || !isInLine(child)) {
        letIn(child);
      } else if (i < from) {
        this.hasBefore = true;
      } else {
        this.hasAfter = true;
      }
    }
    if (!isKnown || loose >= MANY_TO_SEARCH) {
      this.first = undefined;
    }
  }

  /** Whether those that can be touched are still the right ones. */
  private isRight(seen: Seen): boolean {
    const { first, last } = this;
    const above = first === undefined ? undefined : placeOf(first);
    const below = first === last ? above : placeOf(last!);
    if (above === undefined || below === undefined) {
      return false;
    }
    const near = around(seen, TOO_NEAR);
    const far = around(seen, TOO_FAR);
    return (!this.hasBefore || above.top <= near.top) && (!this.hasAfter || below.top + below.height >= near.bottom)
      && (first === last || (above.top + above.height >= far.top && below.top <= far.bottom));
  }

  private letAllIn(): void {
    const { childNodes } = this.box;
    for (let i = 0; i < childNodes.length; i += 1) {
      letIn(childNodes[i]!);
    }
  }
}

/** What is seen, and so many heights of it more, above and below. */
function around({ top, bottom }: Seen, heights: number): Seen {
  const more = (bottom - top) * heights;
  return { top: top - more, bottom: bottom + more };
}

/** Whether `child` has its place after the one before it. One that sticks to an edge, or stands apart, may be seen from anywhere. */
function isInLine({ stood, apart, sticky }: NativeNode): boolean {
  return stood !== undefined && stood.as > OUT && apart === undefined && sticky === undefined;
}

/** Where `child` is. Undefined for one that is not shown, or was not laid out yet. */
function placeOf(child: NativeNode): Place | undefined {
  const { outerElement } = child;
  const place = outerElement === undefined ? undefined : placeNow(outerElement);
  return place === undefined || place.height === 0 ? undefined : place;
}

function isIn(child: NativeNode, top: number, bottom: number): boolean {
  const place = placeOf(child);
  return place !== undefined && place.top < bottom && place.top + place.height > top;
}

/** How many beside one another may have no place, until `firstWhere` gives up. */
const UNPLACED = 16;

/** The index of the first child whose place `is` so, as that of all after it is too. Undefined when too many have no place. */
function firstWhere(children: readonly NativeNode[], is: (place: Place) => boolean): number | undefined {
  let low = 0;
  let high = children.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    let at = middle;
    let place = placeOf(children[at]!);
    while (place === undefined && at + 1 < high) {
      at += 1;
      if (at - middle > UNPLACED) {
        return undefined;
      }
      place = placeOf(children[at]!);
    }
    if (place === undefined || is(place)) {
      high = middle;
    } else {
      low = at + 1;
    }
  }
  return low;
}

/** Have Lynx pass over `child` as it looks for what the mouse is over. */
function leaveOut(child: NativeNode): void {
  letIn(child);
  const { outerElement } = child;
  if (outerElement !== undefined && !isDestroyed()) {
    child.leftOut = outerElement;
    tell(outerElement, false);
  }
}

/** And no more, if it did. It may have another Lynx element by now, which nothing was said of. */
export function letIn(child: NativeNode): void {
  const { leftOut } = child;
  if (leftOut !== undefined) {
    child.leftOut = undefined;
    if (!isDestroyed()) {
      tell(leftOut, true);
    }
  }
}

function tell(element: NonNullable<NativeNode['leftOut']>, canBeTouched: boolean): void {
  __SetAttribute(element, 'user-interaction-enabled', canBeTouched);
  pageChanged();
}

/** Before the next frame is drawn, once a page that moves is there. */
function lookSoon(): void {
  afterDrawing(lookSoon, () => whenStill(lookAtAll));
}

function lookAtAll(): void {
  for (const box of [...boxes]) {
    if (isDestroyed()) {
      return;
    }
    box.look();
  }
}
