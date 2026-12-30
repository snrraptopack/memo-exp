/**
 * Putting what the app changed on the screen.
 *
 * Auwla changes the element tree as it runs, and Lynx shows the changes when the page flushes them.
 * **A flush must never come in the middle of an update**: Lynx also runs the promise callbacks that
 * are waiting, and one of them may start another update inside the unfinished one. A request that
 * failed while a page was being swapped did just that, and left the screen empty. So the page
 * flushes only from the outside: after an event's handlers, after a batch of writes, before one of
 * an element's own methods. All of them come here (`flushPage`).
 *
 * **Nor may one of an element's own methods be called there**, such as a text field's `setValue`:
 * Lynx may answer with an event before the call returns, whose handlers would run inside the
 * update. Those calls wait for the flush too (`afterFlush`).
 *
 * **What changes the page need not flush it.** A handler of the app's is followed by a flush. A timer, the answer to a
 * `fetch` or a promise is not, and a browser shows what those change with the next frame. So each change says that there
 * is one (`pageChanged`), and what no flush has shown by the next frame is shown then. What `requestAnimationFrame` changes
 * is for the frame about to be drawn, and is flushed at once (`web-platform/frames.ts`).
 *
 * Three things need two flushes. One is a color or a font that an element has come by (`styles/inherited.ts`), and one an
 * element that goes from one box to another (`moved-elements.ts`). The last is a view that leaves: it must have its
 * children's removal shown first, or Lynx destroys it with children it still knows. So an emptied view stays, unseen, until
 * the flush that takes its children, and leaves right after it (`removeOnceEmptied`). Nothing is drawn in between, but Lynx
 * does lay the page out, and on Android it does not do so again when the view leaves: an emptied page as tall as the screen
 * left the next one half of it. So the view is hidden (`display: none`) as it is emptied, and takes no room from the first
 * flush on.
 */
import { flushElementTree, isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { afterDrawing } from './after-drawing';
import { forgetLate, tellLate } from './late-layouts';
import { bringBackHolders, putInAgain } from './moved-elements';
import { mayHaveMoved } from './moves';
import { endRenewal, forgetRenewals, markForRenewal } from '../styles/inherited';
import { HIDDEN, showOwnStyle } from '../styles/show-style';
import { mediaMayDiffer } from '../styles/style-notes';
import { afterEachFrame } from '../web-platform/frames';

/** Whether the app is on the page. Lynx shows what is built before that by itself, all at once. */
let isMounted = false;
/** Whether something was changed that no flush has shown. */
let hasChanges = false;
/** Whether a frame is to show it, so that many changes ask for one. */
let isAwaited = false;

/** The app is on the page, and from now on its changes show by themselves. Or it is there no more. */
export function pageMounted(isThere = true): void {
  isMounted = isThere;
  // Lynx has made no copy yet of what the page was built with.
  forgetRenewals();
  forgetLate();
  afterEachFrame(isThere ? showWhatChanged : () => {});
}

/** Something on the page is another now: it shows with the next flush, and by the next frame at the latest. */
export function pageChanged(): void {
  hasChanges = true;
  if (isMounted && !isAwaited) {
    isAwaited = true;
    afterDrawing(showChanges, showChanges);
  }
}

function showChanges(): void {
  isAwaited = false;
  showWhatChanged();
}

/** Flush if something changed since the last time. As `flushPage`, only from outside an update. */
export function showWhatChanged(): void {
  if (hasChanges && !isDestroyed()) {
    flushPage();
  }
}

/**
 * Make `change`, and show it in the frame that Lynx is making right now. Only for a listener that is Auwla's own, of an
 * event that Lynx sends by itself, and for a change of styles that takes nothing off the page or puts it elsewhere.
 *
 * Where something else is still to be shown, nothing is done, for a view may leave with that, and this is no time for it
 * (`after-drawing.ts`). So who calls this makes the change again before the next frame if it was not made here.
 */
export function showInThisFrame(change: () => void): void {
  if (hasChanges || flushing || !isMounted || isDestroyed() || emptied.length > 0) {
    return;
  }
  change();
  if (hasChanges) {
    hasChanges = false;
    flushTree();
  }
}

/** A view whose children have left, and which leaves its own parent next. */
interface EmptiedView {
  readonly parent: ElementRef;
  readonly element: ElementRef;
}

/** The emptied views, in the order they were removed: one inside another comes first. */
let emptied: EmptiedView[] = [];

/**
 * Hide `element`, and take it out of `parent` once a flush has shown that its children are gone. If
 * it is put back somewhere, its own inline styles must be set again (`NativeNode.insertBefore`).
 */
export function removeOnceEmptied(parent: ElementRef, element: ElementRef): void {
  showOwnStyle(element, HIDDEN);
  emptied.push({ parent, element });
}

/** Take `element` out of `parent`: at once, or as above if it has shown children until now. */
export function takeOut(parent: ElementRef, element: ElementRef, wasShown: boolean): void {
  if (wasShown) {
    removeOnceEmptied(parent, element);
  } else {
    __RemoveElement(parent, element);
  }
}

/**
 * Put `next` in `parent` where `previous` stands, which leaves. `wasShown` says whether that has shown children until now,
 * which go into `next`. Lynx takes over the changes from the top of the page to its end, and gives a new element only what
 * the old one has let go of (`moved-elements.ts`): so `next` stands behind it until it is out.
 */
export function replaceIn(parent: ElementRef, next: ElementRef, previous: ElementRef, wasShown: boolean): void {
  const behind = wasShown ? __NextElement(previous) as ElementRef | null | undefined : previous;
  if (behind === undefined || behind === null) {
    __AppendElement(parent, next);
  } else {
    __InsertElementBefore(parent, next, behind);
  }
  takeOut(parent, previous, wasShown);
}

/**
 * Take `element` out now if it was waiting, as the app is putting it back somewhere. Its children
 * go back with it, so there is nothing to wait for.
 */
export function removeNow(element: ElementRef): void {
  if (emptied.length === 0) {
    return;
  }
  const waiting = emptied.find((view) => view.element === element);
  if (waiting !== undefined) {
    emptied = emptied.filter((view) => view !== waiting);
    __RemoveElement(waiting.parent, waiting.element);
  }
}

/** Whether a view waiting to leave is still inside `element`. */
export function holdsEmptiedView(element: ElementRef): boolean {
  return emptied.some((view) => view.parent === element);
}

/** What must be told to Lynx with the next flush, and not before. */
let preparations: (() => void)[] = [];

/** What lays out the elements that something changed in (`flow.ts`), while there are any. */
let layOut: (() => void) | undefined;

/** Run `call` as the next flush begins, when the update that asks for it is over. */
export function beforeFlush(call: () => void): void {
  preparations.push(call);
  pageChanged();
}

/**
 * The same for what lays the elements out. It comes before all others that wait for the flush: a new element gets its classes and
 * its styles there (`NativeNode.bare`), and the others go by those.
 */
export function layOutBeforeFlush(call: () => void): void {
  layOut = call;
  pageChanged();
}

/** Do what waits for the next flush. The page does so once itself as it mounts, for Lynx's first layout. */
export function prepareFlush(): void {
  if (layOut === undefined && preparations.length === 0) {
    return;
  }
  mediaMayDiffer();
  // One may lead to another: a line that became a box is news for what it stands in.
  while (layOut !== undefined || preparations.length > 0) {
    if (layOut !== undefined) {
      const call = layOut;
      layOut = undefined;
      call();
      continue;
    }
    const prepare = preparations;
    preparations = [];
    for (const call of prepare) {
      call();
    }
  }
}

/** The calls waiting for the next flush, in order. */
let waitingCalls: (() => void)[] = [];

/** Run `call` once the changes being made now are on the screen, outside the update making them. */
export function afterFlush(call: () => void): void {
  waitingCalls.push(call);
  pageChanged();
}

/**
 * Run `call` after the next flush that something else asks for. For what Lynx refused as the element is not on the page
 * yet: it is no change to show, and asking for a flush would go on for as long as the element stays away.
 */
export function afterAnyFlush(call: () => void): void {
  waitingCalls.push(call);
}

/** Whether Lynx is taking over the page's changes right now. */
let flushing = false;

/**
 * Whether it is. Android tells some things in the middle of it: a text field that is taken off the page, or moved to
 * another place in it, loses the focus right then. What the page changes there would go into Lynx's half-done update,
 * which it does not survive, so such an event waits (`NativeNode.bind`).
 */
export function isFlushing(): boolean {
  return flushing;
}

/** What is to change now that Lynx has laid the page out, in the order the sizes were heard. */
let changesAfterLayout: (() => void)[] = [];

/**
 * Run `change`, which goes by a size Lynx has just told of (`layoutchange`), before the next frame is drawn.
 *
 * **Such an event must never change the page where it is heard**, and right after the flush that brought it is too soon
 * as well (`afterFlush`). Android tells of a size in the middle of placing the boxes of a layout, one after the other.
 * Laid out again from there, the boxes that only move are left at the places of the layout before: Lynx itself has the
 * new ones, and never tells Android. A shop's grid made room for its new pictures, and what stands under the grid was
 * drawn over them. A list of chats had wide gaps and narrow ones. It stayed so until something else moved them.
 */
export function afterLayout(change: () => void): void {
  changesAfterLayout.push(change);
  afterDrawing(showChangesAfterLayout, showChangesAfterLayout);
}

/** Once for all the sizes that one layout told of. */
function showChangesAfterLayout(): void {
  const changes = changesAfterLayout;
  changesAfterLayout = [];
  if (isDestroyed()) {
    return;
  }
  for (const change of changes) {
    change();
  }
  showWhatChanged();
}

function flushTree(): void {
  const within = flushing;
  flushing = true;
  try {
    flushElementTree();
    tellLate();
  } finally {
    flushing = within;
  }
  mayHaveMoved();
}

/** Whether a flush was asked for in the middle of another. */
let isAskedAgain = false;

/**
 * Show every change so far. Only from outside an update (above).
 *
 * In the middle of a flush, it comes right after that one. A promise callback that Lynx runs there asks for it, when it
 * wrote something. Flushed inside the other, what it changed was laid out, and then the other went on with what it had from
 * before: an element stood where it was until something else changed.
 */
export function flushPage(): void {
  if (flushing) {
    isAskedAgain = true;
    return;
  }
  prepareFlush();
  emptied.push(...bringBackHolders());

  // Before the flush and not after it: Lynx runs waiting promise callbacks in it, and what one changes is still to be shown.
  hasChanges = false;
  markForRenewal();
  flushTree();

  const isRenewed = endRenewal();
  const isPutAgain = !isDestroyed() && putInAgain();
  if ((isRenewed || isPutAgain) && emptied.length === 0 && !isDestroyed()) {
    flushTree();
  }
  while (emptied.length > 0 && !isDestroyed()) {
    // One that holds another waits for the next round, when that one's removal has been shown.
    const heldParents = new Set<ElementRef>();
    for (let i = 0; i < emptied.length; i++) {
      heldParents.add(emptied[i]!.parent);
    }
    const nextEmptied: EmptiedView[] = [];
    for (let i = 0; i < emptied.length; i++) {
      const view = emptied[i]!;
      if (heldParents.has(view.element)) {
        nextEmptied.push(view);
      } else {
        __RemoveElement(view.parent, view.element);
      }
    }
    emptied = nextEmptied;
    flushTree();
  }

  // Taken off the list first: a call may lead to another flush, which must not repeat them.
  const calls = waitingCalls;
  waitingCalls = [];
  for (const call of calls) {
    if (!isDestroyed()) {
      call();
    }
  }
  if (isAskedAgain) {
    isAskedAgain = false;
    showWhatChanged();
  }
}
