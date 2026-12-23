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

declare const SystemInfo: { readonly platform: string };

/** Whether this Lynx has a `position: sticky` that works. */
export function hasSticky(): boolean {
  return /^(?:Android|iOS)$/i.test(SystemInfo.platform);
}

/** What the page's own element says for all in it. */
export function pageVariables(): string {
  return hasSticky() ? '--aw-sticky: sticky;' : '';
}

/** How old a measure may be, in milliseconds, before it is taken again: what is above the element may have grown. */
const FRESH = 250;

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
  }

  /** It sticks no more. The scroller must forget it, or it would keep the element in memory after it left the page. */
  stop(): void {
    this.stopped = true;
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
  };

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

  /** Ask Lynx where the element, its parent and the scroller are. It answers a moment later. */
  private measure(): void {
    const element = this.elementNow();
    const parent = this.parentNow();
    if (element === undefined || parent === undefined || isDestroyed()) {
      return;
    }
    this.measuredAt = Date.now();
    const { moved } = this;
    void Promise.all([element, parent, this.scroller].map(boxOf)).then(([own, around, view]) => {
      if (own === undefined || around === undefined || view === undefined || moved !== this.moved) {
        // Moved meanwhile, so the answer is about two places at once. The next one comes with the next scroll.
        return;
      }
      const natural = own.top - moved - view.top + this.scrolled;
      this.place = { natural, room: Math.max(0, around.top + around.height - (own.top - moved) - own.height) };
      this.follow();
    });
  }
}

interface Box {
  readonly top: number;
  readonly height: number;
}

function boxOf(element: ElementRef): Promise<Box | undefined> {
  return new Promise((resolve) => {
    __InvokeUIMethod(element, 'boundingClientRect', {}, ({ code, data }) => {
      resolve(code === 0 ? data as Box : undefined);
    });
  });
}
