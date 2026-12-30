/**
 * `:hover`, on the desktop: a class while the mouse is over an element (`noteHovers`, `src/css/css-states.ts`). Only those
 * that some rule asks this of are watched, and none on a phone, which has no mouse.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { isPhone } from '../platform';
import { HOVERS, marksOf } from '../styles/style-notes';
import { afterDrawing } from './after-drawing';
import { flushPage } from './flush';
import { listen } from './listeners';
import type { NativeNode } from './native-tree';

/** The elements whose mouse is heard of. */
const heard = new WeakSet<ElementRef>();

/** Watch the mouse for `node`, if a rule asks for it. */
export function watchHover(node: NativeNode): void {
  const { element } = node;
  if (element === undefined || (marksOf(node.shownClasses) & HOVERS) === 0 || isPhone() || heard.has(element)) {
    return;
  }
  heard.add(element);
  for (const [event, is] of [['mouseenter', true], ['mouseleave', false]] as const) {
    listen(element, event, () => {
      // Lynx may tell of it as it lays the page out, where nothing may change.
      afterDrawing(node, () => {
        node.setHovered(is);
        flushPage();
      });
    });
  }
}
