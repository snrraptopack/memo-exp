/**
 * An HTML `<dialog>` on a native page: the layer it lies in, `showModal()`, `close()` and its events.
 *
 * A browser puts an open modal dialog above everything, in the middle, with its `::backdrop` behind it. Here the
 * dialog's own element stands in a layer as big as the page, which is both: it holds the dialog, and has the classes
 * of the backdrop. It stands on the page itself (`position: fixed`), wherever the dialog is written.
 *
 * It is not in Lynx's `<overlay>`. That is a window of its own on Android, as big as the phone's screen, which knows
 * nothing of the space the app's window keeps clear of the keyboard and the bars; and the desktop's Lynx has none.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { noteTold } from '../../lynx/tree/event-delivery';
import type { Frame } from '../../lynx/tree/frame';
import { htmlBox, type NativeKind } from '../../lynx/tree/native-kind';
import type { NativeNode } from '../../lynx/tree/native-tree';
import { generatedClass } from '../../src/shared/lynx-names';
import { isPressOn, keepTouches, onPress } from './layer';

export const htmlDialog: NativeKind = {
  ...htmlBox,
  made(node) {
    node.modal = new Modal(node);
    node.frame = node.modal;
  },
  attributeChanged(node, name) {
    if (name === 'open') {
      node.modal!.openChanged();
    }
  },
};

/**
 * Close the dialog in this part of the page that lies over the others, the last one, as the phone's back button does. Gives
 * whether there is one. The app may keep it open.
 */
export function closeLastDialog(node: NativeNode): boolean {
  for (const child of [...node.childNodes].reverse()) {
    if (closeLastDialog(child)) {
      return true;
    }
  }
  if (node.modal === undefined || !node.open) {
    return false;
  }
  node.runFromPage(() => node.modal!.cancel());
  return true;
}

export class Modal implements Frame {
  /** The layer. */
  readonly element: ElementRef;
  /** What the dialog was closed with, `dialog.returnValue`. */
  returnValue = '';
  private classes = '';

  constructor(private readonly dialog: NativeNode) {
    this.element = __CreateView(dialog.pageId!);
    keepTouches(this.element);
    onPress(this.element, (event) => {
      if (isPressOn(this.element, event)) {
        dialog.runFromPage(() => this.pressedBeside());
      }
    });
    __AppendElement(this.element, dialog.element!);
    this.showClasses('');
  }

  openChanged(): void {
    this.showClasses(this.classes);
  }

  /** Give the layer the backdrop's classes, for a dialog with these. */
  showClasses(classes: string): void {
    this.classes = classes;
    const backdrop = classes.split(/\s+/).filter((name) => name !== '').map((name) => generatedClass(name, 'backdrop'));
    __SetClasses(this.element, ['aw-dialog-layer', ...(this.dialog.open ? [] : ['aw-hidden']), ...backdrop].join(' '));
  }

  /**
   * Open it over everything, and give the focus to the field in it that asks for it. `show()` is the same here: a phone
   * has no room for a dialog beside the page.
   */
  showModal(): void {
    const { dialog } = this;
    if (dialog.open) {
      return;
    }
    dialog.open = true;
    dialog.madeElements('[autofocus]')[0]?.focus();
  }

  /** Close it. Its `close` event comes a moment later, as on the web. */
  close(returnValue?: string): void {
    const { dialog } = this;
    if (!dialog.open) {
      return;
    }
    dialog.open = false;
    if (returnValue !== undefined) {
      this.returnValue = returnValue;
    }
    setTimeout(() => dialog.runFromPage(() => dialog.fire('close', false)), 0);
  }

  /** The person wants it closed, which the app may prevent: by the phone's back button, or a press beside it. */
  cancel(): void {
    if (this.dialog.fire('cancel', false)) {
      this.close();
    }
  }

  /** A press on the backdrop is one on the dialog itself. It closes one with `closedby="any"`. */
  private pressedBeside(): void {
    const isWanted = this.dialog.fire('click', true);
    noteTold(this.dialog, 'click');
    if (isWanted && this.dialog.getAttribute('closedby') === 'any') {
      this.cancel();
    }
  }
}
