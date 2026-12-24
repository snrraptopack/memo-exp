/**
 * Keeping what is `position: fixed` in the window, when it has a `z-index` too.
 *
 * Lynx hangs a fixed element in the page itself, where nothing scrolls it. But as a box around it becomes a layer, by an
 * `opacity` or a `transform`, Lynx moves all in the box that has a `z-index` into it, fixed or not. As the box is a layer
 * no more, it hands them to the next layer out. That is the page's scroll view (`HOLDS_LAYERS`), and from then on a
 * button in the corner of the window scrolled away with the page. Every page that slides in is such a box
 * (`page-motion.ts`), and so is one that fades while the next one loads.
 *
 * Lynx looks for the right place once more when the `z-index` goes from 0 to something, or back. So once a box has
 * changed, those in it have none for one flush, and theirs again with the next. Both come before anything is drawn.
 *
 * Lynx has a setting that hangs them right by itself, `enableFixedNew`. With it, a fixed element that is taken off the
 * page and put back shows nothing: the second time a chat was opened, it was empty.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import { afterFlush, flushPage } from '../tree/flush';

/** What this needs of an element of the page. */
export interface FixedNode {
  readonly parentNode: FixedNode | null;
  readonly isConnected: boolean;
  /** Have a `z-index` of 0 in place of its own, or its own again. */
  setLevelOff(isOff: boolean): void;
}

/** How long a box may take to stop being a layer after its style says so, in milliseconds: an `opacity` that comes back. */
export const LAYER_LINGERS = 600;

/** The elements on the page that are fixed and have a `z-index`. Most pages have none, or a few. */
const inWindow = new Set<FixedNode>();

/** `node` is on the page and is such an element, or it is one no more. */
export function noteFixed(node: FixedNode, isFixed: boolean): void {
  if (isFixed) {
    inWindow.add(node);
  } else {
    inWindow.delete(node);
  }
}

/** `box` became a layer or stopped being one by its style, at once or little by little. */
export function boxChangedLayer(box: FixedNode): void {
  if (inWindow.size === 0) {
    return;
  }
  hangAgainSoon(box);
  setTimeout(() => hangAgain(box), LAYER_LINGERS);
}

/** What moved `box` is over, and it is a layer no more once that has been shown. */
export function hangAgainSoon(box: FixedNode): void {
  if (inWindow.size > 0) {
    afterFlush(() => hangAgain(box));
  }
}

/** Have Lynx hang those in `box` in the window again. Only from outside an update, as it flushes. */
function hangAgain(box: FixedNode): void {
  if (isDestroyed()) {
    return;
  }
  const moved = [...inWindow].filter((node) => node.isConnected && isWithin(node, box));
  if (moved.length === 0) {
    return;
  }
  for (const isOff of [true, false]) {
    for (const node of moved) {
      node.setLevelOff(isOff);
    }
    flushPage();
  }
}

function isWithin(node: FixedNode, box: FixedNode): boolean {
  for (let around = node.parentNode; around !== null; around = around.parentNode) {
    if (around === box) {
      return true;
    }
  }
  return false;
}
