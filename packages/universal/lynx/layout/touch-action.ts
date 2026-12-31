/**
 * `touch-action`: which way a finger on an element may scroll what the element is in. A canvas to draw on has `none`, and
 * a row that is swiped to the side has `pan-y`, so that only up and down moves the page.
 *
 * A phone decides that before any code of the page hears of the touch. So each element that says something has it as an
 * attribute, and the view of the whole page reads it as a finger comes down (`PageView.java`, `TouchAction.m`). On the desktop
 * there is nothing to do: a mouse that is dragged scrolls nothing.
 */
import { isPhone } from '../platform';
import { hintsAt, importantHintsOf, marksOf, TOUCHES } from '../styles/style-notes';
import { beforeFlush } from '../tree/flush';
import { saidIn } from '../tree/native-style';
import type { NativeNode } from '../tree/native-tree';

/** The elements to work it out for before the next flush, once all of them are where they belong. */
let waiting = new Set<NativeNode>();

/** `node` has other classes, stands in something else, or has another `style` of its own: it may say another thing now. */
export function touchActionChanged(node: NativeNode, own?: string | null): void {
  if (!isPhone()) {
    return;
  }
  const style = own === undefined ? node.getAttribute('style') : own;
  if ((marksOf(node.shownClasses) & TOUCHES) === 0 && style?.includes('touch-action') !== true && node.touchAction === undefined) {
    return;
  }
  if (waiting.size === 0) {
    beforeFlush(() => {
      const nodes = waiting;
      waiting = new Set();
      nodes.forEach(showTouchAction);
    });
  }
  waiting.add(node);
}

function showTouchAction(node: NativeNode): void {
  const { element } = node;
  if (element === undefined) {
    return;
  }
  const said = scrollingLeft(importantHintsOf(node)?.touch ?? saidIn(node.getAttribute('style') ?? '', 'touch-action') ?? hintsAt(node).touch);
  if (said !== node.touchAction) {
    node.touchAction = said;
    __SetAttribute(element, 'touch-action', said ?? null);
  }
}

/** The one way that is left to scroll, or `none`. Undefined where both are. */
export function scrollingLeft(value = 'auto'): 'none' | 'pan-x' | 'pan-y' | undefined {
  if (/\b(?:auto|manipulation|inherit|initial|unset|revert)\b/.test(value)) {
    return undefined;
  }
  const mayAcross = /\bpan-(?:x|left|right)\b/.test(value);
  const mayDown = /\bpan-(?:y|up|down)\b/.test(value);
  if (mayAcross) {
    return mayDown ? undefined : 'pan-x';
  }
  return mayDown ? 'pan-y' : 'none';
}
