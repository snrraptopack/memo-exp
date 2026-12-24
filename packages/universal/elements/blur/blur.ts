/**
 * `backdrop-filter: blur(…)`: Lynx has an element of its own that blurs what is behind it, on Android. So a `<View>` made
 * with classes that ask for it becomes that one.
 */
import { backdropBlurOf } from '../../lynx/styles/style-notes';
import type { NativeNode } from '../../lynx/tree/native-tree';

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
  }
}
