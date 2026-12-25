/**
 * `position: sticky` on the desktop.
 *
 * On a phone it is Lynx's own. The desktop's Lynx has it too, but writes where the element is to go into a value nobody
 * has set, and with that the whole app stops (`BaseView::CheckStickyOnParentScrollAndReset`, in Lynxtron 0.0.34). So the
 * build writes `position: var(--aw-sticky, relative)`: a phone's page sets the variable (`pageVariables`), and on the
 * desktop this file keeps the element stuck as the page scrolls.
 *
 * For the page scroller, while an element is actively stuck between its natural spot and the bottom of its parent, it
 * switches to `position: fixed` with an in-flow native spacer holding its box. That lets Lynx composite the bar at the
 * exact viewport offset with zero scroll-event lag or jitter. Nested scroll views (where `position: fixed` would escape
 * to the window) fall back to `translateY`. So does an element in a layer, a box with an `opacity` or a `transform`:
 * Lynx hangs it in there, and so moves it by all that is scrolled. A filter bar went off the page as that faded.
 *
 * **Where everything is, is asked anew for each frame that scrolls**, and never remembered: Lynx answers at once, and right,
 * also in the middle of a scroll. What was measured before was wrong as soon as a page got its content, and a header left
 * the window until the scroller was still again.
 *
 * A bar that is in its place from the start, as a page's header, is pinned before anything scrolls. Pinned only by the
 * first scroll, it went up with the page for a moment, and came back.
 *
 * It keeps to the `top` its style gives, and stays within its parent, as on the web. `bottom` is not followed.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { afterDrawing } from '../tree/after-drawing';
import { LAYER_LINGERS } from './fixed';
import { afterFlush, beforeFlush, flushPage, showInThisFrame } from '../tree/flush';
import { listen, unlisten } from '../tree/listeners';
import { placeNow, type Place } from '../tree/measure';
import { isPhone } from '../platform';

/** Whether this Lynx has a `position: sticky` that works. */
export function hasSticky(): boolean {
  return isPhone();
}

/** What the page's own element says for all in it. */
export function pageVariables(): string {
  // The second: a phone makes a bold itself (`weightByAxis` in `src/css/css-companions.ts`).
  // The third: a box stays the one layer it may become (`steadyLayers`, there too).
  return hasSticky() ? '--aw-sticky: sticky; --aw-bold: normal; --aw-steady: translateX(0px);' : '';
}

/** How the element is positioned on desktop: in normal flow (with optional `translateY`) or pinned `fixed`. */
export type StickyState =
  | { readonly kind: 'flow'; readonly by: number }
  | {
      readonly kind: 'fixed';
      readonly top: number;
      readonly left: number;
      readonly width: number;
      readonly height: number;
    };

/** How long after an element begins to stick to look once more, in milliseconds: the page may still get its first layout. */
const SETTLED = 120;

/** How far two lengths may be apart and count as the same, in pixels. */
const SAME = 0.5;

/** All that sticks now. */
const active = new Set<Sticky>();

/** Look anew where all that sticks belongs, after the page's size changed (`page.ts`). */
export function recheckSticky(): void {
  for (const sticky of active) {
    sticky.recheck();
  }
}

/** When some box last became a layer, or stopped being one. */
let layersChangedAt = -Infinity;

/** Some box became a layer or stopped being one, by its classes (`flow.ts`). What is pinned in one is let go, in the same flush. */
export function layersChanged(): void {
  if (active.size === 0) {
    return;
  }
  layersChangedAt = Date.now();
  // Once all boxes know what they are.
  beforeFlush(() => active.forEach((sticky) => sticky.unpinInLayer()));
}

/** Something that scrolls, with all that sticks in it: they are told of each frame together, and shown in one flush. */
class Scroller {
  readonly stuck = new Set<Sticky>();

  constructor(private readonly element: ElementRef) {
    listen(element, 'scroll', this.heard, {});
  }

  close(): void {
    unlisten(this.element, 'scroll', this.heard);
  }

  private readonly heard = (): void => {
    // What is not pinned yet is moved along right now. A frame later, a bar that a fast scroll takes past its place would
    // be out of the window for that frame.
    showInThisFrame(this.moveAlong);
    // Pinning it can not be now: Lynx is moving what is in the scroller, and going from `static` to `fixed` takes an element out of it.
    // Lynxtron then went on with one that was gone, and closed (0xC0000005).
    afterDrawing(this, this.follow);
  };

  private readonly moveAlong = (): void => {
    const { view } = this;
    if (view !== undefined) {
      this.stuck.forEach((sticky) => sticky.moveAlong(view));
    }
  };

  /** Have all that sticks be where it should be, and show that. */
  readonly follow = (): void => {
    const view = this.view;
    if (view === undefined) {
      return;
    }
    let isMoved = false;
    for (const sticky of this.stuck) {
      isMoved = sticky.follow(view) || isMoved;
    }
    if (isMoved) {
      flushPage();
    }
  };

  /** Where in the window it is. What it scrolls is in the window as well, so how far that went is in its place. */
  get view(): Place | undefined {
    return placeNow(this.element);
  }
}

const scrollers = new Map<ElementRef, Scroller>();

/** What an element that sticks is asked for. All of it may change while it does. */
export interface StickyParts {
  /** The element. A box that turns out to hold only words becomes another one (`flow.ts`). */
  readonly element: () => ElementRef | undefined;
  /** The box that it stays in. Undefined for one right in what scrolls, which it never has to leave. */
  readonly parent: () => ElementRef | undefined;
  /** What holds its place in the page while it is pinned. */
  readonly spacer: () => ElementRef | undefined;
  /** Whether it may be pinned to the window now: in the page's own scroller, and in no layer. */
  readonly canPin: () => boolean;
  /** Give the element the styles for this. */
  readonly apply: (state: StickyState) => void;
}

/** One element that sticks. */
export class Sticky {
  private readonly scroller: Scroller;
  private state: StickyState = { kind: 'flow', by: 0 };
  /** How wide its parent was as it was pinned: the element has a width of its own from then on. */
  private widthAround: number | undefined;
  private stopped = false;
  private lookingAt: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly parts: StickyParts, private readonly scrolledBy: ElementRef, public top: number) {
    active.add(this);
    let scroller = scrollers.get(scrolledBy);
    if (scroller === undefined) {
      scroller = new Scroller(scrolledBy);
      scrollers.set(scrolledBy, scroller);
    }
    this.scroller = scroller;
    scroller.stuck.add(this);
    afterFlush(this.look);
    this.lookIn(SETTLED);
  }

  /** It sticks no more. The scroller must forget it, or it would keep the element in memory after it left the page. */
  stop(): void {
    this.stopped = true;
    active.delete(this);
    clearTimeout(this.lookingAt);
    this.scroller.stuck.delete(this);
    if (this.scroller.stuck.size === 0) {
      this.scroller.close();
      scrollers.delete(this.scrolledBy);
    }
  }

  /** Be where it should be now, though nothing scrolled: the page was laid out anew, say. */
  readonly look = (): void => {
    if (this.stopped || isDestroyed()) {
      return;
    }
    const around = this.state.kind === 'fixed' ? this.placeAround() : undefined;
    if (around !== undefined && this.widthAround !== undefined && Math.abs(around.width - this.widthAround) >= SAME) {
      this.recheck();
      return;
    }
    const { view } = this.scroller;
    if (view !== undefined && this.follow(view)) {
      flushPage();
    }
  };

  private lookIn(milliseconds: number): void {
    clearTimeout(this.lookingAt);
    this.lookingAt = setTimeout(this.look, milliseconds);
  }

  /** Look again after what is around it changed its width: let go first, so that Lynx gives it the width it has now. */
  recheck(): void {
    if (this.stopped || isDestroyed()) {
      return;
    }
    if (this.state.kind === 'fixed') {
      this.state = { kind: 'flow', by: 0 };
      this.parts.apply(this.state);
      flushPage();
    }
    this.lookIn(0);
  }

  /** Stay in the same spot of the window without `position: fixed`, which counts for something else in a layer. */
  unpinInLayer(): void {
    if (this.stopped || this.state.kind !== 'fixed' || this.parts.canPin()) {
      return;
    }
    const { view } = this.scroller;
    const stand = view === undefined ? undefined : this.standIn(view);
    this.state = { kind: 'flow', by: stand === undefined ? 0 : withinRoom(stand) };
    this.parts.apply(this.state);
    // It is pinned again once the box is a layer no more, so that the next scroll finds it so.
    this.lookIn(LAYER_LINGERS + SETTLED);
  }

  private placeAround(): Place | undefined {
    const parent = this.parts.parent();
    return parent === undefined ? undefined : placeNow(parent);
  }

  /** Be where it should be. Returns whether that is another place than before, which is then to be shown. */
  follow(view: Place): boolean {
    const stand = this.stopped ? undefined : this.standIn(view);
    if (stand === undefined) {
      return false;
    }
    const { by, room, natural, height, around } = stand;
    // Pinned, it has the width that it has now. That is for one that fills what it is in, or as long as the page is scrolled.
    const isInPlace = by > 0 || (by === 0 && natural.width >= (around ?? view).width - SAME);
    let isPinned = isInPlace && by < room && natural.width > 0 && height > 0 && this.parts.canPin();
    const sinceLayers = Date.now() - layersChangedAt;
    if (isPinned && sinceLayers <= LAYER_LINGERS) {
      isPinned = false;
      this.lookIn(LAYER_LINGERS + SETTLED - sinceLayers);
    }
    const next: StickyState = isPinned
      ? { kind: 'fixed', top: view.top + this.top, left: natural.left, width: natural.width, height }
      : { kind: 'flow', by: withinRoom(stand) };
    if (sameState(this.state, next)) {
      return false;
    }
    this.state = next;
    this.widthAround = around?.width;
    this.parts.apply(next);
    return true;
  }

  /** Be where it should be, if moving it is enough for that. */
  moveAlong(view: Place): void {
    const stand = this.state.kind === 'fixed' ? undefined : this.standIn(view);
    if (stand !== undefined) {
      const next: StickyState = { kind: 'flow', by: withinRoom(stand) };
      if (!sameState(this.state, next)) {
        this.state = next;
        this.parts.apply(next);
      }
    }
  }

  /** Where it would be if it did not stick, by what Lynx says right now. */
  private standIn(view: Place): Stand | undefined {
    const element = this.parts.element();
    const own = element === undefined ? undefined : placeNow(element);
    // Pinned, its spacer is where it belongs. Otherwise Lynx leaves out how far it was moved.
    const spacer = this.state.kind === 'fixed' ? this.parts.spacer() : undefined;
    const natural = spacer === undefined ? own : placeNow(spacer);
    const isInBox = this.parts.parent() !== undefined;
    const around = isInBox ? this.placeAround() : undefined;
    if (own === undefined || natural === undefined || (isInBox && around === undefined)) {
      return undefined;
    }
    const by = view.top + this.top - natural.top;
    return {
      // At rest it may be a hair's breadth off.
      by: Math.abs(by) < SAME ? 0 : by,
      room: around === undefined ? Infinity : Math.max(0, around.top + around.height - natural.top - own.height),
      natural,
      height: own.height,
      around,
    };
  }
}

/** Where something that sticks is to be. */
interface Stand {
  /** How far down it goes from its natural spot to its `top`. Less than 0 while it is still below that. */
  readonly by: number;
  /** How far down it may go at most: to the end of its parent. */
  readonly room: number;
  /** Its natural spot. */
  readonly natural: Place;
  readonly height: number;
  /** The box that it stays in, if any. */
  readonly around: Place | undefined;
}

/** How far down it is from its natural spot, within its parent. */
function withinRoom({ by, room }: Stand): number {
  return Math.max(0, Math.min(by, room));
}

function sameState(a: StickyState, b: StickyState): boolean {
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'flow' && b.kind === 'flow') {
    return Math.abs(a.by - b.by) < 0.5;
  }
  if (a.kind === 'fixed' && b.kind === 'fixed') {
    return (
      Math.abs(a.top - b.top) < 0.5
      && Math.abs(a.left - b.left) < 0.5
      && Math.abs(a.width - b.width) < 0.5
      && Math.abs(a.height - b.height) < 0.5
    );
  }
  return false;
}
