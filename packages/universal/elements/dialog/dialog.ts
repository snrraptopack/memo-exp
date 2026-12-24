/**
 * `<Dialog>`: a view over the whole page, wherever it is written, for as long as it is there. Its class
 * is that whole layer: how it shades the page, and where it puts what is in it.
 *
 * It stands on the page itself (`position: fixed`), and not in Lynx's `<overlay>`. That is a window of
 * its own on Android, as big as the phone's screen, which knows nothing of the space the app's window
 * keeps clear of the keyboard and the bars; and the desktop's Lynx has none.
 *
 * `onClose` runs when the person presses beside what is in it, and for the phone's back button (`closeLastDialog`).
 *
 * An HTML `<dialog>` is a box like any other tag, in a layer of its own (`modal.ts`).
 */
import { runOwnListeners } from '../../lynx/tree/event-delivery';
import { DIALOG_TAG, SHOWN_EVENTS, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { keepTouches } from './layer';

export const dialog: NativeKind = {
  create(pageId) {
    const element = __CreateView(pageId);
    keepTouches(element);
    return element;
  },
  events: {
    ...SHOWN_EVENTS,
    // Never Lynx's: the native tree runs these handlers itself.
    close: { native: 'auwla-close' },
  },
  attributeStyle: () => 'position: fixed; top: 0px; right: 0px; bottom: 0px; left: 0px; z-index: 1000; ',
};

/**
 * Close the dialog in this part of the page that lies over the others: the last one, of either sort. Gives whether there
 * is one. One without an `onClose` stays, as it wants an answer.
 */
export function closeLastDialog(node: NativeNode): boolean {
  for (const child of [...node.childNodes].reverse()) {
    if (closeLastDialog(child)) {
      return true;
    }
  }
  if (node.modal !== undefined && node.open) {
    node.runFromPage(() => node.modal!.cancel());
    return true;
  }
  if (node.localName !== DIALOG_TAG) {
    return false;
  }
  node.runFromPage(() => runOwnListeners(node, 'close', undefined));
  return true;
}
