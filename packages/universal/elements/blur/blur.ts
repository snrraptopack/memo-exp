/**
 * `backdrop-filter: blur(…)`: Lynx has an element of its own that blurs what is behind it, on a phone. So a box whose styles
 * ask for it is that one (`Flow.become`). On the iPhone it is one of ours (`ios/App/Elements/Blur.m`).
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { isAndroid } from '../../lynx/platform';

/** The page's name for Lynx, by which the blurring element finds it. */
const PAGE_ID = 'aw-page';

/** Name the page, before the app is on it. */
export function namePage(page: ElementRef): void {
  if (isAndroid()) {
    __SetID(page, PAGE_ID);
  }
}

/** A box that blurs what is behind it this far. */
export function createBlurringView(pageId: number, radius: string): ElementRef {
  const element = __CreateElement('blur-view', pageId);
  __SetAttribute(element, 'blur-radius', radius);
  // By itself, Lynx's blurs what the view stands in, as that lay when the page was laid out. Under a header that stays
  // while the page scrolls, that was the very top of the page, and without the background of the page itself. Told what
  // to blur, it looks each time where that is now.
  __SetAttribute(element, 'android-capture-target', PAGE_ID);
  return element;
}
