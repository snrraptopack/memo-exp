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
 * It keeps to the `top` its style gives, and stays within its parent, as on the web. `bottom` is not followed.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { afterDrawing } from '../tree/after-drawing';
import { LAYER_LINGERS } from './fixed';
import { afterFlush, beforeFlush, flushPage } from '../tree/flush';
import { listen, unlisten } from '../tree/listeners';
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

/** How long the scroller must be still, in milliseconds, before a quiet re-measure of where everything is. */
const STILL = 120;

/** Active desktop sticky instances, so window resizes can re-measure pinned boxes cleanly. */
const active = new Set<Sticky>();

/** Re-measure every active desktop sticky element after the page's size changes (`page.ts`). */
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

/** Where an element lies in what is scrolled, in pixels. */
interface Place {
  /** From the top of all that is scrolled to the element, where it would be if it did not stick. */
  readonly natural: number;
  /** How far down it may go at most: to the end of its parent. */
  readonly room: number;
  /** Top edge of the scroller in window coordinates. */
  readonly viewTop: number;
  /** Natural horizontal position and dimensions, used to pin cleanly without shifting layout. */
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

/** One element that sticks. */
export class Sticky {
  private place: Place | undefined;
  private scrolled = 0;
  /** Incremented on every `scroll` event so an async `measure()` taken mid-scroll is discarded instead of jumping. */
  private scrollSeq = 0;
  private measuring = false;
  private state: StickyState = { kind: 'flow', by: 0 };
  private stopped = false;
  /** The quiet look once the scroller is still. */
  private lastLook: ReturnType<typeof setTimeout> | undefined;

  constructor(
    // Asked for each time: a box that turns out to hold only words becomes another Lynx element (`flow.ts`).
    private readonly elementNow: () => ElementRef | undefined,
    private readonly parentNow: () => ElementRef | undefined,
    /** When pinned `fixed`, the in-flow spacer holds the element's natural position and width. */
    private readonly spacerNow: () => ElementRef | undefined,
    readonly scroller: ElementRef,
    /** Whether `position: fixed` pinning is valid now: in the top-level page scroller, and in no layer. */
    private readonly canPin: () => boolean,
    public top: number,
    private readonly apply: (state: StickyState) => void,
  ) {
    active.add(this);
    listen(scroller, 'scroll', this.scrolledTo, {});
    // Measure right after the first flush so `place` is ready before the first wheel tick, and once more after `STILL`.
    afterFlush(() => {
      if (!this.stopped && this.place === undefined && !this.measuring) {
        this.measure();
      }
    });
    this.lookLater();
  }

  /** It sticks no more. The scroller must forget it, or it would keep the element in memory after it left the page. */
  stop(): void {
    this.stopped = true;
    active.delete(this);
    clearTimeout(this.lastLook);
    unlisten(this.scroller, 'scroll', this.scrolledTo);
  }

  /** Re-measure after a window resize: release any fixed pin so Lynx lays out the new width and position first. */
  recheck(): void {
    if (this.stopped || isDestroyed()) {
      return;
    }
    this.place = undefined;
    if (this.state.kind === 'fixed') {
      this.state = { kind: 'flow', by: 0 };
      this.apply(this.state);
      flushPage();
    }
    clearTimeout(this.lastLook);
    this.lastLook = setTimeout(() => {
      if (!this.stopped) {
        this.measure();
      }
    }, 0);
  }

  private readonly scrolledTo = (event: ElementEvent): void => {
    const { scrollTop } = (event.detail ?? {}) as { readonly scrollTop?: unknown };
    if (this.stopped || typeof scrollTop !== 'number') {
      return;
    }
    this.scrolled = scrollTop;
    this.scrollSeq += 1;
    if (this.place === undefined && !this.measuring) {
      this.measure();
    }
    // Not now: Lynx is moving what is in the scroller, and going from `static` to `fixed` takes an element out of it.
    // Lynxtron then went on with one that was gone, and closed (0xC0000005).
    afterDrawing(this, this.follow);
    this.lookLater();
  };

  /** While it moves, what Lynx answers may span two frames. Take a clean look once the scroller is still. */
  private lookLater(): void {
    clearTimeout(this.lastLook);
    this.lastLook = setTimeout(() => {
      if (!this.stopped) {
        this.measure();
      }
    }, STILL);
  }

  /** Stay in the same spot of the window without `position: fixed`, which counts for something else in a layer. */
  unpinInLayer(): void {
    if (this.stopped || this.state.kind !== 'fixed' || this.place === undefined || this.canPin()) {
      return;
    }
    this.state = { kind: 'flow', by: this.offset(this.place) };
    this.apply(this.state);
  }

  /** How far down it is from its natural spot, within its parent. */
  private offset({ natural, room }: Place): number {
    return Math.max(0, Math.min(this.scrolled + this.top - natural, room));
  }

  /** Be where it should be, and show that. */
  private readonly follow = (): void => {
    if (this.stopped || this.place === undefined || isDestroyed()) {
      return;
    }
    const { room, viewTop, left, width, height } = this.place;
    const by = this.offset(this.place);
    const next: StickyState =
      by > 0 && by < room && width > 0 && height > 0 && Date.now() - layersChangedAt > LAYER_LINGERS && this.canPin()
        ? { kind: 'fixed', top: viewTop + this.top, left, width, height }
        : { kind: 'flow', by };
    if (!sameState(this.state, next)) {
      this.state = next;
      this.apply(next);
      flushPage();
    }
  };

  /** Ask Lynx where the element, its parent and the scroller are, and how far it is scrolled. It answers a moment later. */
  private measure(): void {
    const element = this.elementNow();
    const parent = this.parentNow();
    if (element === undefined || parent === undefined || isDestroyed()) {
      return;
    }
    this.measuring = true;
    const seq = this.scrollSeq;
    const wasFixed = this.state.kind === 'fixed';
    const spacer = wasFixed ? this.spacerNow() : undefined;
    const scroller = ask<{ readonly scrollTop: number }>(this.scroller, 'getScrollInfo');
    void Promise.all([
      boxOf(element),
      spacer === undefined ? Promise.resolve(undefined) : boxOf(spacer),
      boxOf(parent),
      boxOf(this.scroller),
      scroller,
    ]).then(([own, spacerBox, around, view, scroll]) => {
      this.measuring = false;
      if (own === undefined || around === undefined || view === undefined || scroll === undefined || this.stopped) {
        return;
      }
      // If the scroller moved or pin mode changed while the async queries were in flight, the four boxes may come
      // from different scroll offsets. Discard them; `lookLater` will re-measure cleanly once scrolling settles.
      if (this.scrollSeq !== seq || wasFixed !== (this.state.kind === 'fixed')) {
        return;
      }
      // No scroll event arrived while these queries were in flight, so `scroll.scrollTop` matches the measured boxes.
      this.scrolled = scroll.scrollTop;
      // When pinned `fixed`, the in-flow spacer sits at the natural layout position; otherwise Lynx reports `element`
      // at its layout box without `translateY`.
      const box = spacerBox ?? own;
      this.place = {
        natural: box.top - view.top + scroll.scrollTop,
        room: Math.max(0, around.top + around.height - box.top - own.height),
        viewTop: view.top,
        left: box.left ?? 0,
        width: box.width ?? 0,
        height: own.height,
      };
      this.follow();
    });
  }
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

interface Box {
  readonly top: number;
  readonly height: number;
  readonly left?: number;
  readonly width?: number;
}

function boxOf(element: ElementRef): Promise<Box | undefined> {
  return ask<Box>(element, 'boundingClientRect');
}

/** What one of an element's own methods answers, or nothing when it is gone. */
function ask<Answer>(element: ElementRef, method: string): Promise<Answer | undefined> {
  return new Promise((resolve) => {
    __InvokeUIMethod(element, method, {}, ({ code, data }) => {
      resolve(code === 0 ? data as Answer : undefined);
    });
  });
}
