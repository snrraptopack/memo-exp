/**
 * `<ScrollView onRefresh>`: pulled down at its top, it asks the app for what is new.
 *
 * Lynx's own `<refresh>` does the pulling, on Android. It goes around the scroll view, and above that it
 * holds what the pull uncovers, here a turning ring:
 *
 *     <refresh>
 *       <refresh-header>  the ring  </refresh-header>
 *       <scroll-view>  the app's  </scroll-view>
 *     </refresh>
 *
 * So the scroll view gets a second element around it, which takes its place on the page: the two share
 * its classes, and `OUTSIDE` and `INSIDE` leave to each what is its own.
 *
 * The desktop's Lynx has no `<refresh>`, and nothing is pulled with a mouse, so there, as in a browser,
 * `onRefresh` does nothing.
 *
 * https://lynxjs.org/api/elements/built-in/refresh
 */
import type { ElementRef } from '@lynx-js/type-element-api';

/** What Lynx says of the device it runs on, on every thread. */
declare const SystemInfo: { readonly platform: string };

/** The styles the outer element leaves to the scroll view: its place for the content. */
export const OUTSIDE = 'padding: 0px;';

/** The styles the scroll view leaves to the outer element: its place on the page, and its look. */
export const INSIDE = 'margin: 0px; width: 100%; height: 100%; min-height: 0px; max-height: 100%; position: relative; '
  + 'top: 0px; left: 0px; border-width: 0px; border-radius: 0px; box-shadow: none; background: transparent; '
  + 'opacity: 1; transform: none; animation: none; transition: none;';

/** Whether a scroll view can be pulled here. */
export function canPull(): boolean {
  return SystemInfo.platform === 'Android';
}

export class PullToRefresh {
  /** The element around the scroll view, which stands in its place. */
  readonly element: ElementRef;
  private readonly header: ElementRef;
  private allowed = true;

  /**
   * `refresh` runs when the person has pulled, and gives what to wait for. `show` puts a change on the
   * screen.
   */
  constructor(pageId: number, private readonly scrollView: ElementRef, refresh: () => Promise<unknown>, show: () => void) {
    this.element = __CreateElement('refresh', pageId);
    this.header = __CreateElement('refresh-header', pageId);
    __SetClasses(this.header, 'auwla-refresh');
    const ring = __CreateView(pageId);
    __SetClasses(ring, 'auwla-refresh-ring');
    __AppendElement(this.header, ring);
    this.hold();

    __AddEventListener(this.element, 'startrefresh', () => {
      // It turns only now: an animation nobody sees would still have the phone draw every frame.
      __SetClasses(ring, 'auwla-refresh-ring auwla-refresh-turning');
      const done = () => {
        __InvokeUIMethod(this.element, 'finishRefresh', {}, () => {});
        __SetClasses(ring, 'auwla-refresh-ring');
        show();
      };
      show();
      void refresh().then(done, done);
    }, {});
  }

  /**
   * Let it be pulled only while the scroll view stands `atTop`. Lynx asks the innermost thing under the
   * finger whether it can still scroll up, and a web page in a list answers for itself: pulled there, the
   * list would refresh wherever it stood. Gives whether that changed anything.
   */
  allow(atTop: boolean): boolean {
    if (atTop === this.allowed) {
      return false;
    }
    this.allowed = atTop;
    __SetAttribute(this.element, 'enable-refresh', atTop);
    return true;
  }

  /** Put the scroll view and the ring in, as the view comes to the page. */
  hold(): void {
    __AppendElement(this.element, this.header);
    __AppendElement(this.element, this.scrollView);
  }

  /** Take them out again, before the view leaves it. */
  release(): void {
    __RemoveElement(this.element, this.scrollView);
    __RemoveElement(this.element, this.header);
  }
}
