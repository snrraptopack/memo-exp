/**
 * `onRefresh` on a box that scrolls (`overflow-y: auto`): pulled down at its top, it asks the app for what is new.
 *
 * Lynx's own `<refresh>` does the pulling, on a phone. It goes around the scroll view that such a box is, and above that it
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
import { isAndroid, isPhone } from '../../lynx/platform';
import type { Listener } from '../../lynx/tree/event-delivery';
import { flushPage } from '../../lynx/tree/flush';
import type { Frame } from '../../lynx/tree/frame';
import { listen } from '../../lynx/tree/listeners';
import { overAll } from '../../lynx/styles/over-all';
import { showOwnStyle } from '../../lynx/styles/show-style';
import type { NativeNode } from '../../lynx/tree/native-tree';

/** The styles the scroll view leaves to the outer element: its place on the page, and its look. Only the scroll view has a mask (`Mask.java`). */
const INSIDE = overAll('margin: 0px; width: 100%; height: 100%; min-height: 0px; max-height: 100%; position: relative; '
  + 'top: 0px; left: 0px; border-width: 0px; border-radius: 0px; box-shadow: none; outline: none; background: transparent; '
  + 'opacity: 1; filter: none; transform: none; animation: none; transition: none;');

/** The `onRefresh` of each element that has one. */
const listeners = new WeakMap<NativeNode, Set<Listener>>();

/** Run `listener` as the person pulls this element down, for as long as it scrolls. */
export function hearRefresh(node: NativeNode, listener: Listener): void {
  const all = listeners.get(node) ?? new Set();
  listeners.set(node, all.add(listener));
  node.flow?.update();
}

export function forgetRefresh(node: NativeNode, listener: Listener): void {
  listeners.get(node)?.delete(listener);
  node.flow?.update();
}

/** Whether an element is to be pulled down, where it scrolls down (`Flow.become`). A dialog has a layer around it already. */
export function isPulled(node: NativeNode): boolean {
  return isPhone() && node.modal === undefined && (listeners.get(node)?.size ?? 0) > 0;
}

/** What `scrollView`, the Lynx element that `node` is to have, is pulled down in. */
export function pullAround(node: NativeNode, scrollView: ElementRef): PullToRefresh {
  return new PullToRefresh(node.pageId!, scrollView, () => refresh(node));
}

/** Ask the app for what is new. Gives what its handlers return: when it is there. */
async function refresh(node: NativeNode): Promise<void> {
  const answers = runWithApplicationRuntime(node.runtime!, () => {
    const given = [...(listeners.get(node) ?? [])].map((listener) => listener.call(node) as unknown);
    commit();
    return given;
  });
  flushPage();
  await Promise.all(answers);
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
    if (!isAndroid()) {
      // Android's `<refresh>` places the two itself. The iPhone's hangs the ring over the scroll view's top, and leaves the
      // room it had: the scroll view would begin below that.
      __SetInlineStyles(header, 'position: absolute; top: 0px; left: 0px');
    }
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

  /** Both have the scroll view's `style`, but for what that leaves to the outer one. */
  showStyle(style: string): void {
    showOwnStyle(this.element, style);
    showOwnStyle(this.scrollView, `${style} ${INSIDE}`);
  }

  /**
   * Let it be pulled only while the scroll view stands `atTop`. Lynx asks the innermost thing under the
   * finger whether it can still scroll up, and a web page in a list answers for itself: pulled there, the
   * list would refresh wherever it stood. Gives whether that changed anything.
   *
   * The iPhone's scroll view knows itself where it stands. Told this, its `<refresh>` would make the ring anew at each change.
   */
  allow(atTop: boolean): boolean {
    if (atTop === this.allowed || !isAndroid()) {
      return false;
    }
    this.allowed = atTop;
    __SetAttribute(this.element, 'enable-refresh', atTop);
    return true;
  }
}
