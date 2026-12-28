import type { ElementRef } from '@lynx-js/type-element-api';

/**
 * A Lynx element of our own around the one of a node, which stands in the page in its place: the layer of an HTML
 * `<dialog>`, what an element with an `onRefresh` is pulled down in, the box of a `<textarea>` on the desktop.
 */
export interface Frame {
  readonly element: ElementRef;
  /** The node's own element was given these classes. */
  showClasses(classes: string): void;
  /** Give the two elements the node's `style`. Without this, only its own element has it. */
  showStyle?(style: string): void;
}
