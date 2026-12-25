/**
 * `backdrop-filter: blur(…)`: Lynx has an element of its own that blurs what is behind it, on Android. So a `<View>` or an
 * HTML box made with classes that ask for it becomes that one.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { isAndroid } from '../../lynx/platform';
import { backdropBlurOf } from '../../lynx/styles/style-notes';
import type { NativeNode } from '../../lynx/tree/native-tree';

/** The page's name for Lynx, by which the blurring element finds it. */
const PAGE_ID = 'aw-page';

/** Name the page, before the app is on it. */
export function namePage(page: ElementRef): void {
  if (isAndroid()) {
    __SetID(page, PAGE_ID);
  }
}

/** The views that are such an element. */
const blurring = new WeakSet<NativeNode>();

/** Have `view` be Lynx's blurring element, if it was only just made and these classes of its ask for that. */
export function blurBackdrop(view: NativeNode, classes: string): void {
  if (view.childNodes.length > 0 || view.parentNode !== null || blurring.has(view)) {
    return;
  }
  const radius = backdropBlurOf(classes);
  if (radius !== undefined) {
    blurring.add(view);
    view.becomeElement(__CreateElement('blur-view', view.pageId!), '');
    __SetAttribute(view.element!, 'blur-radius', radius);
    // By itself, Lynx's blurs what the view stands in, as that lay when the page was laid out. Under a header that stays
    // while the page scrolls, that was the very top of the page, and without the background of the page itself. Told what
    // to blur, it looks each time where that is now.
    __SetAttribute(view.element!, 'android-capture-target', PAGE_ID);
  }
}
