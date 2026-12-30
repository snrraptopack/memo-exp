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
import { hintsAt, importantHintsOf, type Hints } from '../styles/style-notes';
import { saidIn } from '../tree/native-style';
import { ancestorsOf } from '../tree/ancestors';
import { afterFlush, flushPage } from '../tree/flush';
import type { NativeNode } from '../tree/native-tree';

/** How long a box may take to stop being a layer after its style says so, in milliseconds: an `opacity` that comes back. */
export const LAYER_LINGERS = 600;

/** The elements on the page that are fixed and have a `z-index`. Most pages have none, or a few. */
const inWindow = new Set<NativeNode>();

/** `node` is on the page and is such an element, or it is one no more. */
export function noteFixed(node: NativeNode, isFixed: boolean): void {
  if (isFixed) {
    inWindow.add(node);
  } else {
    inWindow.delete(node);
  }
}

/** Whether `node` is `position: fixed`, by its classes or its own `style`. Then nothing around it scrolls it. */
export function isFixed(node: NativeNode): boolean {
  const { fixed } = hintsAt(node);
  const own = node.getAttribute('style') ?? '';
  if (fixed !== true && !own.includes('fixed')) {
    return false;
  }
  const position = importantHintsOf(node)?.layered === undefined ? saidIn(own, 'position') : undefined;
  return position === undefined ? fixed === true : position === 'fixed';
}

/** Find out whether `node` is such an element. */
export function noteIfFixed(node: NativeNode): void {
  const isFixedOver = isFixed(node)
    && (hintsAt(node).zIndex === true || node.raisedTo !== undefined || saidIn(node.getAttribute('style') ?? '', 'z-index') !== undefined);
  if (isFixedOver !== node.isFixedOver) {
    node.isFixedOver = isFixedOver;
    noteFixed(node, isFixedOver);
  }
}

/**
 * On the web, a `position: fixed` element within another lies over it, whatever its `z-index` is: that counts only
 * within the outer one. Lynx has all of them side by side, so an outer one with a higher `z-index` covered what is in
 * it, and took every touch. So the inner one gets the `z-index` of the outer one at least.
 */
export function keepOver(node: NativeNode, { fixed, level = 0 }: Hints): void {
  let least = level;
  if (fixed === true) {
    for (const outer of ancestorsOf(node).slice(1)) {
      const around = hintsAt(outer);
      if (around.fixed === true) {
        least = Math.max(least, around.level ?? 0);
      }
    }
  }
  const raised = least > level ? least : undefined;
  if (raised !== node.raisedTo) {
    node.raisedTo = raised;
    node.showStyle();
  }
  noteIfFixed(node);
}

/** `box` became a layer or stopped being one by its style, at once or little by little. */
export function boxChangedLayer(box: NativeNode): void {
  if (inWindow.size === 0) {
    return;
  }
  hangAgainSoon(box);
  setTimeout(() => hangAgain(box), LAYER_LINGERS);
}

/** What moved `box` is over, and it is a layer no more once that has been shown. */
export function hangAgainSoon(box: NativeNode): void {
  if (inWindow.size > 0) {
    afterFlush(() => hangAgain(box));
  }
}

/** Have Lynx hang those in `box` in the window again. Only from outside an update, as it flushes. */
function hangAgain(box: NativeNode): void {
  if (isDestroyed()) {
    return;
  }
  const moved = [...inWindow].filter((node) => node !== box && node.isConnected && box.contains(node));
  if (moved.length === 0) {
    return;
  }
  for (const isOff of [true, false]) {
    for (const node of moved) {
      node.isLevelOff = isOff;
      node.showStyle();
    }
    flushPage();
  }
}
