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
 * its classes, and its styles but for what is each one's own (`showStyle`).
 *
 * The desktop's Lynx has no `<refresh>`, and nothing is pulled with a mouse, so there, as in a browser,
 * `onRefresh` does nothing.
 *
 * https://lynxjs.org/api/elements/built-in/refresh
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { commit, runWithApplicationRuntime } from '@auwla/runtime/client';
import { isAndroid } from '../../lynx/platform';
import type { Listener } from '../../lynx/tree/event-delivery';
import { flushPage } from '../../lynx/tree/flush';
import type { Frame } from '../../lynx/tree/frame';
import { listen } from '../../lynx/tree/listeners';
import type { NativeNode } from '../../lynx/tree/native-tree';

/** The styles the outer element leaves to the scroll view: its place for the content. */
const OUTSIDE = 'padding: 0px;';

/** The styles the scroll view leaves to the outer element: its place on the page, and its look. */
const INSIDE = 'margin: 0px; width: 100%; height: 100%; min-height: 0px; max-height: 100%; position: relative; '
  + 'top: 0px; left: 0px; border-width: 0px; border-radius: 0px; box-shadow: none; background: transparent; '
  + 'opacity: 1; transform: none; animation: none; transition: none;';

/** The `onRefresh` of each scroll view. */
const listeners = new WeakMap<NativeNode, Set<Listener>>();

/** Run `listener` as the person pulls this scroll view down. */
export function hearRefresh(scrollView: NativeNode, listener: Listener): void {
  const all = listeners.get(scrollView) ?? new Set();
  listeners.set(scrollView, all.add(listener));
  if (scrollView.pull === undefined && isAndroid()) {
    pullToRefresh(scrollView);
  }
}

export function forgetRefresh(scrollView: NativeNode, listener: Listener): void {
  listeners.get(scrollView)?.delete(listener);
}

/** Ask the app for what is new. Gives what its handlers return: when it is there. */
async function refresh(scrollView: NativeNode): Promise<void> {
  const answers = runWithApplicationRuntime(scrollView.runtime!, () => {
    const given = [...(listeners.get(scrollView) ?? [])].map((listener) => listener.call(scrollView) as unknown);
    commit();
    return given;
  });
  flushPage();
  await Promise.all(answers);
}

/** Put Lynx's pull to refresh around a scroll view, which is in its parent already when the runtime adds its listener. */
function pullToRefresh(scrollView: NativeNode): void {
  // Nothing of it has been shown yet, so its element can simply give up its place for the new one.
  scrollView.replaceOuterElement(() => {
    scrollView.pull = new PullToRefresh(scrollView.pageId!, scrollView.element!, () => refresh(scrollView));
    scrollView.frame = scrollView.pull;
    scrollView.shownClasses = '';
    scrollView.applyClasses();
    scrollView.showStyle();
  });
}

/** The element around a scroll view that is pulled to refresh. */
export class PullToRefresh implements Frame {
  readonly element: ElementRef;
  private allowed = true;

  /** `refresh` runs when the person has pulled, and gives what to wait for. */
  constructor(pageId: number, private readonly scrollView: ElementRef, refresh: () => Promise<unknown>) {
    this.element = __CreateElement('refresh', pageId);
    const header = __CreateElement('refresh-header', pageId);
    __SetClasses(header, 'auwla-refresh');
    const ring = __CreateView(pageId);
    __SetClasses(ring, 'auwla-refresh-ring');
    __AppendElement(header, ring);
    __AppendElement(this.element, header);
    __AppendElement(this.element, scrollView);

    listen(this.element, 'startrefresh', () => {
      // It turns only now: an animation nobody sees would still have the phone draw every frame.
      __SetClasses(ring, 'auwla-refresh-ring auwla-refresh-turning');
      const done = () => {
        __InvokeUIMethod(this.element, 'finishRefresh', {}, () => {});
        __SetClasses(ring, 'auwla-refresh-ring');
        flushPage();
      };
      flushPage();
      void refresh().then(done, done);
    }, {});
  }

  showClasses(classes: string): void {
    __SetClasses(this.element, classes);
  }

  /** Each has the scroll view's `style`, but for what it leaves to the other. */
  showStyle(style: string): void {
    __SetInlineStyles(this.element, `${style}; ${OUTSIDE}`);
    __SetInlineStyles(this.scrollView, `${style}; ${INSIDE}`);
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
}
