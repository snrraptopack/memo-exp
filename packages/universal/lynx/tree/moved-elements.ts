/**
 * Elements that go from one place on the page to another, such as a card that is put in another column.
 *
 * **Lynx loses some of them.** An element taken out of a box is still that box's to Lynx until a flush comes to the box, and
 * two things go wrong until then (`Element::PrepareAndGenerateChildrenActions` in Lynx 4.3, which has a repair for a part of
 * it that is off):
 *
 * - A flush goes from the top of the page to its end. A box that had nothing in it the last time is given only what no other
 *   box still has. So what comes into a new box from a place further down is passed over: it is in the tree, and nothing of
 *   it is drawn. Put in once again after the flush, it is, with a second flush right after the first.
 * - A flush never comes to a box that is off the page. What is taken out of one stays its own for good, and is drawn in the
 *   wrong place or not at all wherever it goes. So such a box is on the page for one flush more, in a box that is hidden.
 *
 * Nothing is drawn between these flushes (`flush.ts`).
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { attachedPage } from './attached-page';

/** The box that still has an element to Lynx, though it was taken out. */
const heldBy = new WeakMap<ElementRef, ElementRef>();

/** What was taken out since the last flush. */
let taken: ElementRef[] = [];

/** What was put in since, while another box still had it. */
let moved: { readonly parent: ElementRef; readonly element: ElementRef; readonly from: ElementRef }[] = [];

/** `element` was taken out of `parent`, and may be put in elsewhere. */
export function noteTaken(parent: ElementRef, element: ElementRef): void {
  taken.push(element);
  if (!heldBy.has(element)) {
    heldBy.set(element, parent);
  }
}

/** Put `element` into `parent`, before `behind` or at the end. */
export function putIn(parent: ElementRef, element: ElementRef, behind: ElementRef | undefined): void {
  if (behind === undefined) {
    __AppendElement(parent, element);
  } else {
    __InsertElementBefore(parent, element, behind);
  }
  const from = heldBy.get(element);
  if (from === parent) {
    heldBy.delete(element);
  } else if (from !== undefined) {
    moved.push({ parent, element, from });
  }
}

/** What was brought back, and is to leave the page again: the innermost first. */
export interface BroughtBack {
  readonly parent: ElementRef;
  readonly element: ElementRef;
}

/** Bring back the boxes off the page that still have something which was put in elsewhere. Right before a flush. */
export function bringBackHolders(): readonly BroughtBack[] {
  const page = attachedPage()?.element;
  if (moved.length === 0 || page === undefined) {
    return [];
  }
  const away = new Set([...new Set(moved.map(({ from }) => from))].map(outermost).filter((top) => top !== page));
  if (away.size === 0) {
    return [];
  }
  const hidden = __CreateView(__GetElementUniqueID(page));
  __SetInlineStyles(hidden, 'display: none;');
  away.forEach((top) => __AppendElement(hidden, top));
  __AppendElement(page, hidden);
  return [...[...away].map((element) => ({ parent: hidden, element })), { parent: page, element: hidden }];
}

/** Put in once more what went from one box to another, right after a flush. Whether there was any, so that another flush is due. */
export function putInAgain(): boolean {
  const page = attachedPage()?.element;
  forgetTaken(page);
  const again = moved;
  moved = [];
  let isDue = false;
  for (const { parent, element } of again) {
    heldBy.delete(element);
    // It may have gone on to somewhere else since. And a box that is off the page gets it as it comes to the page.
    if (__GetParent(element) !== parent || outermost(parent) !== page) {
      continue;
    }
    const behind = __NextElement(element) as ElementRef | null | undefined;
    __RemoveElement(parent, element);
    if (behind === undefined || behind === null) {
      __AppendElement(parent, element);
    } else {
      __InsertElementBefore(parent, element, behind);
    }
    isDue = true;
  }
  return isDue;
}

/** The boxes on the page have let go now of what was taken out of them. */
function forgetTaken(page: ElementRef | undefined): void {
  if (taken.length === 0) {
    return;
  }
  const known = new Map<ElementRef, boolean>();
  for (const element of taken) {
    const box = heldBy.get(element);
    if (box === undefined) {
      continue;
    }
    let hasLetGo = known.get(box);
    if (hasLetGo === undefined) {
      hasLetGo = outermost(box) === page;
      known.set(box, hasLetGo);
    }
    if (hasLetGo) {
      heldBy.delete(element);
    }
  }
  taken = [];
}

/** What `element` is in, as far out as it goes: the page, if it is on it. */
function outermost(element: ElementRef): ElementRef {
  let top = element;
  for (let around = __GetParent(top) as ElementRef | null | undefined; around !== null && around !== undefined; around = __GetParent(top) as ElementRef | null | undefined) {
    top = around;
  }
  return top;
}
