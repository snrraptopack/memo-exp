/**
 * An HTML `<dialog>` on a native page: the layer it lies in, `showModal()`, `close()` and its events.
 *
 * A browser puts an open modal dialog above everything, in the middle, with its `::backdrop` behind it. Here the
 * dialog's own element stands in a layer as big as the page, which is both: it holds the dialog, and has the classes
 * of the backdrop. It stands on the page itself (`position: fixed`), wherever the dialog is written.
 */
import { isDestroyed } from '@lynx-js/lynx-runtime/mts';
import type { ElementRef } from '@lynx-js/type-element-api';
import { isPhone } from '../../lynx/platform';
import { flushPage } from '../../lynx/tree/flush';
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

  /** The dialog has another Lynx element (`NativeNode.swapElement`). */
  replace(previous: ElementRef, next: ElementRef): void {
    __InsertElementBefore(this.element, next, previous);
    __RemoveElement(this.element, previous);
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
    dialog.querySelector('[autofocus]')?.focus();
    if (!isPhone()) {
      // Lynxtron can cache `display: linear` on a closed `<dialog>` until classes are re-applied
      // after it becomes visible, leaving `display: flex; align-items: center` off-center.
      setTimeout(() => {
        if (!isDestroyed() && dialog.open && dialog.isConnected) {
          dialog.undress();
          flushPage();
          dialog.restyle();
          flushPage();
        }
      }, 0);
    }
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
    if (this.dialog.fire('click', true) && this.dialog.getAttribute('closedby') === 'any') {
      this.cancel();
    }
  }
}
