/**
 * `position: sticky` on the desktop.
 *
 * On a phone it is Lynx's own. The desktop's Lynx has it too, but writes where the element is to go into a value nobody
 * has set, and with that the whole app stops (`BaseView::CheckStickyOnParentScrollAndReset`, in Lynxtron 0.0.34). So the
 * build writes `position: var(--aw-sticky, relative)`: a phone's page sets the variable (`pageVariables`), and on the
 * desktop the element is an ordinary one, which this file moves as the page scrolls.
 *
 * It keeps to the `top` its style gives, and stays within its parent, as on the web. `bottom` is not followed.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementEvent, ElementRef } from '@lynx-js/type-element-api';
import { flushPage } from './flush';
import { listen, unlisten } from './listeners';
import { isPhone } from './platform';

/** Whether this Lynx has a `position: sticky` that works. */
export function hasSticky(): boolean {
  return isPhone();
}

/** What the page's own element says for all in it. */
export function pageVariables(): string {
  // The second: a phone makes a bold itself (`weightByAxis` in `src/lynx-css.ts`).
  // The third: a box stays the one layer it may become (`steadyLayers`, there too).
  return hasSticky() ? '--aw-sticky: sticky; --aw-bold: normal; --aw-steady: translateX(0px);' : '';
}

/** How old a measure may be, in milliseconds, before it is taken again: what is above the element may have grown. */
const FRESH = 250;

/** How long the scroller must be still, in milliseconds, before a last look at where everything is. */
const STILL = 120;

/** Where an element lies in what is scrolled, in pixels. */
interface Place {
  /** From the top of all that is scrolled to the element, where it would be if it did not stick. */
  readonly natural: number;
  /** How far down it may go at most: to the end of its parent. */
  readonly room: number;
}

/** One element that sticks. */
export class Sticky {
  private place: Place | undefined;
  private measuredAt = 0;
  private scrolled = 0;
  /** How far it is moved now. */
  private moved = 0;
  private stopped = false;
  /** The last look, once the scroller is still. */
  private lastLook: ReturnType<typeof setTimeout> | undefined;

  /** `move` puts the element so many pixels lower than it would be. */
  constructor(
    // Asked for each time: a box that turns out to hold only words becomes another Lynx element (`flow.ts`).
    private readonly elementNow: () => ElementRef | undefined,
    private readonly parentNow: () => ElementRef | undefined,
    readonly scroller: ElementRef,
    public top: number,
    private readonly move: (by: number) => void,
  ) {
    listen(scroller, 'scroll', this.scrolledTo, {});
    // The page's scroller is one for all pages, and may still be where the one before was.
    this.lookLater();
  }

  /** It sticks no more. The scroller must forget it, or it would keep the element in memory after it left the page. */
  stop(): void {
    this.stopped = true;
    clearTimeout(this.lastLook);
    unlisten(this.scroller, 'scroll', this.scrolledTo);
  }

  private readonly scrolledTo = (event: ElementEvent): void => {
    const { scrollTop } = (event.detail ?? {}) as { readonly scrollTop?: unknown };
    if (this.stopped || typeof scrollTop !== 'number') {
      return;
    }
    this.scrolled = scrollTop;
    if (Date.now() - this.measuredAt > FRESH) {
      this.measure();
    }
    this.follow();
    this.lookLater();
  };

  /** While it moves, what Lynx answers is often about a moment ago. So there is one more look once all is still. */
  private lookLater(): void {
    clearTimeout(this.lastLook);
    this.lastLook = setTimeout(() => {
      if (!this.stopped) {
        this.measure();
      }
    }, STILL);
  }

  /** Be where it should be, and show that. */
  private follow(): void {
    if (this.stopped || this.place === undefined || isDestroyed()) {
      return;
    }
    const { natural, room } = this.place;
    const by = Math.max(0, Math.min(this.scrolled + this.top - natural, room));
    if (Math.abs(by - this.moved) >= 0.5) {
      this.moved = by;
      this.move(by);
      flushPage();
    }
  }

  /** Ask Lynx where the element, its parent and the scroller are, and how far it is scrolled. It answers a moment later. */
  private measure(): void {
    const element = this.elementNow();
    const parent = this.parentNow();
    if (element === undefined || parent === undefined || isDestroyed()) {
      return;
    }
    this.measuredAt = Date.now();
    const scroller = ask<{ readonly scrollTop: number }>(this.scroller, 'getScrollInfo');
    void Promise.all([boxOf(element), boxOf(parent), boxOf(this.scroller), scroller]).then(([own, around, view, scroll]) => {
      if (own === undefined || around === undefined || view === undefined || scroll === undefined || this.stopped) {
        return;
      }
      // How far it is scrolled as Lynx looked, which the last event we heard may not say.
      this.scrolled = scroll.scrollTop;
      // Lynx gives the box as it is laid out, without what `move` adds.
      this.place = { natural: own.top - view.top + scroll.scrollTop, room: Math.max(0, around.top + around.height - own.top - own.height) };
      this.follow();
    });
  }
}

interface Box {
  readonly top: number;
  readonly height: number;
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
