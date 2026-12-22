/**
 * The layer an HTML `<dialog>` lies in on a native page.
 *
 * A browser puts an open modal dialog above everything, in the middle, with its `::backdrop` behind it. Here the
 * dialog's own element stands in a layer as big as the page, which is both: it holds the dialog, and has the classes
 * of the backdrop. It stands on the page itself (`position: fixed`), wherever the dialog is written. What a dialog
 * does, `showModal()`, `close()` and its events, is in the native tree.
 */
import type { ElementRef } from '@lynx-js/type-element-api';
import { generatedClass } from '../src/lynx-names';
import { isPressOn, keepTouches, onPress } from './layer';

export class Modal {
  readonly layer: ElementRef;
  /** What the dialog was closed with, `dialog.returnValue`. */
  returnValue = '';
  private open = false;
  private classes = '';

  /** `pressedBeside` runs for a press on the backdrop. */
  constructor(pageId: number, dialog: ElementRef, pressedBeside: () => void) {
    this.layer = __CreateView(pageId);
    keepTouches(this.layer);
    onPress(this.layer, (event) => {
      if (isPressOn(this.layer, event)) {
        pressedBeside();
      }
    });
    __AppendElement(this.layer, dialog);
    this.dress('');
  }

  show(open: boolean): void {
    this.open = open;
    this.dress(this.classes);
  }

  /** Give the layer the backdrop's classes, for a dialog with these. */
  dress(classes: string): void {
    this.classes = classes;
    const backdrop = classes.split(/\s+/).filter((name) => name !== '').map((name) => generatedClass(name, 'backdrop'));
    __SetClasses(this.layer, ['aw-dialog-layer', ...(this.open ? [] : ['aw-hidden']), ...backdrop].join(' '));
  }

  /** The dialog has another Lynx element (`NativeNode.swapElement`). */
  replace(previous: ElementRef, next: ElementRef): void {
    __InsertElementBefore(this.layer, next, previous);
    __RemoveElement(this.layer, previous);
  }

  /** Take the dialog out of the layer, before both leave the page; and put it back in. */
  release(dialog: ElementRef): void {
    __RemoveElement(this.layer, dialog);
  }

  hold(dialog: ElementRef): void {
    __AppendElement(this.layer, dialog);
  }
}
